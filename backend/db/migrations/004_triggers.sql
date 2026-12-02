-- 004_triggers.sql: the database reacts to changes by itself.
-- DBMS concepts: BEFORE and AFTER row triggers, trigger arguments (TG_ARGV), OLD/NEW records, TG_OP,
-- row locking inside a trigger (SELECT … FOR UPDATE), raising custom errors that abort the statement,
-- jsonb snapshots for auditing, and LISTEN/NOTIFY for live updates.
-- (set_updated_at() was created and attached to every mutable table in 001–003.)
-- Runs as opdesk_owner inside one transaction.

-- =============================================================================================
-- 1. Audit trail: every insert, update and delete of a clinical or billing row writes one audit_log row
--    with the old and new row as JSON, who did it (app.user_id) and when.
--    The trigger arguments name the primary-key columns, so one function serves single and composite keys.
--    Runs as the caller: the app role may INSERT into audit_log but never UPDATE or DELETE it (003).
-- =============================================================================================
create function audit_row_change() returns trigger
  language plpgsql
  as $$
declare
  v_old jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  v_new jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
  v_row jsonb := coalesce(v_new, v_old);
  v_pk  text;
begin
  -- An UPDATE that changed nothing but updated_at is not worth a history row.
  if tg_op = 'UPDATE' and (v_old - 'updated_at') = (v_new - 'updated_at') then
    return null;
  end if;

  -- "12" for a single key, "12:3" for (prescription_id, line_no) and other composite keys.
  select string_agg(v_row ->> col, ':' order by ord)
    into v_pk
    from unnest(tg_argv) with ordinality as k(col, ord);

  insert into audit_log (clinic_id, table_name, row_pk, action, changed_by, old_row, new_row)
  values ((v_row ->> 'clinic_id')::bigint, tg_table_name, v_pk, left(tg_op, 1), app_user_id(), v_old, v_new);

  return null;  -- the return value of an AFTER trigger is ignored
end
$$;

create trigger patients_audit_trg           after insert or update or delete on patients           for each row execute function audit_row_change('id');
create trigger appointments_audit_trg       after insert or update or delete on appointments       for each row execute function audit_row_change('id');
create trigger consultations_audit_trg      after insert or update or delete on consultations      for each row execute function audit_row_change('id');
create trigger prescriptions_audit_trg      after insert or update or delete on prescriptions      for each row execute function audit_row_change('id');
create trigger prescription_items_audit_trg after insert or update or delete on prescription_items for each row execute function audit_row_change('prescription_id', 'line_no');
create trigger lab_order_items_audit_trg    after insert or update or delete on lab_order_items    for each row execute function audit_row_change('lab_order_id', 'lab_test_id');
create trigger admissions_audit_trg         after insert or update or delete on admissions         for each row execute function audit_row_change('id');
create trigger invoices_audit_trg           after insert or update or delete on invoices           for each row execute function audit_row_change('id');
create trigger invoice_items_audit_trg      after insert or update or delete on invoice_items      for each row execute function audit_row_change('invoice_id', 'line_no');
create trigger payments_audit_trg           after insert or update or delete on payments           for each row execute function audit_row_change('id');

-- =============================================================================================
-- 2. Invoice totals.
--    a) invoices_total: BEFORE INSERT/UPDATE on invoices, total is always subtotal − discount + tax.
--    b) invoice_recalc: AFTER any change to invoice_items, subtotal is re-summed from the lines.
--    c) invoice_items_lock: lines of an issued, paid or void invoice cannot change.
-- =============================================================================================
create function invoices_total() returns trigger
  language plpgsql
  as $$
begin
  new.total := new.subtotal - new.discount + new.tax;
  return new;
end
$$;
create trigger invoices_total_trg before insert or update on invoices
  for each row execute function invoices_total();

create function invoice_recalc() returns trigger
  language plpgsql
  as $$
declare
  v_invoice_id bigint := case when tg_op = 'DELETE' then old.invoice_id else new.invoice_id end;
begin
  update invoices i
     set subtotal = (select coalesce(sum(ii.amount), 0) from invoice_items ii where ii.invoice_id = v_invoice_id)
   where i.id = v_invoice_id;
  -- A line moved to another invoice: re-sum the old one too.
  if tg_op = 'UPDATE' and old.invoice_id <> new.invoice_id then
    update invoices i
       set subtotal = (select coalesce(sum(ii.amount), 0) from invoice_items ii where ii.invoice_id = old.invoice_id)
     where i.id = old.invoice_id;
  end if;
  return null;
end
$$;
create trigger invoice_items_recalc_trg after insert or update or delete on invoice_items
  for each row execute function invoice_recalc();

create function invoice_items_lock() returns trigger
  language plpgsql
  as $$
declare
  v_status invoice_status;
begin
  select status into v_status from invoices
   where id = case when tg_op = 'DELETE' then old.invoice_id else new.invoice_id end;
  if v_status is distinct from 'draft' then
    raise exception 'invoice_locked: invoice lines can only change while the invoice is a draft (status is %)', v_status
      using errcode = 'P0001';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end
$$;
create trigger invoice_items_lock_trg before insert or update or delete on invoice_items
  for each row execute function invoice_items_lock();

-- =============================================================================================
-- 3. Payments: block overpayment and keep the invoice status in step.
--    The invoice row is locked first (FOR UPDATE), so two cashiers paying the same invoice at the same
--    moment are handled one after the other and cannot both slip under the total.
-- =============================================================================================
create function payment_apply() returns trigger
  language plpgsql
  as $$
declare
  v_inv  invoices%rowtype;
  v_paid numeric(12,2);
begin
  select * into v_inv from invoices where id = new.invoice_id for update;

  if v_inv.status not in ('issued', 'partially_paid') then
    raise exception 'invoice_not_payable: invoice % is %, only issued invoices take payments', v_inv.invoice_no, v_inv.status
      using errcode = 'P0001';
  end if;

  -- This AFTER trigger sees the new payment, so the sum already includes it.
  select coalesce(sum(amount), 0) into v_paid from payments where invoice_id = new.invoice_id;

  if v_paid > v_inv.total then
    raise exception 'overpayment: % would bring the paid amount to %, but the invoice total is %',
      new.amount, v_paid, v_inv.total
      using errcode = 'P0001';
  end if;

  update invoices
     set status = case when v_paid = v_inv.total then 'paid'::invoice_status else 'partially_paid'::invoice_status end
   where id = new.invoice_id;
  return null;
end
$$;
create trigger payments_apply_trg after insert on payments
  for each row execute function payment_apply();

-- =============================================================================================
-- 4. Live queue: tell listeners (the API's SSE stream) when an appointment is created or changes status.
--    Channel per clinic: queue_<clinic_id>. pg_notify is transactional: listeners hear it only on COMMIT.
-- =============================================================================================
create function queue_notify() returns trigger
  language plpgsql
  as $$
begin
  if tg_op = 'INSERT' or old.status is distinct from new.status then
    perform pg_notify(
      'queue_' || new.clinic_id,
      json_build_object(
        'appointmentId', new.id::text,
        'doctorId',      new.doctor_id::text,
        'status',        new.status,
        'tokenNo',       new.token_no,
        'visitDate',     new.visit_date
      )::text
    );
  end if;
  return null;
end
$$;
create trigger appointments_queue_notify_trg after insert or update of status on appointments
  for each row execute function queue_notify();
