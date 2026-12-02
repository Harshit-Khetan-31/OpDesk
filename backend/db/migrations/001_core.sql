-- 001_core.sql: enums, tenancy helpers, platform, staff and patient tables, with Row-Level Security.
-- DBMS concepts: DDL with named constraints (PK, FK, UNIQUE, CHECK, NOT NULL, DEFAULT), enum types,
-- a user-defined range type + EXCLUDE constraint, ISA specialization (users -> doctors), a multivalued
-- attribute in its own table (patient_allergies), same-tenant composite foreign keys, Row-Level Security,
-- GRANT/REVOKE (least privilege), a trigger and an upsert-based gap-free counter.
-- Design: docs/DATA-MODEL.md §3–4. Runs as opdesk_owner inside one transaction (the runner adds it).

-- Extensions (already created by bootstrap; repeated so a fresh database such as Neon gets them too).
create extension if not exists btree_gist;
create extension if not exists pg_trgm;
create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------------------------
-- Schema rights: only the owner creates objects; the app and the AI role may look up names.
-- ---------------------------------------------------------------------------------------------
revoke all on schema public from public;
grant usage on schema public to opdesk_app, opdesk_ai;

-- ---------------------------------------------------------------------------------------------
-- Enums (docs/DATA-MODEL.md §3). All are created here so later migrations only add tables.
-- ---------------------------------------------------------------------------------------------
create type user_role          as enum ('owner', 'admin', 'receptionist', 'doctor', 'patient');
create type gender             as enum ('female', 'male', 'other', 'undisclosed');
create type blood_group        as enum ('A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-');
create type appointment_status as enum ('booked', 'checked_in', 'in_consultation', 'completed', 'cancelled', 'no_show');
create type booking_source     as enum ('walk_in', 'phone', 'online');
create type allergy_severity   as enum ('mild', 'moderate', 'severe');
create type medicine_form      as enum ('tablet', 'capsule', 'syrup', 'injection', 'ointment', 'drops', 'inhaler', 'other');
create type lab_order_status   as enum ('ordered', 'sample_collected', 'resulted', 'cancelled');
create type ward_type          as enum ('general', 'semi_private', 'private', 'icu');
create type invoice_status     as enum ('draft', 'issued', 'partially_paid', 'paid', 'void');
create type invoice_item_type  as enum ('consultation', 'lab', 'bed', 'procedure', 'medicine', 'other');
create type payment_method     as enum ('cash', 'upi', 'card', 'insurance');
create type notify_channel     as enum ('whatsapp', 'sms', 'email');
create type notify_status      as enum ('queued', 'sent', 'failed', 'cancelled');

-- A user-defined range type over time of day, used to stop overlapping schedule sessions.
create type timerange as range (subtype = time);

-- ---------------------------------------------------------------------------------------------
-- Tenant context. The API runs every request inside a transaction that does
--   select set_config('app.clinic_id', $1, true), set_config('app.user_id', $2, true)
-- `nullif(…, '')` matters: once a SET LOCAL ends, the setting reads as '' (not NULL) for the rest of the
-- session, and ''::bigint would raise an error instead of simply matching no rows.
-- ---------------------------------------------------------------------------------------------
create function app_clinic_id() returns bigint
  language sql stable parallel safe
  as $$ select nullif(current_setting('app.clinic_id', true), '')::bigint $$;

create function app_user_id() returns bigint
  language sql stable parallel safe
  as $$ select nullif(current_setting('app.user_id', true), '')::bigint $$;

-- Keeps updated_at current on every UPDATE (attached to each mutable table below).
create function set_updated_at() returns trigger
  language plpgsql
  as $$
begin
  new.updated_at := now();
  return new;
end
$$;

-- =============================================================================================
-- Platform
-- =============================================================================================
create table clinics (
  id         bigint generated always as identity primary key,
  name       text        not null,
  slug       text        not null,
  city       text        not null,
  state      text        not null,
  phone      text,
  gstin      text,
  timezone   text        not null default 'Asia/Kolkata',
  plan       text        not null default 'trial',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint clinics_slug_uniq  unique (slug),
  constraint clinics_slug_chk   check (slug ~ '^[a-z0-9-]{3,40}$'),
  constraint clinics_name_chk   check (length(btrim(name)) between 2 and 120),
  constraint clinics_phone_chk  check (phone is null or phone ~ '^[6-9][0-9]{9}$'),
  constraint clinics_gstin_chk  check (gstin is null or gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  constraint clinics_plan_chk   check (plan in ('trial', 'basic', 'pro'))
);

-- Gap-free per-clinic numbers (MRN, invoice no.). One row per (clinic, counter).
create table clinic_counters (
  clinic_id    bigint not null references clinics (id) on delete cascade,
  counter_name text   not null,
  last_value   bigint not null default 0,
  constraint clinic_counters_pkey      primary key (clinic_id, counter_name),
  constraint clinic_counters_name_chk  check (counter_name in ('mrn', 'invoice')),
  constraint clinic_counters_value_chk check (last_value >= 0)
);

create table users (
  id            bigint generated always as identity primary key,
  clinic_id     bigint      not null references clinics (id),
  email         text        not null,
  password_hash text        not null,
  full_name     text        not null,
  phone         text,
  role          user_role   not null,
  is_active     boolean     not null default true,
  last_login_at timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint users_clinic_email_uniq unique (clinic_id, email),
  constraint users_clinic_id_uniq    unique (clinic_id, id),   -- target of same-clinic composite FKs
  constraint users_email_chk         check (email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  constraint users_phone_chk         check (phone is null or phone ~ '^[6-9][0-9]{9}$'),
  constraint users_full_name_chk     check (length(btrim(full_name)) between 2 and 120)
);

-- =============================================================================================
-- Staff and scheduling
-- =============================================================================================
create table departments (
  id          bigint generated always as identity primary key,
  clinic_id   bigint      not null references clinics (id),
  name        text        not null,
  description text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint departments_clinic_name_uniq unique (clinic_id, name),
  constraint departments_clinic_id_uniq   unique (clinic_id, id)
);

-- ISA specialization: a doctor IS a user. Shares the user's primary key (1 : 0..1).
create table doctors (
  user_id          bigint        primary key,
  clinic_id        bigint        not null references clinics (id),
  department_id    bigint        not null,
  medical_reg_no   text          not null,
  qualification    text          not null,
  consultation_fee numeric(12,2) not null,
  slot_minutes     smallint      not null default 15,
  room_label       text,
  experience_years smallint,
  created_at       timestamptz   not null default now(),
  updated_at       timestamptz   not null default now(),
  constraint doctors_user_fk         foreign key (clinic_id, user_id) references users (clinic_id, id) on delete cascade,
  constraint doctors_department_fk   foreign key (clinic_id, department_id) references departments (clinic_id, id),
  constraint doctors_clinic_reg_uniq unique (clinic_id, medical_reg_no),
  constraint doctors_clinic_user_uniq unique (clinic_id, user_id),
  constraint doctors_fee_chk         check (consultation_fee >= 0),
  constraint doctors_slot_chk        check (slot_minutes in (10, 15, 20, 30)),
  constraint doctors_experience_chk  check (experience_years is null or experience_years between 0 and 60)
);

create table doctor_schedules (
  id         bigint generated always as identity primary key,
  clinic_id  bigint      not null references clinics (id),
  doctor_id  bigint      not null,
  weekday    smallint    not null,
  start_time time        not null,
  end_time   time        not null,
  created_at timestamptz not null default now(),
  constraint doctor_schedules_doctor_fk  foreign key (clinic_id, doctor_id) references doctors (clinic_id, user_id) on delete cascade,
  constraint doctor_schedules_weekday_chk check (weekday between 0 and 6),   -- 0 = Sunday
  constraint doctor_schedules_time_chk   check (end_time > start_time),
  -- 10:00–13:00 and 17:00–20:00 is fine; 10:00–13:00 and 12:00–14:00 on the same weekday is rejected (23P01).
  constraint doctor_schedules_no_overlap_excl
    exclude using gist (doctor_id with =, weekday with =, timerange(start_time, end_time, '[)') with &&)
);

create table doctor_leaves (
  id         bigint generated always as identity primary key,
  clinic_id  bigint      not null references clinics (id),
  doctor_id  bigint      not null,
  leave_date date        not null,
  reason     text,
  created_at timestamptz not null default now(),
  constraint doctor_leaves_doctor_fk   foreign key (clinic_id, doctor_id) references doctors (clinic_id, user_id) on delete cascade,
  constraint doctor_leaves_doctor_date_uniq unique (doctor_id, leave_date)
);

-- =============================================================================================
-- Patients
-- =============================================================================================
create table patients (
  id                      bigint generated always as identity primary key,
  clinic_id               bigint      not null references clinics (id),
  user_id                 bigint,
  mrn                     text        not null,
  full_name               text        not null,
  gender                  gender      not null,
  date_of_birth           date        not null,
  phone                   text        not null,
  email                   text,
  address_line            text,
  city                    text,
  pincode                 text,
  blood_group             blood_group,
  emergency_contact_name  text,
  emergency_contact_phone text,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  constraint patients_user_fk          foreign key (clinic_id, user_id) references users (clinic_id, id),
  constraint patients_user_uniq        unique (user_id),
  constraint patients_clinic_mrn_uniq  unique (clinic_id, mrn),
  constraint patients_clinic_id_uniq   unique (clinic_id, id),
  constraint patients_mrn_chk          check (mrn ~ '^OPD-[0-9]{6,}$'),
  constraint patients_full_name_chk    check (length(btrim(full_name)) between 2 and 120),
  constraint patients_dob_chk          check (date_of_birth between date '1900-01-01' and current_date),
  constraint patients_phone_chk        check (phone ~ '^[6-9][0-9]{9}$'),
  constraint patients_email_chk        check (email is null or (email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  constraint patients_pincode_chk      check (pincode is null or pincode ~ '^[1-9][0-9]{5}$'),
  constraint patients_emergency_phone_chk check (emergency_contact_phone is null or emergency_contact_phone ~ '^[6-9][0-9]{9}$')
);

-- Multivalued attribute "allergies" in its own table (1NF).
create table patient_allergies (
  patient_id bigint           not null,
  allergen   text             not null,
  clinic_id  bigint           not null references clinics (id),
  severity   allergy_severity not null,
  notes      text,
  created_at timestamptz      not null default now(),
  constraint patient_allergies_pkey       primary key (patient_id, allergen),
  constraint patient_allergies_patient_fk foreign key (clinic_id, patient_id) references patients (clinic_id, id) on delete cascade,
  constraint patient_allergies_allergen_chk check (length(btrim(allergen)) between 1 and 80)
);

-- =============================================================================================
-- Gap-free MRN: OPD-000001, OPD-000002, … per clinic.
-- The upsert takes a row lock on the clinic's counter, so two concurrent registrations queue up
-- instead of getting the same number, and a rolled-back registration also rolls back the increment
-- (a sequence would leave a gap). Runs as the caller, so RLS keeps it inside the caller's clinic.
-- =============================================================================================
create function next_mrn(p_clinic_id bigint) returns text
  language plpgsql
  as $$
declare
  v_next bigint;
begin
  insert into clinic_counters as c (clinic_id, counter_name, last_value)
  values (p_clinic_id, 'mrn', 1)
  on conflict (clinic_id, counter_name) do update set last_value = c.last_value + 1
  returning c.last_value into v_next;
  return 'OPD-' || lpad(v_next::text, 6, '0');
end
$$;

-- Fill patients.mrn automatically when the insert does not give one.
create function patients_assign_mrn() returns trigger
  language plpgsql
  as $$
begin
  if new.mrn is null then
    new.mrn := next_mrn(new.clinic_id);
  end if;
  return new;
end
$$;

create trigger patients_assign_mrn_trg before insert on patients
  for each row execute function patients_assign_mrn();

create trigger clinics_updated_at_trg     before update on clinics     for each row execute function set_updated_at();
create trigger users_updated_at_trg       before update on users       for each row execute function set_updated_at();
create trigger departments_updated_at_trg before update on departments for each row execute function set_updated_at();
create trigger doctors_updated_at_trg     before update on doctors     for each row execute function set_updated_at();
create trigger patients_updated_at_trg    before update on patients    for each row execute function set_updated_at();

-- =============================================================================================
-- Row-Level Security: every tenant row is visible only inside its own clinic's context.
-- FORCE makes the policies apply to the table owner too; opdesk_app has NOBYPASSRLS.
-- =============================================================================================
alter table clinics enable row level security;
alter table clinics force row level security;
create policy clinics_tenant on clinics
  using (id = app_clinic_id()) with check (id = app_clinic_id());

alter table clinic_counters enable row level security;
alter table clinic_counters force row level security;
create policy clinic_counters_tenant on clinic_counters
  using (clinic_id = app_clinic_id()) with check (clinic_id = app_clinic_id());

alter table users enable row level security;
alter table users force row level security;
create policy users_tenant on users
  using (clinic_id = app_clinic_id()) with check (clinic_id = app_clinic_id());

alter table departments enable row level security;
alter table departments force row level security;
create policy departments_tenant on departments
  using (clinic_id = app_clinic_id()) with check (clinic_id = app_clinic_id());

alter table doctors enable row level security;
alter table doctors force row level security;
create policy doctors_tenant on doctors
  using (clinic_id = app_clinic_id()) with check (clinic_id = app_clinic_id());

alter table doctor_schedules enable row level security;
alter table doctor_schedules force row level security;
create policy doctor_schedules_tenant on doctor_schedules
  using (clinic_id = app_clinic_id()) with check (clinic_id = app_clinic_id());

alter table doctor_leaves enable row level security;
alter table doctor_leaves force row level security;
create policy doctor_leaves_tenant on doctor_leaves
  using (clinic_id = app_clinic_id()) with check (clinic_id = app_clinic_id());

alter table patients enable row level security;
alter table patients force row level security;
create policy patients_tenant on patients
  using (clinic_id = app_clinic_id()) with check (clinic_id = app_clinic_id());

alter table patient_allergies enable row level security;
alter table patient_allergies force row level security;
create policy patient_allergies_tenant on patient_allergies
  using (clinic_id = app_clinic_id()) with check (clinic_id = app_clinic_id());

-- Indexes on clinic_id for RLS filtering. Tables with a unique (clinic_id, …) key already have one
-- (users, departments, doctors, patients, clinic_counters); these cover the rest.
create index doctor_schedules_clinic_idx  on doctor_schedules (clinic_id);
create index doctor_leaves_clinic_idx     on doctor_leaves (clinic_id);
create index patient_allergies_clinic_idx on patient_allergies (clinic_id);

-- =============================================================================================
-- Grants (least privilege). Clinics are created only by signup_clinic() (security definer, T2.2),
-- so the app may read and update its own clinic but not insert or delete one.
-- No DELETE on clinical records: patients are never hard-deleted (DATA-MODEL §8.14).
-- =============================================================================================
grant select, update                 on clinics           to opdesk_app;
grant select, insert, update         on clinic_counters   to opdesk_app;
grant select, insert, update         on users             to opdesk_app;
grant select, insert, update         on departments       to opdesk_app;
grant select, insert, update         on doctors           to opdesk_app;
grant select, insert, update, delete on doctor_schedules  to opdesk_app;
grant select, insert, update, delete on doctor_leaves     to opdesk_app;
grant select, insert, update         on patients          to opdesk_app;
grant select, insert, update, delete on patient_allergies to opdesk_app;

revoke execute on function app_clinic_id(), app_user_id(), next_mrn(bigint) from public;
grant execute on function app_clinic_id(), app_user_id() to opdesk_app, opdesk_ai;
grant execute on function next_mrn(bigint) to opdesk_app;
