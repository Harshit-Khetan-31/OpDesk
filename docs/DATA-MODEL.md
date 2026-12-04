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
Rendered file: `docs/assets/er-diagram.svg` (generated from the block below; re-render after any change, see §9).
All 28 tables are drawn with their keys. Every table marked `T` in §4 also has `clinic_id → clinics`; to keep the diagram readable, only the top-level tenant links from `CLINICS` are drawn.

```mermaid
erDiagram
  %% ---------- tenancy ----------
  CLINICS ||--o{ CLINIC_COUNTERS : "numbers"
  CLINICS ||--o{ USERS : "employs"
  CLINICS ||--o{ DEPARTMENTS : "has"
  CLINICS ||--o{ PATIENTS : "registers"
  CLINICS ||--o{ LAB_TESTS : "prices"
  CLINICS ||--o{ WARDS : "has"
  CLINICS ||--o{ AUDIT_LOG : "records"
  %% ---------- staff ----------
  USERS ||--o| DOCTORS : "is a (specialization)"
  USERS |o--o| PATIENTS : "portal login"
  DEPARTMENTS ||--o{ DOCTORS : "contains"
  DOCTORS ||--o{ DOCTOR_SCHEDULES : "works"
  DOCTORS ||--o{ DOCTOR_LEAVES : "takes"
  %% ---------- OPD flow ----------
  PATIENTS ||--o{ PATIENT_ALLERGIES : "has"
  PATIENTS ||--o{ APPOINTMENTS : "books"
  DOCTORS ||--o{ APPOINTMENTS : "attends"
  USERS |o--o{ APPOINTMENTS : "booked by"
  APPOINTMENTS ||--o| CONSULTATIONS : "results in"
  CONSULTATIONS ||--o{ CONSULTATION_DIAGNOSES : "records"
  ICD_CODES ||--o{ CONSULTATION_DIAGNOSES : "classifies"
  CONSULTATIONS ||--o| PRESCRIPTIONS : "produces"
  PRESCRIPTIONS ||--|{ PRESCRIPTION_ITEMS : "contains (weak)"
  MEDICINES ||--o{ PRESCRIPTION_ITEMS : "prescribed as"
  %% ---------- lab ----------
  CONSULTATIONS ||--o{ LAB_ORDERS : "orders"
  LAB_ORDERS ||--|{ LAB_ORDER_ITEMS : "contains"
  LAB_TESTS ||--o{ LAB_ORDER_ITEMS : "performed as"
  %% ---------- in-patient ----------
  WARDS ||--o{ BEDS : "contains"
  BEDS ||--o{ ADMISSIONS : "occupied by"
  PATIENTS ||--o{ ADMISSIONS : "admitted"
  DOCTORS ||--o{ ADMISSIONS : "admits"
  %% ---------- billing ----------
  PATIENTS ||--o{ INVOICES : "billed"
  APPOINTMENTS |o--o| INVOICES : "billed by"
  ADMISSIONS |o--o| INVOICES : "billed by"
  INVOICES ||--|{ INVOICE_ITEMS : "lines (weak)"
  INVOICES ||--o{ PAYMENTS : "paid by"
  USERS ||--o{ PAYMENTS : "received by"
  %% ---------- system ----------
  PATIENTS ||--o{ NOTIFICATIONS : "receives"
  APPOINTMENTS |o--o{ NOTIFICATIONS : "reminds"
  USERS ||--o{ AI_QUERY_LOG : "asks"

  CLINICS { bigint id PK
    text slug UK
    text name
    text timezone }
  CLINIC_COUNTERS { bigint clinic_id PK,FK
    text counter_name PK
    bigint last_value }
  USERS { bigint id PK
    bigint clinic_id FK
    text email "UK with clinic_id"
    text role
    boolean is_active }
  DEPARTMENTS { bigint id PK
    bigint clinic_id FK
    text name "UK with clinic_id" }
  DOCTORS { bigint user_id PK,FK
    bigint clinic_id FK
    bigint department_id FK
    text medical_reg_no "UK with clinic_id"
    numeric consultation_fee
    smallint slot_minutes }
  DOCTOR_SCHEDULES { bigint id PK
    bigint clinic_id FK
    bigint doctor_id FK
    smallint weekday
    time start_time "no overlap per doctor+weekday"
    time end_time }
  DOCTOR_LEAVES { bigint id PK
    bigint clinic_id FK
    bigint doctor_id FK
    date leave_date "UK with doctor_id" }
  PATIENTS { bigint id PK
    bigint clinic_id FK
    bigint user_id FK,UK
    text mrn "UK with clinic_id"
    text full_name
    date date_of_birth
    text phone }
  PATIENT_ALLERGIES { bigint patient_id PK,FK
    text allergen PK
    bigint clinic_id FK
    text severity }
  APPOINTMENTS { bigint id PK
    bigint clinic_id FK
    bigint patient_id FK
    bigint doctor_id FK
    bigint booked_by FK
    timestamptz slot_start "no overlap per doctor"
    timestamptz slot_end
    date visit_date
    integer token_no "UK doctor+day"
    text status }
  CONSULTATIONS { bigint id PK
    bigint clinic_id FK
    bigint appointment_id FK,UK
    text chief_complaint }
  CONSULTATION_DIAGNOSES { bigint consultation_id PK,FK
    text icd_code PK,FK
    bigint clinic_id FK
    boolean is_primary "one per consultation" }
  ICD_CODES { text code PK
    text title
    text chapter }
  PRESCRIPTIONS { bigint id PK
    bigint clinic_id FK
    bigint consultation_id FK,UK
    text advice }
  PRESCRIPTION_ITEMS { bigint prescription_id PK,FK
    smallint line_no PK
    bigint clinic_id FK
    bigint medicine_id FK
    text frequency }
  MEDICINES { bigint id PK
    text generic_name
    text brand_name
    text strength }
  LAB_TESTS { bigint id PK
    bigint clinic_id FK
    text code "UK with clinic_id"
    numeric price }
  LAB_ORDERS { bigint id PK
    bigint clinic_id FK
    bigint consultation_id FK
    text status }
  LAB_ORDER_ITEMS { bigint lab_order_id PK,FK
    bigint lab_test_id PK,FK
    bigint clinic_id FK
    numeric price_at_order }
  WARDS { bigint id PK
    bigint clinic_id FK
    text name
    numeric daily_rate }
  BEDS { bigint id PK
    bigint clinic_id FK
    bigint ward_id FK
    text bed_code "UK with ward_id" }
  ADMISSIONS { bigint id PK
    bigint clinic_id FK
    bigint patient_id FK
    bigint bed_id FK
    bigint admitting_doctor_id FK
    timestamptz admitted_at
    timestamptz discharged_at }
  INVOICES { bigint id PK
    bigint clinic_id FK
    text invoice_no "UK with clinic_id"
    bigint patient_id FK
    bigint appointment_id FK,UK
    bigint admission_id FK,UK
    text status
    numeric total }
  INVOICE_ITEMS { bigint invoice_id PK,FK
    smallint line_no PK
    bigint clinic_id FK
    numeric quantity
    numeric unit_price
    numeric amount "generated" }
  PAYMENTS { bigint id PK
    bigint clinic_id FK
    bigint invoice_id FK
    bigint received_by FK
    numeric amount
    text method }
  NOTIFICATIONS { bigint id PK
    bigint clinic_id FK
    bigint patient_id FK
    bigint appointment_id FK
    text channel
    text status }
  AUDIT_LOG { bigint id PK
    bigint clinic_id FK
    text table_name
    char action
    jsonb old_row
    jsonb new_row }
  AI_QUERY_LOG { bigint id PK
    bigint clinic_id FK
    bigint user_id FK
    text question
    text status }
```

### 2a. Relationships: cardinality and participation
"Total" means every row on that side must take part (enforced by `not null` FK or by a rule noted in the last column); "partial" means it may not.

| Relationship | Cardinality | Participation (left side / right side) | Enforced by |
|---|---|---|---|
| clinics – users, departments, patients, wards, lab_tests | 1 : N | partial / total | `clinic_id not null` FK |
| users – doctors (specialization) | 1 : 0..1 | partial / total | `doctors.user_id` is PK and FK |
| users – patients (portal login) | 0..1 : 0..1 | partial / partial | `patients.user_id` null + unique |
| departments – doctors | 1 : N | partial / total | `department_id not null` |
| doctors – doctor_schedules, doctor_leaves | 1 : N | partial / total | FK not null |
| patients – patient_allergies | 1 : N | partial / total | composite PK (patient_id, allergen) |
| patients – appointments | 1 : N | partial / total | FK not null |
| doctors – appointments | 1 : N | partial / total | FK not null; exclusion constraint for overlaps |
| users – appointments (booked by) | 0..1 : N | partial / partial | `booked_by` null for online bookings |
| appointments – consultations | 1 : 0..1 | partial / total | `consultations.appointment_id` unique not null |
| consultations – icd_codes (via consultation_diagnoses) | M : N | partial / partial | junction table, composite PK |
| consultations – prescriptions | 1 : 0..1 | partial / total | `prescriptions.consultation_id` unique not null |
| prescriptions – prescription_items (weak) | 1 : 1..N | total / total | composite PK (prescription_id, line_no); "at least one item" is checked by the API transaction that writes them |
| prescription_items – medicines | N : 1 | total / partial | FK not null |
| consultations – lab_orders | 1 : N | partial / total | FK not null |
| lab_orders – lab_tests (via lab_order_items) | M : N | total / partial | junction table, composite PK |
| wards – beds | 1 : N | partial / total | FK not null |
| beds – admissions | 1 : N over time, **1 : 0..1 at a time** | partial / total | partial unique index on bed where not discharged |
| patients, doctors – admissions | 1 : N | partial / total | FK not null |
| patients – invoices | 1 : N | partial / total | FK not null |
| appointments – invoices, admissions – invoices | 0..1 : 0..1 | partial / partial | unique nullable FKs + `num_nonnulls(...) <= 1` |
| invoices – invoice_items (weak) | 1 : 1..N | total / total | composite PK (invoice_id, line_no) |
| invoices – payments | 1 : N | partial / total | FK not null; overpayment trigger |
| users – payments (received by) | 1 : N | partial / total | FK not null |
| patients – notifications, appointments – notifications | 1 : N, 0..1 : N | partial / total, partial / partial | FK not null / null |
| users – ai_query_log | 1 : N | partial / total | FK not null |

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
**Tenant context (001):** `app_clinic_id()` / `app_user_id()` read `app.clinic_id` / `app.user_id` with `nullif(…, '')`, because after a `SET LOCAL` ends the setting reads as `''`, which would make `::bigint` fail instead of matching no rows. Every policy is `using (clinic_id = app_clinic_id()) with check (clinic_id = app_clinic_id())` (on `clinics`: `id = app_clinic_id()`). Schema `public`: `usage` for `opdesk_app` and `opdesk_ai` only. `opdesk_app` has no INSERT/DELETE on `clinics` (signup goes through `signup_clinic()`) and no DELETE on `users`, `departments`, `doctors`, `patients`.

Notation: **PK**, FK → target, `T` = tenant table (has `clinic_id`, RLS policy, `clinic_id` index). Every table has `created_at timestamptz not null default now()`; mutable ones have `updated_at`.

**Same-clinic foreign keys (rule for every `T` table, decided in T1.1):** a plain FK such as `patient_id → patients(id)` is checked by Postgres *without* RLS, so a bug could link clinic A's appointment to clinic B's patient. To make that impossible, every tenant parent gets `unique (clinic_id, id)` (for `doctors`: `unique (clinic_id, user_id)`), and every tenant child references it **with both columns**: `foreign key (clinic_id, patient_id) references patients (clinic_id, id)`. The tables below list FKs by their single column for readability; the migrations use the composite form. FKs to global catalogs (`icd_codes`, `medicines`) and to `clinics` itself stay single-column.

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

**clinic_counters** `T`: PK (clinic_id, counter_name) where counter_name in ('mrn','invoice'); last_value bigint not null default 0. Incremented by `next_mrn()` / `next_invoice_no()` with a single upsert (`insert … on conflict do update … returning`), which row-locks the counter, so numbers are gap-free per clinic. The `patients_assign_mrn_trg` BEFORE INSERT trigger calls `next_mrn()` when an insert gives no `mrn` (001).

**users** `T`
| column | type | rules |
|---|---|---|
| id | bigint identity | PK |
| clinic_id | bigint | FK → clinics, not null |
| email | text | not null; check `email = lower(email)` (stored lower-cased, so no `citext` extension is needed); unique (`clinic_id`, `email`) |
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

**doctor_schedules** `T`: id PK, clinic_id, doctor_id → doctors, weekday smallint (0=Sun…6, check 0–6), start_time time, end_time time (check end > start).
- **No overlapping sessions** for one doctor on one weekday (a doctor may work 10:00–13:00 and 17:00–20:00, but not 10:00–13:00 and 12:00–14:00). A unique key on `start_time` cannot catch overlaps, so migration 001 creates a user-defined range type `create type timerange as range (subtype = time)` and the constraint `doctor_schedules_no_overlap_excl exclude using gist (doctor_id with =, weekday with =, timerange(start_time, end_time, '[)') with &&)`.

**doctor_leaves** `T`: id PK, clinic_id, doctor_id, leave_date date, reason; unique (doctor_id, leave_date).

### Patients
**patients** `T`
| column | type | rules |
|---|---|---|
| id | bigint identity | PK |
| clinic_id | bigint | FK |
| user_id | bigint | null, unique, FK → users (portal login) |
| mrn | text | not null; unique (clinic_id, mrn); format `OPD-000123`; assigned by `next_mrn(clinic_id)`, which locks the clinic's `clinic_counters` row, so numbers are per clinic and gap-free (a Postgres sequence would be global and can leave gaps after a rollback) |
| full_name | text | not null; GIN trigram index `patients_full_name_trgm_idx` (007), used through `search_patients()` (008; and `search_patients_by_name()`, 007), because RLS blocks it for plain queries, see §6 |
| gender | gender | not null |
| date_of_birth | date | not null, check ≤ current_date |
| phone | text | not null, check; index `patients_clinic_phone_idx` (clinic_id, phone) for the exact lookup at the desk (008) |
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
| token_no | integer | not null, > 0; **unique (doctor_id, visit_date, token_no)** (`appointments_token_uniq`) |
| visit_date | date | not null; the slot's date in the **clinic's** timezone (`clinics.timezone`), set by `book_appointment`. Stored instead of computed in an index because the timezone lives in another table and index expressions must be immutable |
| status | appointment_status | not null default `booked` |
| source | booking_source | not null |
| reason | text | null |
| booked_by | bigint | FK → users, null for online |
| checked_in_at, called_at, completed_at, cancelled_at | timestamptz | null; check order (checked_in_at ≤ called_at ≤ completed_at) |
| **appointments_no_overlap_excl** | | `exclude using gist (doctor_id with =, tstzrange(slot_start, slot_end,'[)') with &&) where (status not in ('cancelled','no_show'))` |

Indexes: (clinic_id, doctor_id, slot_start); (clinic_id, visit_date, status); partial (doctor_id, visit_date) where status in ('booked','checked_in'); (clinic_id, patient_id). Extra checks in 002: `appointments_slot_len_chk` (≤ 2 hours), `appointments_times_chk` covers checked_in ≤ called ≤ completed.

**consultations** `T` (1:1 with appointments)
id PK, clinic_id, appointment_id unique FK (not null), chief_complaint text not null, notes text, bp_systolic smallint (60–260), bp_diastolic smallint (30–160), pulse smallint (20–250), temperature_c numeric(4,1) (30–45), weight_kg numeric(5,1), spo2 smallint (50–100), follow_up_date date null.

> Design note: `doctor_id`/`patient_id` are **not** stored on consultations, prescriptions or lab orders. They are reached through `appointments`. This is a deliberate 3NF choice, explained in NORMALIZATION.md.

**icd_codes** (global): code text PK (e.g. `J06.9`), title text not null, chapter text. Seeded with ~150 common OPD codes.

**consultation_diagnoses** `T`: PK (consultation_id, icd_code); clinic_id; is_primary boolean; partial unique index (consultation_id) where is_primary.

**medicines** (global): id PK, generic_name, brand_name, form medicine_form, strength text ("500 mg"); unique (brand_name, strength, form). Seeded with ~200 common Indian brands/generics.

**prescriptions** `T`: id PK, clinic_id, consultation_id unique FK, advice text.

**prescription_items** `T` (**weak entity**): PK (prescription_id, line_no); clinic_id; medicine_id FK; dose text ("1 tab"); frequency text check `^[0-9½]-[0-9½]-[0-9½]$` ("1-0-1"); duration_days smallint (1–365); timing text check in ('before_food','after_food','any'); instructions text.

### Lab
**lab_tests** `T`: id PK, clinic_id, name, code (check `^[A-Z0-9-]{2,20}$`), price numeric(12,2), sample_type text, turnaround_hours smallint, reference_range text, unit text, is_active boolean; unique (clinic_id, code).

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
- check `num_nonnulls(appointment_id, admission_id) <= 1`; check `status = 'draft' or issued_at is not null`
- `invoice_no` is filled by the `invoices_assign_no_trg` BEFORE INSERT trigger from `next_invoice_no()` (003)
- indexes: (clinic_id, status); (clinic_id, patient_id); partial `invoices_open_issued_idx` (clinic_id, issued_at) where status in ('issued','partially_paid') for the outstanding list (007)

**invoice_items** `T` (**weak**): PK (invoice_id, line_no); clinic_id; item_type; description; quantity numeric(10,2) > 0; unit_price numeric(12,2) ≥ 0; amount numeric(12,2) **generated always as (quantity * unit_price) stored**.

**payments** `T`: id PK, clinic_id, invoice_id FK, amount numeric(12,2) > 0, method payment_method, reference text, paid_at timestamptz default now(), received_by → users. Trigger rejects overpayment. Indexes: (invoice_id); (clinic_id, paid_at) for date-range revenue (007, replaces the plain clinic_id index).

### System
**notifications** `T`: id PK, clinic_id, patient_id, appointment_id null, channel, template text, payload jsonb, status notify_status, scheduled_for timestamptz, sent_at, provider_ref, error.

**audit_log** `T`: id bigint identity PK, clinic_id, table_name, row_pk text, action char(1) check in ('I','U','D'), changed_by bigint null, changed_at timestamptz default now(), old_row jsonb, new_row jsonb. Insert-only: the app role has no UPDATE/DELETE grant.

**notifications** extra: check `status <> 'sent' or sent_at is not null`; partial index on `scheduled_for` where status = 'queued'. **audit_log** extra: check that old_row/new_row match the action (I: new only, U: both, D: old only). **payments**: the app may insert but not update or delete.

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
| `v_monthly_clinic_stats` | the MV filtered to `app_clinic_id()` (the only way the app reads it) | definer view, security_barrier |
| `ai_appointments`, `ai_doctors`, `ai_patients`, `ai_diagnoses`, `ai_revenue`, `ai_payments`, `ai_beds` | privacy-safe projections for the AI (ids, dates, categories, amounts; no patient names/phones/addresses/notes) | **definer-rights** views with `security_barrier` and an explicit `where clinic_id = app_clinic_id()`; only `opdesk_ai` may select them. Not `security_invoker`: that would require giving `opdesk_ai` SELECT on the base tables (including `patients`) |

All `v_*` views are `security_invoker = true`, so base-table RLS filters them. 006 also adds SELECT-only `<table>_owner_read` policies `to opdesk_owner` on every tenant table (the owner must read all clinics to refresh the MV and to run pg_dump; FORCE RLS still governs its writes), and grants `opdesk_ai` CONNECT on the current database.

## 6. Functions, procedures and triggers
| Name | Kind | Purpose |
|---|---|---|
| `next_mrn(clinic_id)` / `next_invoice_no(clinic_id)` | function | gap-free numbers from `clinic_counters` (row locked `for update`) |
| `book_appointment(p_patient, p_doctor, p_slot_start, p_source, p_reason)` | function returns appointments | errors `no_tenant:`, `not_found:`, `slot_in_past:`, `doctor_on_leave:`, `outside_schedule:`, `slot_misaligned:`; locks the doctor row, token = max+1 per doctor+day; exclusion constraint guards races (23P01) |
| `set_appointment_status(p_id, p_status)` | function | booked→checked_in/cancelled/no_show, checked_in→in_consultation/cancelled/no_show, in_consultation→completed; else `invalid_transition:`; stamps checked_in_at/called_at/completed_at/cancelled_at |
| `discharge_patient(p_admission, p_discharged_at default now())` | function returns invoices | one transaction: discharge (frees the bed via the partial unique index) + issued invoice of bed-days (rounded up, min 1) × ward rate; `already_discharged:` |
| `generate_opd_invoice(p_appointment)` | function returns invoices | consultation fee + non-cancelled lab items at price_at_order → issued invoice; `invoice_exists:`, `invalid_transition:` if the visit has not started |
| `set_updated_at` | trigger fn | updated_at maintenance |
| `audit_row_change` | trigger fn | audit_log |
| `invoices_total` | trigger fn (BEFORE on invoices) | total = subtotal − discount + tax |
| `invoice_recalc` | trigger fn (AFTER on invoice_items) | re-sums subtotal |
| `invoice_items_lock` | trigger fn | lines change only while the invoice is `draft` (`invoice_locked:`) |
| `payment_apply` | trigger fn | locks the invoice `for update`; only `issued`/`partially_paid` take payments (`invoice_not_payable:`); sets `partially_paid`/`paid`; raises `overpayment:` (SQLSTATE P0001) |
| `queue_notify` | trigger fn | `pg_notify` for the live queue |
| `signup_clinic(...)` | function, `security definer` | creates the clinic, its counters and the owner user in one transaction. Needed because the RLS policy on `clinics` (`id = app.clinic_id`) cannot allow an insert before the clinic id exists |
| `auth_find_user(p_slug, p_email)` | function, `security definer` | returns only `user_id, clinic_id, role, password_hash, is_active` for login. Needed because before login there is no `app.clinic_id`, so RLS hides every user. Both functions set `search_path` explicitly. Because FORCE RLS also binds the owner, 005 adds SELECT-only policies `clinics_owner_lookup` and `users_owner_lookup` that apply `to opdesk_owner` only |
| `search_patients_by_name(p_query, p_limit default 20)` | function, `security definer`, stable (007) | substring search on `full_name` (ILIKE, escaped wildcards, ≥ 2 chars, limit 1–50) ordered by trigram similarity; filters `clinic_id = app_clinic_id()` itself. Needed because under RLS the non-leakproof ILIKE operator cannot use the trigram index (evidence in `docs/RESULTS.md` Q1). Execute granted to `opdesk_app` only |
| `search_patients(p_query, p_limit default 25, p_after_score, p_after_id)` | function, `security definer`, stable, PL/pgSQL (008) | the API's search box (`GET /patients`). Staged: exact MRN → exact phone (spaces, dashes, `+91` ignored) → name substring (ILIKE, escaped) → only if no substring hit, trigram `%` with `pg_trgm.similarity_threshold = 0.3` pinned on the function (typos: "ananya kulkrni" → "Ananya Kulkarni"). Returns only `(id, match, score)` in `(score desc, id desc)` order with a keyset cursor `(score, id) < (p_after_score, p_after_id)`; the caller joins `patients` under RLS for the columns. Same explicit `clinic_id = app_clinic_id()` filter as 007. Execute granted to `opdesk_app` only. 008 calls `similarity()` once before `create function` so the pg_trgm library is loaded and its setting may be pinned by a non-superuser |

## 7. Seed data (T1.10)
`npm run db:seed` (`app/scripts/seed.ts` + `db/seeds/history.sql`, ~90 s): 3 clinics (Sanjeevani Clinic Pune, Narmada Nursing Home Indore, Periyar Family Clinic Kochi) · 25 doctors in 8 departments · **6,000 patients** (Faker `en_IN`, fixed seed; raised from the 2,000 first planned so visits per patient stay realistic at ~43,000 visits a year) · 12 months of appointments up to now plus the coming week booked through `book_appointment()` · Monday, post-holiday, seasonal and 10:00–12:30 / 17:00–19:30 peaks · ~11 % no-shows (higher for online bookings and before 11:00) · consultations with department-specific ICD-10 codes, prescriptions with 1–4 items, lab orders on ~30 % of visits with a mid-year price rise · 2 wards per clinic, ~60 admissions, 3 current in-patients per clinic · invoices and payments (UPI-heavy, ~8 % part-paid, ~3 % unpaid). The history is generated set-based with user triggers off on the bulk tables (so `audit_log` holds only live changes). Demo logins and details: `backend/db/seeds/README.md`.

## 8. Design decisions (why the model looks like this)
Short answers for the viva. Each one names the alternative we rejected.

1. **`bigint` identity primary keys, not UUIDs.** 8 bytes instead of 16, so indexes are smaller and inserts stay in order (UUIDv4 inserts land at random places in the B-tree). They are easy to read aloud in a viva and in `EXPLAIN` output. Ids are sent to the browser as **strings** because JavaScript numbers lose precision above 2^53. Guessing an id gains nothing: other clinics' rows are hidden by RLS and the API answers 404.
2. **Multi-tenancy with Row-Level Security**, not `where clinic_id = …` in every query or a schema per clinic. The database enforces isolation even if an API query forgets the filter. `force row level security` makes the policies apply to the table owner too, and the app connects as `opdesk_app`, which has no `BYPASSRLS`.
3. **Same-clinic composite foreign keys** (`(clinic_id, patient_id) → patients(clinic_id, id)`). RLS does not apply to FK checks, so a single-column FK could link rows of two clinics. The composite FK makes a cross-clinic link a constraint violation (see the rule at the top of §4).
4. **An exclusion constraint for double-booking**, not "check if free, then insert". Two receptionists booking the same slot at the same moment would both pass the check. `exclude using gist (doctor_id with =, tstzrange(slot_start, slot_end, '[)') with &&)` lets exactly one insert win and the other gets SQLSTATE `23P01`, which the API turns into 409 `slot_taken`. The `where status not in ('cancelled','no_show')` part frees the slot again when an appointment is cancelled. The same idea, with a user-defined `timerange` type, stops overlapping doctor schedule sessions.
5. **Half-open ranges `[start, end)`**, so a 10:00–10:15 slot and a 10:15–10:30 slot touch but do not overlap.
6. **Prices are copied into `lab_order_items.price_at_order` and `invoice_items.unit_price`.** This looks like redundancy but is a different fact: the price *on the day of the order*. If the clinic raises a test price next month, old bills must not change. Not copying would make historical invoices wrong.
7. **`doctor_id` and `patient_id` are not stored on consultations, prescriptions or lab orders.** They follow from the appointment (`consultation → appointment → doctor, patient`). Storing them again would create a transitive dependency (a 3NF violation) and a chance for the copies to disagree. Analytics reach them through one join.
8. **Controlled, enforced redundancy only where it pays:** `invoice_items.amount` is a **generated column** (`quantity * unit_price`, cannot drift) and `invoices.subtotal/total` are kept by the `invoice_recalc` **trigger** (lists and dashboards read totals without summing lines). `appointments.visit_date` is stored because indexes need an immutable expression (§4).
9. **Gap-free per-clinic numbers (MRN, invoice no.) from a locked counter row**, not a sequence. Sequences are shared by all clinics and skip numbers after a rollback; invoice numbers must be continuous for accounting. `select … for update` on `clinic_counters` serializes the increment.
10. **Weak entities** `prescription_items` and `invoice_items` are identified by their parent plus `line_no`; they have no meaning on their own and are deleted with the parent.
11. **Specialization** `users → doctors` as a 1:1 table sharing the primary key: only doctors have a registration number, fee and slot length, so those columns are not left `null` for every receptionist.
12. **Multivalued attribute normalized out:** a patient's allergies live in `patient_allergies`, not a comma list (1NF).
13. **Enums** for small, fixed state sets (`appointment_status`, `invoice_status`, …): one byte-cheap column, invalid values rejected by the type. Lookup tables are used where clinics add their own values (`departments`, `lab_tests`).
14. **No hard deletes of clinical or billing records.** Staff and beds are deactivated (`is_active`); appointments are cancelled, invoices voided. Every change to clinical and billing tables is written to the insert-only `audit_log`.
15. **Two `security definer` functions only** (`signup_clinic`, `auth_find_user`), because sign-up and login happen before a tenant context exists. Both fix their `search_path` and return the minimum columns.
16. **Emails stored lower-cased with a check** instead of the `citext` extension: same case-insensitive uniqueness, one extension fewer.

## 9. Re-rendering the ER diagram
From the repo root (uses the installed Google Chrome, so no browser download):
```powershell
$env:PUPPETEER_SKIP_DOWNLOAD = "true"
npx -y @mermaid-js/mermaid-cli -i docs/assets/er-diagram.mmd -o docs/assets/er-diagram.svg -p docs/assets/puppeteer.json -b transparent
```
`docs/assets/er-diagram.mmd` holds the same diagram as §2; change both together.
