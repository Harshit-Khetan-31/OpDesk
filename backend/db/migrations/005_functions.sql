-- 005_functions.sql: the business rules that must hold even under concurrency, written as SQL functions.
-- DBMS concepts: stored functions in PL/pgSQL, transactions (each call is all-or-nothing), row locking
-- (SELECT … FOR UPDATE) to serialize token numbers, an exclusion constraint as the last line of defence
-- against races, a state machine, SECURITY DEFINER with a fixed search_path, role-specific RLS policies.
-- Errors use SQLSTATE P0001 with a "code:" prefix in the message (e.g. "invalid_transition: …"),
-- which the API maps to HTTP errors. next_invoice_no() is in 003.

-- =============================================================================================
-- 0. Lookups for the owner role.
--    SECURITY DEFINER functions below run as opdesk_owner. FORCE RLS applies to the owner too, so before
--    login (no app.clinic_id yet) they could not find a clinic by slug or a user by email.
--    These SELECT-only policies apply TO opdesk_owner alone; opdesk_app still sees only its own clinic.
-- =============================================================================================
create policy clinics_owner_lookup on clinics for select to opdesk_owner using (true);
create policy users_owner_lookup   on users   for select to opdesk_owner using (true);

-- =============================================================================================
-- 1. book_appointment: books one slot and hands out the next token number.
--    Checks, in order: tenant context, doctor exists (in this clinic), patient exists, slot not in the past,
--    doctor not on leave that day, slot inside a schedule session, slot aligned to slot_minutes.
--    The doctor row is locked FOR UPDATE, so two bookings for the same doctor run one after the other and
--    can never compute the same token. If two requests still race for the same time, the exclusion
--    constraint appointments_no_overlap_excl lets exactly one insert win (the loser gets SQLSTATE 23P01).
-- =============================================================================================
create function book_appointment(
  p_patient_id bigint,
  p_doctor_id  bigint,
  p_slot_start timestamptz,
  p_source     booking_source,
  p_reason     text default null
) returns appointments
  language plpgsql
  as $$
declare
  v_clinic_id bigint := app_clinic_id();
  v_doctor    doctors%rowtype;
  v_tz        text;
  v_local     timestamp;        -- the slot start on the clinic's wall clock
  v_slot_end  timestamptz;
  v_date      date;
  v_token     integer;
  v_row       appointments%rowtype;
begin
  if v_clinic_id is null then
    raise exception 'no_tenant: app.clinic_id is not set' using errcode = 'P0001';
  end if;

  select * into v_doctor from doctors where user_id = p_doctor_id for update;
  if not found then
    raise exception 'not_found: doctor % does not exist in this clinic', p_doctor_id using errcode = 'P0001';
  end if;

  if not exists (select 1 from patients where id = p_patient_id) then
    raise exception 'not_found: patient % does not exist in this clinic', p_patient_id using errcode = 'P0001';
  end if;

  if p_slot_start < now() then
    raise exception 'slot_in_past: % is in the past', p_slot_start using errcode = 'P0001';
  end if;

  select timezone into v_tz from clinics where id = v_clinic_id;
  v_local    := p_slot_start at time zone v_tz;
  v_date     := v_local::date;
  v_slot_end := p_slot_start + make_interval(mins => v_doctor.slot_minutes);

  if exists (select 1 from doctor_leaves where doctor_id = p_doctor_id and leave_date = v_date) then
    raise exception 'doctor_on_leave: the doctor is on leave on %', v_date using errcode = 'P0001';
  end if;

  -- The whole slot must fit inside one session, and start a whole number of slots after the session start.
  if not exists (
    select 1 from doctor_schedules s
     where s.doctor_id = p_doctor_id
       and s.weekday = extract(dow from v_local)
       and v_local::time >= s.start_time
       and (v_local + make_interval(mins => v_doctor.slot_minutes))::time <= s.end_time
       and v_local::time < (v_local + make_interval(mins => v_doctor.slot_minutes))::time   -- no wrap past midnight
  ) then
    raise exception 'outside_schedule: the doctor does not see patients at % on %', v_local::time, v_date using errcode = 'P0001';
  end if;

  if not exists (
    select 1 from doctor_schedules s
     where s.doctor_id = p_doctor_id
       and s.weekday = extract(dow from v_local)
       and v_local::time >= s.start_time
       and (extract(epoch from (v_local::time - s.start_time))::int / 60) % v_doctor.slot_minutes = 0
       and extract(second from v_local) = 0
  ) then
    raise exception 'slot_misaligned: slots for this doctor are % minutes long', v_doctor.slot_minutes using errcode = 'P0001';
  end if;

  -- Safe without a race: the doctor row lock above serializes every booking for this doctor.
  select coalesce(max(token_no), 0) + 1 into v_token
    from appointments where doctor_id = p_doctor_id and visit_date = v_date;

  insert into appointments (clinic_id, patient_id, doctor_id, slot_start, slot_end, visit_date, token_no,
                            source, reason, booked_by)
  values (v_clinic_id, p_patient_id, p_doctor_id, p_slot_start, v_slot_end, v_date, v_token,
          p_source, p_reason, case when p_source = 'online' then null else app_user_id() end)
  returning * into v_row;

  return v_row;
end
$$;

-- =============================================================================================
-- 2. set_appointment_status: the appointment state machine.
--      booked          -> checked_in | cancelled | no_show
--      checked_in      -> in_consultation | cancelled | no_show
--      in_consultation -> completed
--    completed, cancelled and no_show are final. Each move stamps its time column.
-- =============================================================================================
create function set_appointment_status(p_id bigint, p_status appointment_status) returns appointments
  language plpgsql
  as $$
declare
  v_row appointments%rowtype;
  v_ok  boolean;
begin
  select * into v_row from appointments where id = p_id for update;
  if not found then
    raise exception 'not_found: appointment % does not exist in this clinic', p_id using errcode = 'P0001';
  end if;

  v_ok := case v_row.status
            when 'booked'          then p_status in ('checked_in', 'cancelled', 'no_show')
            when 'checked_in'      then p_status in ('in_consultation', 'cancelled', 'no_show')
            when 'in_consultation' then p_status = 'completed'
            else false
          end;
  if not v_ok then
    raise exception 'invalid_transition: % -> % is not allowed', v_row.status, p_status using errcode = 'P0001';
  end if;

  update appointments
     set status        = p_status,
         checked_in_at = case when p_status = 'checked_in'      then now() else checked_in_at end,
         called_at     = case when p_status = 'in_consultation' then now() else called_at end,
         completed_at  = case when p_status = 'completed'       then now() else completed_at end,
         cancelled_at  = case when p_status = 'cancelled'       then now() else cancelled_at end
   where id = p_id
  returning * into v_row;
  return v_row;
end
$$;

-- =============================================================================================
-- 3. generate_opd_invoice: bills one OPD visit.
--    Line 1 is the doctor's consultation fee; then one line per lab test ordered during the visit, at the
--    price on the day of the order (price_at_order). The invoice is built as a draft (lines may only change
--    in draft, see invoice_items_lock) and then issued. Totals come from the invoice triggers (004).
-- =============================================================================================
create function generate_opd_invoice(p_appointment_id bigint) returns invoices
  language plpgsql
  as $$
declare
  v_appt appointments%rowtype;
  v_fee  numeric(12,2);
  v_inv  invoices%rowtype;
begin
  select * into v_appt from appointments where id = p_appointment_id for update;
  if not found then
    raise exception 'not_found: appointment % does not exist in this clinic', p_appointment_id using errcode = 'P0001';
  end if;
  if v_appt.status not in ('in_consultation', 'completed') then
    raise exception 'invalid_transition: only a visit in consultation or completed can be billed (status is %)', v_appt.status
      using errcode = 'P0001';
  end if;
  if exists (select 1 from invoices where appointment_id = p_appointment_id) then
    raise exception 'invoice_exists: appointment % already has an invoice', p_appointment_id using errcode = 'P0001';
  end if;

  select consultation_fee into v_fee from doctors where user_id = v_appt.doctor_id;

  insert into invoices (clinic_id, patient_id, appointment_id)
  values (v_appt.clinic_id, v_appt.patient_id, v_appt.id)
  returning * into v_inv;

  insert into invoice_items (invoice_id, line_no, clinic_id, item_type, description, quantity, unit_price)
  values (v_inv.id, 1, v_appt.clinic_id, 'consultation', 'OPD consultation', 1, v_fee);

  insert into invoice_items (invoice_id, line_no, clinic_id, item_type, description, quantity, unit_price)
  select v_inv.id,
         1 + row_number() over (order by lo.id, lt.code),
         v_appt.clinic_id, 'lab', lt.name || ' (' || lt.code || ')', 1, loi.price_at_order
    from consultations c
    join lab_orders lo       on lo.consultation_id = c.id and lo.status <> 'cancelled'
    join lab_order_items loi on loi.lab_order_id = lo.id
    join lab_tests lt        on lt.id = loi.lab_test_id
   where c.appointment_id = p_appointment_id;

  update invoices set status = 'issued', issued_at = now() where id = v_inv.id
  returning * into v_inv;
  return v_inv;
end
$$;

-- =============================================================================================
-- 4. discharge_patient: one transaction that closes an admission and bills it.
--    Sets discharged_at (which frees the bed: the "one active admission per bed" index only covers open
--    admissions), then invoices bed-days × the ward's daily rate (a part day counts as a full day, minimum 1).
--    If any step fails, the whole call rolls back and the patient is still admitted.
-- =============================================================================================
create function discharge_patient(p_admission_id bigint, p_discharged_at timestamptz default now()) returns invoices
  language plpgsql
  as $$
declare
  v_adm  admissions%rowtype;
  v_ward wards%rowtype;
  v_bed  beds%rowtype;
  v_days integer;
  v_inv  invoices%rowtype;
begin
  select * into v_adm from admissions where id = p_admission_id for update;
  if not found then
    raise exception 'not_found: admission % does not exist in this clinic', p_admission_id using errcode = 'P0001';
  end if;
  if v_adm.discharged_at is not null then
    raise exception 'already_discharged: admission % ended at %', p_admission_id, v_adm.discharged_at using errcode = 'P0001';
  end if;

  update admissions set discharged_at = p_discharged_at where id = p_admission_id
  returning * into v_adm;   -- admissions_discharge_chk rejects a discharge before the admission

  select * into v_bed  from beds  where id = v_adm.bed_id;
  select * into v_ward from wards where id = v_bed.ward_id;
  v_days := greatest(1, ceil(extract(epoch from (v_adm.discharged_at - v_adm.admitted_at)) / 86400.0)::int);

  insert into invoices (clinic_id, patient_id, admission_id)
  values (v_adm.clinic_id, v_adm.patient_id, v_adm.id)
  returning * into v_inv;

  insert into invoice_items (invoice_id, line_no, clinic_id, item_type, description, quantity, unit_price)
  values (v_inv.id, 1, v_adm.clinic_id, 'bed',
          v_ward.name || ' bed ' || v_bed.bed_code || ', ' || v_days || (case when v_days = 1 then ' day' else ' days' end),
          v_days, v_ward.daily_rate);

  update invoices set status = 'issued', issued_at = now() where id = v_inv.id
  returning * into v_inv;
  return v_inv;
end
$$;

-- =============================================================================================
-- 5. Sign-up and login lookups (the only SECURITY DEFINER functions).
--    They run as opdesk_owner because before sign-up/login there is no tenant context, so RLS would hide
--    everything from opdesk_app. search_path is pinned so a caller cannot redirect them to fake objects,
--    and they return only what the API needs.
-- =============================================================================================
create function signup_clinic(
  p_name text, p_slug text, p_city text, p_state text, p_phone text,
  p_owner_name text, p_owner_email text, p_password_hash text
) returns table (clinic_id bigint, user_id bigint)
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
declare
  v_prev_ctx  text := current_setting('app.clinic_id', true);
  v_clinic_id bigint;
  v_user_id   bigint;
begin
  if exists (select 1 from clinics where slug = p_slug) then
    raise exception 'slug_taken: the clinic address "%" is already used', p_slug using errcode = 'P0001';
  end if;

  v_clinic_id := nextval(pg_get_serial_sequence('clinics', 'id'));
  perform set_config('app.clinic_id', v_clinic_id::text, true);   -- satisfies the WITH CHECK of each policy

  insert into clinics (id, name, slug, city, state, phone) overriding system value
  values (v_clinic_id, p_name, p_slug, p_city, p_state, p_phone);

  insert into clinic_counters (clinic_id, counter_name) values (v_clinic_id, 'mrn'), (v_clinic_id, 'invoice');

  insert into users (clinic_id, email, password_hash, full_name, role)
  values (v_clinic_id, lower(p_owner_email), p_password_hash, p_owner_name, 'owner')
  returning id into v_user_id;

  perform set_config('app.clinic_id', coalesce(v_prev_ctx, ''), true);  -- do not leak the context to the caller
  return query select v_clinic_id, v_user_id;
end
$$;

create function auth_find_user(p_slug text, p_email text)
  returns table (user_id bigint, clinic_id bigint, role user_role, password_hash text, is_active boolean)
  language sql
  stable
  security definer
  set search_path = public, pg_temp
  as $$
  select u.id, u.clinic_id, u.role, u.password_hash, u.is_active
    from clinics c
    join users u on u.clinic_id = c.id
   where c.slug = p_slug
     and u.email = lower(p_email)
$$;

-- =============================================================================================
-- Execute rights: only the app role (functions are executable by PUBLIC by default).
-- =============================================================================================
revoke execute on function
  book_appointment(bigint, bigint, timestamptz, booking_source, text),
  set_appointment_status(bigint, appointment_status),
  generate_opd_invoice(bigint),
  discharge_patient(bigint, timestamptz),
  signup_clinic(text, text, text, text, text, text, text, text),
  auth_find_user(text, text)
  from public;

grant execute on function
  book_appointment(bigint, bigint, timestamptz, booking_source, text),
  set_appointment_status(bigint, appointment_status),
  generate_opd_invoice(bigint),
  discharge_patient(bigint, timestamptz),
  signup_clinic(text, text, text, text, text, text, text, text),
  auth_find_user(text, text)
  to opdesk_app;
