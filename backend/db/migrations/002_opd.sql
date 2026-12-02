-- 002_opd.sql: the OPD flow, from appointment to prescription, plus the global catalogs it uses.
-- DBMS concepts: EXCLUDE USING gist on a tstzrange with a WHERE clause (no double booking), a partial unique
-- index (one primary diagnosis), M:N junction tables (consultation_diagnoses, prescription_items),
-- a weak entity (prescription_items: parent + line_no), 1:1 relationships via UNIQUE NOT NULL foreign keys,
-- CHECK constraints on vitals and timestamps, Row-Level Security, least-privilege grants.
-- Design: docs/DATA-MODEL.md §4 "OPD flow". Runs as opdesk_owner inside one transaction.

-- =============================================================================================
-- Appointments
-- =============================================================================================
create table appointments (
  id            bigint generated always as identity primary key,
  clinic_id     bigint             not null references clinics (id),
  patient_id    bigint             not null,
  doctor_id     bigint             not null,
  slot_start    timestamptz        not null,
  slot_end      timestamptz        not null,
  -- The slot's date in the clinic's timezone (clinics.timezone), set by book_appointment().
  -- Stored because index expressions must be immutable and the timezone lives in another table.
  visit_date    date               not null,
  token_no      integer            not null,
  status        appointment_status not null default 'booked',
  source        booking_source     not null,
  reason        text,
  booked_by     bigint,            -- null for online bookings by the patient
  checked_in_at timestamptz,
  called_at     timestamptz,
  completed_at  timestamptz,
  cancelled_at  timestamptz,
  created_at    timestamptz        not null default now(),
  updated_at    timestamptz        not null default now(),
  constraint appointments_patient_fk   foreign key (clinic_id, patient_id) references patients (clinic_id, id),
  constraint appointments_doctor_fk    foreign key (clinic_id, doctor_id) references doctors (clinic_id, user_id),
  constraint appointments_booked_by_fk foreign key (clinic_id, booked_by) references users (clinic_id, id),
  constraint appointments_clinic_id_uniq unique (clinic_id, id),
  constraint appointments_slot_chk     check (slot_end > slot_start),
  constraint appointments_slot_len_chk check (slot_end - slot_start <= interval '2 hours'),
  constraint appointments_token_chk    check (token_no > 0),
  -- Queue timestamps happen in order: checked in, then called, then completed.
  constraint appointments_times_chk check (
    (checked_in_at is null or called_at is null or called_at >= checked_in_at)
    and (called_at is null or completed_at is null or completed_at >= called_at)
    and (checked_in_at is null or completed_at is null or completed_at >= checked_in_at)
  ),
  -- Token numbers restart every day for every doctor and are never reused that day.
  constraint appointments_token_uniq unique (doctor_id, visit_date, token_no),
  -- No double booking: two live appointments of one doctor may not overlap in time.
  -- Half-open '[)' so 10:00–10:15 and 10:15–10:30 touch without overlapping.
  -- Cancelled and no-show appointments free the slot again (the WHERE clause).
  constraint appointments_no_overlap_excl
    exclude using gist (doctor_id with =, tstzrange(slot_start, slot_end, '[)') with &&)
    where (status not in ('cancelled', 'no_show'))
);

create index appointments_clinic_doctor_slot_idx on appointments (clinic_id, doctor_id, slot_start);
create index appointments_clinic_date_status_idx on appointments (clinic_id, visit_date, status);
-- The live queue only looks at people still waiting.
create index appointments_waiting_idx on appointments (doctor_id, visit_date)
  where status in ('booked', 'checked_in');
create index appointments_patient_idx on appointments (clinic_id, patient_id);

-- =============================================================================================
-- Consultations (1 : 0..1 with appointments)
-- doctor_id and patient_id are NOT repeated here: they follow from the appointment (3NF, DATA-MODEL §8.7).
-- =============================================================================================
create table consultations (
  id              bigint generated always as identity primary key,
  clinic_id       bigint       not null references clinics (id),
  appointment_id  bigint       not null,
  chief_complaint text         not null,
  notes           text,
  bp_systolic     smallint,
  bp_diastolic    smallint,
  pulse           smallint,
  temperature_c   numeric(4,1),
  weight_kg       numeric(5,1),
  spo2            smallint,
  follow_up_date  date,
  created_at      timestamptz  not null default now(),
  updated_at      timestamptz  not null default now(),
  constraint consultations_appointment_fk   foreign key (clinic_id, appointment_id) references appointments (clinic_id, id),
  constraint consultations_appointment_uniq unique (appointment_id),
  constraint consultations_clinic_id_uniq   unique (clinic_id, id),
  constraint consultations_complaint_chk    check (length(btrim(chief_complaint)) between 2 and 500),
  constraint consultations_bp_systolic_chk  check (bp_systolic is null or bp_systolic between 60 and 260),
  constraint consultations_bp_diastolic_chk check (bp_diastolic is null or bp_diastolic between 30 and 160),
  constraint consultations_bp_order_chk     check (bp_systolic is null or bp_diastolic is null or bp_systolic > bp_diastolic),
  constraint consultations_pulse_chk        check (pulse is null or pulse between 20 and 250),
  constraint consultations_temperature_chk  check (temperature_c is null or temperature_c between 30 and 45),
  constraint consultations_weight_chk       check (weight_kg is null or weight_kg between 0.5 and 400),
  constraint consultations_spo2_chk         check (spo2 is null or spo2 between 50 and 100)
);

-- =============================================================================================
-- Global catalogs (shared by every clinic, no clinic_id, no RLS, read-only for the app)
-- =============================================================================================
create table icd_codes (
  code       text        primary key,          -- e.g. J06.9
  title      text        not null,
  chapter    text,
  created_at timestamptz not null default now(),
  constraint icd_codes_code_chk check (code ~ '^[A-Z][0-9]{2}(\.[0-9A-Z]{1,4})?$')
);

create table medicines (
  id           bigint generated always as identity primary key,
  generic_name text          not null,
  brand_name   text          not null,
  form         medicine_form not null,
  strength     text          not null,           -- "500 mg"
  created_at   timestamptz   not null default now(),
  constraint medicines_brand_strength_form_uniq unique (brand_name, strength, form)
);

-- =============================================================================================
-- Diagnoses: M:N between consultations and ICD codes
-- =============================================================================================
create table consultation_diagnoses (
  consultation_id bigint      not null,
  icd_code        text        not null references icd_codes (code),
  clinic_id       bigint      not null references clinics (id),
  is_primary      boolean     not null default false,
  created_at      timestamptz not null default now(),
  constraint consultation_diagnoses_pkey primary key (consultation_id, icd_code),
  constraint consultation_diagnoses_consultation_fk
    foreign key (clinic_id, consultation_id) references consultations (clinic_id, id) on delete cascade
);

-- At most one primary diagnosis per consultation: a partial unique index (only rows WHERE is_primary).
create unique index consultation_diagnoses_one_primary_uniq
  on consultation_diagnoses (consultation_id) where is_primary;
create index consultation_diagnoses_clinic_idx on consultation_diagnoses (clinic_id);
create index consultation_diagnoses_icd_idx on consultation_diagnoses (icd_code);

-- =============================================================================================
-- Prescriptions (1 : 0..1 with consultations) and their items (weak entity)
-- =============================================================================================
create table prescriptions (
  id              bigint generated always as identity primary key,
  clinic_id       bigint      not null references clinics (id),
  consultation_id bigint      not null,
  advice          text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint prescriptions_consultation_fk   foreign key (clinic_id, consultation_id) references consultations (clinic_id, id),
  constraint prescriptions_consultation_uniq unique (consultation_id),
  constraint prescriptions_clinic_id_uniq    unique (clinic_id, id)
);

-- Weak entity: identified by its prescription plus a line number; deleted with the prescription.
create table prescription_items (
  prescription_id bigint      not null,
  line_no         smallint    not null,
  clinic_id       bigint      not null references clinics (id),
  medicine_id     bigint      not null references medicines (id),
  dose            text        not null,            -- "1 tab", "5 ml"
  frequency       text        not null,            -- morning-noon-night, e.g. "1-0-1"
  duration_days   smallint    not null,
  timing          text        not null default 'after_food',
  instructions    text,
  created_at      timestamptz not null default now(),
  constraint prescription_items_pkey primary key (prescription_id, line_no),
  constraint prescription_items_prescription_fk
    foreign key (clinic_id, prescription_id) references prescriptions (clinic_id, id) on delete cascade,
  constraint prescription_items_line_chk      check (line_no between 1 and 50),
  constraint prescription_items_frequency_chk check (frequency ~ '^[0-9½]-[0-9½]-[0-9½]$'),
  constraint prescription_items_duration_chk  check (duration_days between 1 and 365),
  constraint prescription_items_timing_chk    check (timing in ('before_food', 'after_food', 'any')),
  constraint prescription_items_dose_chk      check (length(btrim(dose)) between 1 and 40)
);
create index prescription_items_clinic_idx on prescription_items (clinic_id);
create index prescription_items_medicine_idx on prescription_items (medicine_id);

-- updated_at maintenance
create trigger appointments_updated_at_trg  before update on appointments  for each row execute function set_updated_at();
create trigger consultations_updated_at_trg before update on consultations for each row execute function set_updated_at();
create trigger prescriptions_updated_at_trg before update on prescriptions for each row execute function set_updated_at();

-- =============================================================================================
-- Row-Level Security (same pattern as 001)
-- =============================================================================================
alter table appointments enable row level security;
alter table appointments force row level security;
create policy appointments_tenant on appointments
  using (clinic_id = app_clinic_id()) with check (clinic_id = app_clinic_id());

alter table consultations enable row level security;
alter table consultations force row level security;
create policy consultations_tenant on consultations
  using (clinic_id = app_clinic_id()) with check (clinic_id = app_clinic_id());

alter table consultation_diagnoses enable row level security;
alter table consultation_diagnoses force row level security;
create policy consultation_diagnoses_tenant on consultation_diagnoses
  using (clinic_id = app_clinic_id()) with check (clinic_id = app_clinic_id());

alter table prescriptions enable row level security;
alter table prescriptions force row level security;
create policy prescriptions_tenant on prescriptions
  using (clinic_id = app_clinic_id()) with check (clinic_id = app_clinic_id());

alter table prescription_items enable row level security;
alter table prescription_items force row level security;
create policy prescription_items_tenant on prescription_items
  using (clinic_id = app_clinic_id()) with check (clinic_id = app_clinic_id());

-- =============================================================================================
-- Grants. Appointments are cancelled, never deleted. Diagnoses and prescription lines may be edited
-- (deleted and re-added) while the doctor writes the consultation. Catalogs are read-only.
-- =============================================================================================
grant select, insert, update         on appointments           to opdesk_app;
grant select, insert, update         on consultations          to opdesk_app;
grant select, insert, update, delete on consultation_diagnoses to opdesk_app;
grant select, insert, update         on prescriptions          to opdesk_app;
grant select, insert, update, delete on prescription_items     to opdesk_app;
grant select                         on icd_codes, medicines   to opdesk_app;
