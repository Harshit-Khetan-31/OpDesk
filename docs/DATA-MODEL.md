# OPDesk data model

> **Status:** design (Phase 1 turns this into migrations). Once migrations exist, **they win**. If you change a migration, update this file in the same commit.
> Database: PostgreSQL 17. Extensions: `btree_gist`, `pg_trgm`, `pgcrypto`.

## 1. Entities at a glance (28 tables)
| Group | Tables |
|---|---|
| Platform / tenancy | `clinics`, `clinic_counters`, `users` |
| Staff and scheduling | `departments`, `doctors`, `doctor_schedules`, `doctor_leaves` |
| Patients | `patients`, `patient_allergies` |
| OPD flow | `appointments`, `consultations`, `consultation_diagnoses`, `prescriptions`, `prescription_items` |
| Catalogs (global, no tenant) | `icd_codes`, `medicines` |
| Lab | `lab_tests`, `lab_orders`, `lab_order_items` |
| In-patient | `wards`, `beds`, `admissions` |
| Billing | `invoices`, `invoice_items`, `payments` |
| System | `notifications`, `audit_log`, `ai_query_log`, `schema_migrations` |

(`schema_migrations` is bookkeeping and isn't counted in the 28.)

## 2. ER diagram
```mermaid
erDiagram
  CLINICS ||--o{ USERS : employs
  CLINICS ||--o{ DEPARTMENTS : has
  CLINICS ||--o{ PATIENTS : registers
  CLINICS ||--o{ WARDS : has
  USERS ||--o| DOCTORS : "is a (specialization)"
  USERS |o--o| PATIENTS : "portal login"
  DEPARTMENTS ||--o{ DOCTORS : contains
  DOCTORS ||--o{ DOCTOR_SCHEDULES : works
  DOCTORS ||--o{ DOCTOR_LEAVES : takes
  PATIENTS ||--o{ PATIENT_ALLERGIES : has
  PATIENTS ||--o{ APPOINTMENTS : books
  DOCTORS ||--o{ APPOINTMENTS : attends
  APPOINTMENTS ||--o| CONSULTATIONS : "results in"
  CONSULTATIONS ||--o{ CONSULTATION_DIAGNOSES : records
  ICD_CODES ||--o{ CONSULTATION_DIAGNOSES : classifies
  CONSULTATIONS ||--o| PRESCRIPTIONS : produces
  PRESCRIPTIONS ||--|{ PRESCRIPTION_ITEMS : "contains (weak)"
  MEDICINES ||--o{ PRESCRIPTION_ITEMS : "prescribed as"
  CONSULTATIONS ||--o{ LAB_ORDERS : orders
  LAB_ORDERS ||--|{ LAB_ORDER_ITEMS : contains
  LAB_TESTS ||--o{ LAB_ORDER_ITEMS : "performed as"
  WARDS ||--o{ BEDS : contains
  BEDS ||--o{ ADMISSIONS : "occupied by"
  PATIENTS ||--o{ ADMISSIONS : admitted
  DOCTORS ||--o{ ADMISSIONS : admits
  PATIENTS ||--o{ INVOICES : billed
  APPOINTMENTS |o--o| INVOICES : "billed by"
  ADMISSIONS |o--o| INVOICES : "billed by"
  INVOICES ||--|{ INVOICE_ITEMS : "lines (weak)"
  INVOICES ||--o{ PAYMENTS : "paid by"
  APPOINTMENTS ||--o{ NOTIFICATIONS : reminds
```

**Relationship types shown:** 1:1 (`users`–`doctors`, `appointments`–`consultations`), 1:N (most), M:N via junction tables (`consultations`–`icd_codes` via `consultation_diagnoses`, `prescriptions`–`medicines` via `prescription_items`, `lab_orders`–`lab_tests` via `lab_order_items`), weak entities (`prescription_items`, `invoice_items`, identified by parent + `line_no`), specialization (`users` → `doctors`; role column for receptionist/admin/owner/patient), a multivalued attribute normalized out (`patient_allergies`).

## 3. Enums
| Type | Values |
|---|---|
| `user_role` | `owner`, `admin`, `receptionist`, `doctor`, `patient` |
| `gender` | `female`, `male`, `other`, `undisclosed` |
| `blood_group` | `A+`, `A-`, `B+`, `B-`, `AB+`, `AB-`, `O+`, `O-` |
| `appointment_status` | `booked`, `checked_in`, `in_consultation`, `completed`, `cancelled`, `no_show` |
| `booking_source` | `walk_in`, `phone`, `online` |
| `allergy_severity` | `mild`, `moderate`, `severe` |
| `medicine_form` | `tablet`, `capsule`, `syrup`, `injection`, `ointment`, `drops`, `inhaler`, `other` |
| `lab_order_status` | `ordered`, `sample_collected`, `resulted`, `cancelled` |
| `ward_type` | `general`, `semi_private`, `private`, `icu` |
| `invoice_status` | `draft`, `issued`, `partially_paid`, `paid`, `void` |
| `invoice_item_type` | `consultation`, `lab`, `bed`, `procedure`, `medicine`, `other` |
| `payment_method` | `cash`, `upi`, `card`, `insurance` |
| `notify_channel` | `whatsapp`, `sms`, `email` |
| `notify_status` | `queued`, `sent`, `failed`, `cancelled` |

## 4. Tables
Notation: **PK**, FK → target, `T` = tenant table (has `clinic_id`, RLS policy, `clinic_id` index). Every table has `created_at timestamptz not null default now()`; mutable ones have `updated_at`.

### Platform
**clinics** (not RLS-scoped by `clinic_id`; its policy is `id = app.clinic_id`)
| column | type | rules |
|---|---|---|
| id | bigint identity | PK |
| name | text | not null |
| slug | text | not null, unique, `^[a-z0-9-]{3,40}$` |
| city, state | text | not null |
| phone | text | Indian mobile check |
| gstin | text | null, 15-char pattern check |
| timezone | text | not null default `Asia/Kolkata` |
| plan | text | not null default `trial`, check in (`trial`,`basic`,`pro`) |

**clinic_counters** `T`: PK (clinic_id, counter_name) where counter_name in ('mrn','invoice'); last_value bigint not null default 0. Locked `for update` by `next_mrn()` / `next_invoice_no()` so numbers are gap-free per clinic.

**users** `T`
| column | type | rules |
|---|---|---|
| id | bigint identity | PK |
| clinic_id | bigint | FK → clinics, not null |
| email | citext or text lower-cased | not null; unique (`clinic_id`, `email`) |
| password_hash | text | not null (bcrypt) |
| full_name | text | not null |
| phone | text | null, check |
| role | user_role | not null |
| is_active | boolean | not null default true |
| last_login_at | timestamptz | null |

### Staff and scheduling
**departments** `T`: id PK, clinic_id, name (unique per clinic), description.

**doctors** `T` (**1:1 specialization of users**)
| column | type | rules |
|---|---|---|
| user_id | bigint | **PK**, FK → users on delete cascade |
| clinic_id | bigint | FK → clinics |
| department_id | bigint | FK → departments |
| medical_reg_no | text | not null; unique (clinic_id, medical_reg_no) |
| qualification | text | not null (e.g. "MBBS, MD (Medicine)") |
| consultation_fee | numeric(12,2) | not null, ≥ 0 |
| slot_minutes | smallint | not null default 15, check in (10,15,20,30) |
| room_label | text | null ("Room 2") |
| experience_years | smallint | check 0–60 |

**doctor_schedules** `T`: id PK, clinic_id, doctor_id → doctors, weekday smallint (0=Sun…6, check 0–6), start_time time, end_time time (check end > start); unique (doctor_id, weekday, start_time).

**doctor_leaves** `T`: id PK, clinic_id, doctor_id, leave_date date, reason; unique (doctor_id, leave_date).

### Patients
**patients** `T`
| column | type | rules |
|---|---|---|
| id | bigint identity | PK |
| clinic_id | bigint | FK |
| user_id | bigint | null, unique, FK → users (portal login) |
| mrn | text | not null; unique (clinic_id, mrn); format `OPD-000123`, generated by a sequence-backed default function per clinic |
| full_name | text | not null; GIN trigram index |
| gender | gender | not null |
| date_of_birth | date | not null, check ≤ current_date |
| phone | text | not null, check |
| email | text | null |
| address_line, city, pincode | text | pincode check `^[1-9][0-9]{5}$` |
| blood_group | blood_group | null |
| emergency_contact_name, emergency_contact_phone | text | null |

**patient_allergies** `T` (multivalued attribute → own table, 1NF)
PK (patient_id, allergen); clinic_id; severity allergy_severity; notes.

### OPD flow
**appointments** `T`
| column | type | rules |
|---|---|---|
| id | bigint identity | PK |
| clinic_id | bigint | FK |
| patient_id | bigint | FK → patients |
| doctor_id | bigint | FK → doctors(user_id) |
| slot_start, slot_end | timestamptz | not null, check slot_end > slot_start |
| token_no | integer | not null; unique (doctor_id, (slot_start at time zone 'Asia/Kolkata')::date, token_no) via unique index on an immutable expression or a stored `visit_date date` column (**use `visit_date`**, filled by `book_appointment`) |
| visit_date | date | not null |
| status | appointment_status | not null default `booked` |
| source | booking_source | not null |
| reason | text | null |
| booked_by | bigint | FK → users, null for online |
| checked_in_at, called_at, completed_at, cancelled_at | timestamptz | null; check order (checked_in_at ≤ called_at ≤ completed_at) |
| **appointments_no_overlap_excl** | | `exclude using gist (doctor_id with =, tstzrange(slot_start, slot_end,'[)') with &&) where (status not in ('cancelled','no_show'))` |

Indexes: (clinic_id, doctor_id, slot_start); (clinic_id, visit_date, status); partial (doctor_id, visit_date) where status in ('booked','checked_in').

**consultations** `T` (1:1 with appointments)
id PK, clinic_id, appointment_id unique FK, doctor_id, patient_id (denormalized for fast history? **No.** Derive via the appointment. Keep 3NF), chief_complaint text not null, notes text, bp_systolic smallint (60–260), bp_diastolic smallint (30–160), pulse smallint (20–250), temperature_c numeric(4,1) (30–45), weight_kg numeric(5,1), spo2 smallint (50–100), follow_up_date date null.

> Design note: `doctor_id`/`patient_id` are **not** stored on consultations, prescriptions or lab orders. They are reached through `appointments`. This is a deliberate 3NF choice, explained in NORMALIZATION.md.

**icd_codes** (global): code text PK (e.g. `J06.9`), title text not null, chapter text. Seeded with ~150 common OPD codes.

**consultation_diagnoses** `T`: PK (consultation_id, icd_code); clinic_id; is_primary boolean; partial unique index (consultation_id) where is_primary.

**medicines** (global): id PK, generic_name, brand_name, form medicine_form, strength text ("500 mg"); unique (brand_name, strength, form). Seeded with ~200 common Indian brands/generics.

**prescriptions** `T`: id PK, clinic_id, consultation_id unique FK, advice text.

**prescription_items** `T` (**weak entity**): PK (prescription_id, line_no); clinic_id; medicine_id FK; dose text ("1 tab"); frequency text check `^[0-9½]-[0-9½]-[0-9½]$` ("1-0-1"); duration_days smallint (1–365); timing text check in ('before_food','after_food','any'); instructions text.

### Lab
**lab_tests** `T`: id PK, clinic_id, name, code, price numeric(12,2), sample_type text, turnaround_hours smallint, reference_range text, unit text; unique (clinic_id, code).

**lab_orders** `T`: id PK, clinic_id, consultation_id FK, status lab_order_status default `ordered`, ordered_at, collected_at, resulted_at.

**lab_order_items** `T` (M:N between orders and tests): PK (lab_order_id, lab_test_id); clinic_id; result_value text; is_abnormal boolean; price_at_order numeric(12,2) not null (**historical price**: a deliberate copy, because the catalog price can change later; explained in NORMALIZATION.md).

### In-patient
**wards** `T`: id PK, clinic_id, name, ward_type, daily_rate numeric(12,2); unique (clinic_id, name).

**beds** `T`: id PK, clinic_id, ward_id FK, bed_code text; unique (ward_id, bed_code); is_active boolean.

**admissions** `T`: id PK, clinic_id, patient_id, bed_id, admitting_doctor_id → doctors, admitted_at timestamptz not null, discharged_at null (check > admitted_at), reason text.
- partial unique index `admissions_bed_active_uniq` on (bed_id) where discharged_at is null (one patient per bed)
- partial unique index `admissions_patient_active_uniq` on (patient_id) where discharged_at is null

### Billing
**invoices** `T`: id PK, clinic_id, invoice_no text (unique per clinic, `INV-2026-000123`), patient_id, appointment_id null unique, admission_id null unique, status invoice_status default `draft`, subtotal, discount, tax, total numeric(12,2) (maintained by trigger; check total = subtotal − discount + tax, discount ≤ subtotal), issued_at, notes.
- check `num_nonnulls(appointment_id, admission_id) <= 1`

**invoice_items** `T` (**weak**): PK (invoice_id, line_no); clinic_id; item_type; description; quantity numeric(10,2) > 0; unit_price numeric(12,2) ≥ 0; amount numeric(12,2) **generated always as (quantity * unit_price) stored**.

**payments** `T`: id PK, clinic_id, invoice_id FK, amount numeric(12,2) > 0, method payment_method, reference text, paid_at timestamptz default now(), received_by → users. Trigger rejects overpayment.

### System
**notifications** `T`: id PK, clinic_id, patient_id, appointment_id null, channel, template text, payload jsonb, status notify_status, scheduled_for timestamptz, sent_at, provider_ref, error.

**audit_log** `T`: id bigint identity PK, clinic_id, table_name, row_pk text, action char(1) check in ('I','U','D'), changed_by bigint null, changed_at timestamptz default now(), old_row jsonb, new_row jsonb. Insert-only: the app role has no UPDATE/DELETE grant.

**ai_query_log** `T`: id PK, clinic_id, user_id, question text, generated_sql text, status text check in ('ok','rejected','error'), reject_reason text, row_count int, duration_ms int.

## 5. Views (migration "views")
| View | Shows | Concepts |
|---|---|---|
| `v_daily_revenue` | per day: invoiced, collected, outstanding | aggregation, LEFT JOIN, COALESCE |
| `v_doctor_load` | per doctor per day: booked, completed, no-show, avg consult minutes | GROUP BY, FILTER, interval math |
| `v_no_show_by_slot` | weekday × hour no-show rate | EXTRACT, CASE, ratio |
| `v_top_diagnoses` | ICD code counts per month with rank | window `rank()` |
| `v_bed_occupancy` | per ward: beds, occupied, % | LEFT JOIN + partial filter |
| `v_outstanding_invoices` | invoice, total, paid, due, days overdue | correlated subquery / lateral |
| `v_patient_visit_summary` | per patient: visits, last visit, lifetime billed | aggregation |
| `mv_monthly_clinic_stats` (materialized) | month KPIs | materialized view + unique index + concurrent refresh |
| `ai_*` views | privacy-safe projections for the AI | security_invoker views, least privilege |

## 6. Functions, procedures and triggers
| Name | Kind | Purpose |
|---|---|---|
| `next_mrn(clinic_id)` / `next_invoice_no(clinic_id)` | function | gap-free numbers from `clinic_counters` (row locked `for update`) |
| `book_appointment(p_patient, p_doctor, p_slot_start, p_source, p_reason)` | function returns appointments | schedule/leave checks, token number, insert (exclusion constraint guards races) |
| `set_appointment_status(p_id, p_status)` | function | enforces legal transitions (state machine), sets timestamps |
| `discharge_patient(p_admission)` | function | one transaction: discharge + free bed + invoice creation |
| `generate_opd_invoice(p_appointment)` | function | consultation fee + lab items → invoice |
| `set_updated_at` | trigger fn | updated_at maintenance |
| `audit_row_change` | trigger fn | audit_log |
| `invoice_recalc` | trigger fn | totals |
| `payment_apply` | trigger fn | invoice status, blocks overpayment |
| `queue_notify` | trigger fn | `pg_notify` for the live queue |

## 7. Seed data (T1.10)
3 clinics (Pune, Indore, Kochi) · about 25 doctors across 8 departments · 2,000 patients (Faker `en_IN`) · 12 months of appointments with realistic patterns (Monday and post-holiday peaks, 10:00–12:30 and 17:00–19:30 peaks, about 11% no-shows, higher no-shows for online bookings and early-morning slots) · consultations with ICD codes by department · prescriptions with 1–5 items · lab orders on about 30% of visits · 2 wards per clinic, ~40 admissions · invoices and payments (UPI-heavy, 8% partially paid). Demo logins are listed in `backend/db/seeds/README.md`.
