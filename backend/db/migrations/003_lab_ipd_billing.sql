-- 003_lab_ipd_billing.sql: lab orders, wards/beds/admissions, invoices/items/payments, and system tables.
-- DBMS concepts: M:N junction with a historical price (lab_order_items.price_at_order), partial unique
-- indexes ("one active admission per bed"), a STORED generated column (invoice_items.amount), multi-column
-- CHECKs (invoice arithmetic, num_nonnulls), weak entity (invoice_items), an insert-only audit table
-- enforced by GRANTs, gap-free invoice numbers, jsonb columns, RLS, least privilege.
-- Design: docs/DATA-MODEL.md §4 "Lab", "In-patient", "Billing", "System". Runs as opdesk_owner in one transaction.

-- =============================================================================================
-- Lab
-- =============================================================================================
create table lab_tests (
  id               bigint generated always as identity primary key,
  clinic_id        bigint        not null references clinics (id),
  code             text          not null,           -- "CBC"
  name             text          not null,           -- "Complete blood count"
  price            numeric(12,2) not null,           -- the current catalog price
  sample_type      text,
  turnaround_hours smallint,
  reference_range  text,
  unit             text,
  is_active        boolean       not null default true,
  created_at       timestamptz   not null default now(),
  updated_at       timestamptz   not null default now(),
  constraint lab_tests_clinic_code_uniq unique (clinic_id, code),
  constraint lab_tests_clinic_id_uniq   unique (clinic_id, id),
  constraint lab_tests_code_chk         check (code ~ '^[A-Z0-9-]{2,20}$'),
  constraint lab_tests_price_chk        check (price >= 0),
  constraint lab_tests_turnaround_chk   check (turnaround_hours is null or turnaround_hours between 1 and 720)
);

create table lab_orders (
  id              bigint generated always as identity primary key,
  clinic_id       bigint           not null references clinics (id),
  consultation_id bigint           not null,
  status          lab_order_status not null default 'ordered',
  ordered_at      timestamptz      not null default now(),
  collected_at    timestamptz,
  resulted_at     timestamptz,
  created_at      timestamptz      not null default now(),
  updated_at      timestamptz      not null default now(),
  constraint lab_orders_consultation_fk foreign key (clinic_id, consultation_id) references consultations (clinic_id, id),
  constraint lab_orders_clinic_id_uniq  unique (clinic_id, id),
  constraint lab_orders_times_chk check (
    (collected_at is null or collected_at >= ordered_at)
    and (resulted_at is null or resulted_at >= coalesce(collected_at, ordered_at))
  )
);
create index lab_orders_clinic_status_idx on lab_orders (clinic_id, status);
create index lab_orders_consultation_idx  on lab_orders (consultation_id);

-- M:N between orders and tests. price_at_order is the price ON THE DAY of the order: a historical fact,
-- not a redundant copy of lab_tests.price (docs/NORMALIZATION.md §7).
create table lab_order_items (
  lab_order_id   bigint        not null,
  lab_test_id    bigint        not null,
  clinic_id      bigint        not null references clinics (id),
  price_at_order numeric(12,2) not null,
  result_value   text,
  is_abnormal    boolean,
  created_at     timestamptz   not null default now(),
  constraint lab_order_items_pkey     primary key (lab_order_id, lab_test_id),
  constraint lab_order_items_order_fk foreign key (clinic_id, lab_order_id) references lab_orders (clinic_id, id) on delete cascade,
  constraint lab_order_items_test_fk  foreign key (clinic_id, lab_test_id) references lab_tests (clinic_id, id),
  constraint lab_order_items_price_chk check (price_at_order >= 0)
);
create index lab_order_items_clinic_idx on lab_order_items (clinic_id);
create index lab_order_items_test_idx   on lab_order_items (lab_test_id);

-- =============================================================================================
-- In-patient: wards, beds, admissions
-- =============================================================================================
create table wards (
  id         bigint generated always as identity primary key,
  clinic_id  bigint        not null references clinics (id),
  name       text          not null,
  ward_type  ward_type     not null,
  daily_rate numeric(12,2) not null,
  created_at timestamptz   not null default now(),
  updated_at timestamptz   not null default now(),
  constraint wards_clinic_name_uniq unique (clinic_id, name),
  constraint wards_clinic_id_uniq   unique (clinic_id, id),
  constraint wards_rate_chk         check (daily_rate >= 0)
);

create table beds (
  id         bigint generated always as identity primary key,
  clinic_id  bigint      not null references clinics (id),
  ward_id    bigint      not null,
  bed_code   text        not null,                 -- "G-04"
  is_active  boolean     not null default true,
  created_at timestamptz not null default now(),
  constraint beds_ward_fk         foreign key (clinic_id, ward_id) references wards (clinic_id, id),
  constraint beds_ward_code_uniq  unique (ward_id, bed_code),
  constraint beds_clinic_id_uniq  unique (clinic_id, id),
  constraint beds_code_chk        check (bed_code ~ '^[A-Z0-9-]{1,12}$')
);

create table admissions (
  id                  bigint generated always as identity primary key,
  clinic_id           bigint      not null references clinics (id),
  patient_id          bigint      not null,
  bed_id              bigint      not null,
  admitting_doctor_id bigint      not null,
  admitted_at         timestamptz not null default now(),
  discharged_at       timestamptz,
  reason              text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint admissions_patient_fk foreign key (clinic_id, patient_id) references patients (clinic_id, id),
  constraint admissions_bed_fk     foreign key (clinic_id, bed_id) references beds (clinic_id, id),
  constraint admissions_doctor_fk  foreign key (clinic_id, admitting_doctor_id) references doctors (clinic_id, user_id),
  constraint admissions_clinic_id_uniq unique (clinic_id, id),
  constraint admissions_discharge_chk  check (discharged_at is null or discharged_at > admitted_at)
);
-- A bed holds one patient at a time and a patient lies in one bed at a time:
-- partial unique indexes only over admissions that are still open.
create unique index admissions_bed_active_uniq     on admissions (bed_id)     where discharged_at is null;
create unique index admissions_patient_active_uniq on admissions (patient_id) where discharged_at is null;
create index admissions_clinic_idx on admissions (clinic_id, admitted_at);

-- =============================================================================================
-- Billing
-- =============================================================================================
create table invoices (
  id             bigint generated always as identity primary key,
  clinic_id      bigint         not null references clinics (id),
  invoice_no     text           not null,
  patient_id     bigint         not null,
  appointment_id bigint,
  admission_id   bigint,
  status         invoice_status not null default 'draft',
  subtotal       numeric(12,2)  not null default 0,   -- kept equal to sum(invoice_items.amount) by a trigger (T1.7)
  discount       numeric(12,2)  not null default 0,
  tax            numeric(12,2)  not null default 0,
  total          numeric(12,2)  not null default 0,
  issued_at      timestamptz,
  notes          text,
  created_at     timestamptz    not null default now(),
  updated_at     timestamptz    not null default now(),
  constraint invoices_patient_fk     foreign key (clinic_id, patient_id) references patients (clinic_id, id),
  constraint invoices_appointment_fk foreign key (clinic_id, appointment_id) references appointments (clinic_id, id),
  constraint invoices_admission_fk   foreign key (clinic_id, admission_id) references admissions (clinic_id, id),
  constraint invoices_clinic_no_uniq     unique (clinic_id, invoice_no),
  constraint invoices_clinic_id_uniq     unique (clinic_id, id),
  constraint invoices_appointment_uniq   unique (appointment_id),
  constraint invoices_admission_uniq     unique (admission_id),
  constraint invoices_no_chk             check (invoice_no ~ '^INV-[0-9]{4}-[0-9]{6,}$'),
  constraint invoices_amounts_chk        check (subtotal >= 0 and discount >= 0 and tax >= 0 and discount <= subtotal),
  constraint invoices_total_chk          check (total = subtotal - discount + tax),
  -- An invoice bills an OPD visit, an admission, or neither (e.g. a lab-only walk-in), never both.
  constraint invoices_source_chk         check (num_nonnulls(appointment_id, admission_id) <= 1),
  constraint invoices_issued_chk         check (status = 'draft' or issued_at is not null)
);
create index invoices_clinic_status_idx on invoices (clinic_id, status);
create index invoices_patient_idx       on invoices (clinic_id, patient_id);

-- Weak entity: identified by its invoice plus a line number.
create table invoice_items (
  invoice_id  bigint            not null,
  line_no     smallint          not null,
  clinic_id   bigint            not null references clinics (id),
  item_type   invoice_item_type not null,
  description text              not null,
  quantity    numeric(10,2)     not null default 1,
  unit_price  numeric(12,2)     not null,          -- the price at billing time (historical fact)
  -- Derived, but computed by the database itself, so it can never disagree with quantity × unit_price.
  amount      numeric(12,2)     generated always as (round(quantity * unit_price, 2)) stored,
  created_at  timestamptz       not null default now(),
  constraint invoice_items_pkey       primary key (invoice_id, line_no),
  constraint invoice_items_invoice_fk foreign key (clinic_id, invoice_id) references invoices (clinic_id, id) on delete cascade,
  constraint invoice_items_line_chk   check (line_no between 1 and 500),
  constraint invoice_items_qty_chk    check (quantity > 0),
  constraint invoice_items_price_chk  check (unit_price >= 0),
  constraint invoice_items_desc_chk   check (length(btrim(description)) between 1 and 200)
);
create index invoice_items_clinic_idx on invoice_items (clinic_id);

create table payments (
  id          bigint generated always as identity primary key,
  clinic_id   bigint         not null references clinics (id),
  invoice_id  bigint         not null,
  amount      numeric(12,2)  not null,
  method      payment_method not null,
  reference   text,                                 -- UPI ref / card last 4
  paid_at     timestamptz    not null default now(),
  received_by bigint         not null,
  created_at  timestamptz    not null default now(),
  constraint payments_invoice_fk     foreign key (clinic_id, invoice_id) references invoices (clinic_id, id),
  constraint payments_received_by_fk foreign key (clinic_id, received_by) references users (clinic_id, id),
  constraint payments_amount_chk     check (amount > 0)
);
create index payments_invoice_idx on payments (invoice_id);
create index payments_clinic_idx  on payments (clinic_id);

-- Gap-free invoice numbers per clinic: INV-2026-000001. Same counter technique as next_mrn() (001).
create function next_invoice_no(p_clinic_id bigint) returns text
  language plpgsql
  as $$
declare
  v_next bigint;
  v_year text;
begin
  insert into clinic_counters as c (clinic_id, counter_name, last_value)
  values (p_clinic_id, 'invoice', 1)
  on conflict (clinic_id, counter_name) do update set last_value = c.last_value + 1
  returning c.last_value into v_next;

  select to_char(now() at time zone cl.timezone, 'YYYY') into v_year from clinics cl where cl.id = p_clinic_id;
  return 'INV-' || coalesce(v_year, to_char(now(), 'YYYY')) || '-' || lpad(v_next::text, 6, '0');
end
$$;

create function invoices_assign_no() returns trigger
  language plpgsql
  as $$
begin
  if new.invoice_no is null then
    new.invoice_no := next_invoice_no(new.clinic_id);
  end if;
  return new;
end
$$;
create trigger invoices_assign_no_trg before insert on invoices
  for each row execute function invoices_assign_no();

-- =============================================================================================
-- System tables
-- =============================================================================================
create table notifications (
  id             bigint generated always as identity primary key,
  clinic_id      bigint         not null references clinics (id),
  patient_id     bigint         not null,
  appointment_id bigint,
  channel        notify_channel not null,
  template       text           not null,           -- "appointment_reminder"
  payload        jsonb          not null default '{}'::jsonb,
  status         notify_status  not null default 'queued',
  scheduled_for  timestamptz    not null default now(),
  sent_at        timestamptz,
  provider_ref   text,
  error          text,
  created_at     timestamptz    not null default now(),
  updated_at     timestamptz    not null default now(),
  constraint notifications_patient_fk     foreign key (clinic_id, patient_id) references patients (clinic_id, id),
  constraint notifications_appointment_fk foreign key (clinic_id, appointment_id) references appointments (clinic_id, id),
  constraint notifications_sent_chk       check (status <> 'sent' or sent_at is not null)
);
create index notifications_due_idx on notifications (scheduled_for) where status = 'queued';
create index notifications_clinic_idx on notifications (clinic_id);

-- Insert-only history of changes to clinical and billing rows (written by the audit trigger, T1.7).
-- "Insert-only" is enforced by privileges: the app role gets SELECT and INSERT, never UPDATE or DELETE.
create table audit_log (
  id         bigint generated always as identity primary key,
  clinic_id  bigint      not null references clinics (id),
  table_name text        not null,
  row_pk     text        not null,
  action     char(1)     not null,
  changed_by bigint,                                 -- app.user_id at the time, null for system jobs
  changed_at timestamptz not null default now(),
  old_row    jsonb,
  new_row    jsonb,
  constraint audit_log_action_chk check (action in ('I', 'U', 'D')),
  constraint audit_log_rows_chk check (
    (action = 'I' and old_row is null and new_row is not null)
    or (action = 'U' and old_row is not null and new_row is not null)
    or (action = 'D' and old_row is not null and new_row is null)
  )
);
create index audit_log_clinic_time_idx on audit_log (clinic_id, changed_at desc);
create index audit_log_row_idx on audit_log (table_name, row_pk);

-- Every "Ask OPDesk" question, the SQL the model wrote, and what the guard decided.
create table ai_query_log (
  id            bigint generated always as identity primary key,
  clinic_id     bigint      not null references clinics (id),
  user_id       bigint      not null,
  question      text        not null,
  generated_sql text,
  status        text        not null,
  reject_reason text,
  row_count     integer,
  duration_ms   integer,
  created_at    timestamptz not null default now(),
  constraint ai_query_log_user_fk    foreign key (clinic_id, user_id) references users (clinic_id, id),
  constraint ai_query_log_status_chk check (status in ('ok', 'rejected', 'error')),
  constraint ai_query_log_numbers_chk check ((row_count is null or row_count >= 0) and (duration_ms is null or duration_ms >= 0))
);
create index ai_query_log_clinic_time_idx on ai_query_log (clinic_id, created_at desc);

-- updated_at maintenance
create trigger lab_tests_updated_at_trg     before update on lab_tests     for each row execute function set_updated_at();
create trigger lab_orders_updated_at_trg    before update on lab_orders    for each row execute function set_updated_at();
create trigger wards_updated_at_trg         before update on wards         for each row execute function set_updated_at();
create trigger admissions_updated_at_trg    before update on admissions    for each row execute function set_updated_at();
create trigger invoices_updated_at_trg      before update on invoices      for each row execute function set_updated_at();
create trigger notifications_updated_at_trg before update on notifications for each row execute function set_updated_at();

-- =============================================================================================
-- Row-Level Security on every tenant table (same pattern as 001)
-- =============================================================================================
do $$
declare
  t text;
begin
  foreach t in array array['lab_tests', 'lab_orders', 'lab_order_items', 'wards', 'beds', 'admissions',
                           'invoices', 'invoice_items', 'payments', 'notifications', 'audit_log', 'ai_query_log']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format(
      'create policy %I on %I using (clinic_id = app_clinic_id()) with check (clinic_id = app_clinic_id())',
      t || '_tenant', t);
  end loop;
end
$$;

-- =============================================================================================
-- Grants. No DELETE on billing or clinical rows (invoices are voided, admissions discharged);
-- lab order items and invoice items of a draft may be removed while it is being built.
-- audit_log and ai_query_log: SELECT + INSERT only, so history cannot be rewritten by the app.
-- =============================================================================================
grant select, insert, update         on lab_tests       to opdesk_app;
grant select, insert, update         on lab_orders      to opdesk_app;
grant select, insert, update, delete on lab_order_items to opdesk_app;
grant select, insert, update         on wards           to opdesk_app;
grant select, insert, update         on beds            to opdesk_app;
grant select, insert, update         on admissions      to opdesk_app;
grant select, insert, update         on invoices        to opdesk_app;
grant select, insert, update, delete on invoice_items   to opdesk_app;
grant select, insert                 on payments        to opdesk_app;
grant select, insert, update         on notifications   to opdesk_app;
grant select, insert                 on audit_log       to opdesk_app;
grant select, insert                 on ai_query_log    to opdesk_app;

revoke execute on function next_invoice_no(bigint) from public;
grant execute on function next_invoice_no(bigint) to opdesk_app;
