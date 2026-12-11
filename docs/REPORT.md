# OPDesk: a multi-tenant clinic management database

**DBMS course project report**

| | |
|---|---|
| Project | OPDesk, an OPD (out-patient department) management and analytics system for small clinics and nursing homes in India |
| Database | PostgreSQL 17.12 (extensions `btree_gist` 1.7, `pg_trgm` 1.6, `pgcrypto` 1.3) |
| Application | Express 5.3 + TypeScript API with raw SQL (no ORM); Next.js 16.4 frontend |
| Report date | 11 December 2026, for the review on 12–13 December 2026 |
| Source of every number | `plan/PROGRESS.md`, `docs/RESULTS.md`, `docs/NORMALIZATION.md` and the test files named next to each number |

---

## Abstract

Many small clinics in India still run their OPD from a paper register: one line per visit, with the patient's name, the doctor, the diagnosis, the medicines and the amount paid. OPDesk replaces that register with a relational database. The project designs the schema from an ER model, normalizes the register step by step to BCNF (and proves the decomposition is lossless in SQL), and implements it in PostgreSQL as 8 numbered migrations: 28 tables, 15 views, 1 materialized view, triggers, stored functions, and Row-Level Security on all 26 clinic-owned tables.

The database enforces the hard rules itself. An exclusion constraint stops double booking: in a test, 20 parallel booking requests for one slot gave exactly 1 success and 19 rejections. Triggers keep invoice totals and payment status correct and write an insert-only audit log. Security policies keep each clinic's rows invisible to every other clinic, even if an application query forgets a filter. Four index experiments, measured with `EXPLAIN (ANALYZE, BUFFERS)`, cut the pages read by 2× to 10× (for example 496 → 250 buffers and about 185 ms → 1.4 ms for the outstanding-invoices list).

A working web application sits on top: booking, a live token queue, consultations with prescriptions and lab orders, billing with PDF invoices, an analytics dashboard, and a read-only "Ask OPDesk" question box. The backend has 618 automated tests in 22 files, all passing on 11 December 2026.

---

## Contents
1. Problem statement
2. Objectives and scope
3. Requirements and user roles
4. ER model
5. Relational schema
6. Normalization
7. Implementation: DDL and constraints
8. SQL queries, annotated
9. Views and the materialized view
10. Triggers, functions and transactions
11. Indexing and query optimization
12. Security
13. Architecture and screens
14. Testing
15. Conclusion, limitations and future work
16. References

(Sections follow the 17-part outline planned for this file; the title page and abstract above are part 1.)

---

## 1. Problem statement

A typical small clinic keeps one paper register per day. Each line is one visit. Typed into a single table it looks like this (from `docs/NORMALIZATION.md` §0):

`register(visit_no, visit_date, token, patient_name, patient_phone, patient_age, patient_address, doctor_name, doctor_dept, dept_floor, doctor_fee, diagnosis_code, diagnosis, medicines, lab_tests, lab_prices, amount_paid, payment_mode)`

This design causes real problems:

- **Repeated facts.** A doctor's fee is written on every line for that doctor. When the fee changes, old and new lines disagree.
- **Lists in one cell.** "Dolo 650 1-0-1 x5d, Cetzine 10 0-0-1 x5d" cannot be counted or searched reliably.
- **No rules.** Nothing stops two patients from getting the same token, or one slot from being booked twice by two receptionists.
- **No answers.** Questions such as "which hour has the most no-shows?" or "how much money is still unpaid?" need hours of manual counting.
- **No privacy boundary.** If several clinics share one system, nothing in a paper or spreadsheet design keeps one clinic's patients away from another.

OPDesk turns the register into a normalized relational database in which the database itself enforces these rules.

## 2. Objectives and scope

### 2.1 Objectives
1. Model the OPD workflow as an ER diagram with correct keys, cardinality and participation.
2. Normalize the paper register to BCNF and show each step with SQL on real rows.
3. Implement the schema in PostgreSQL with declarative constraints (primary, foreign, unique, check, exclusion).
4. Put business rules that must hold under concurrency (token numbers, no double booking, no overpayment) inside the database.
5. Write the application's queries as plain, parameterized SQL files that demonstrate joins, subqueries, set operations, aggregation and window functions.
6. Use views and a materialized view for reporting.
7. Measure the effect of indexes with `EXPLAIN ANALYZE`.
8. Isolate clinics from each other with database roles and Row-Level Security.

### 2.2 In scope (built)
Clinics and staff sign-up and login; departments, doctors, weekly schedules and leave days; patients with allergies; appointment booking with tokens; a live queue per doctor and a TV queue board; consultations with vitals, ICD-10 diagnoses, prescriptions and lab orders; lab results; ward, bed, admission and discharge (API only, see §15); invoices, payments and PDF invoices; an analytics dashboard with CSV export; a read-only natural-language query box ("Ask OPDesk"); a `/dbms` page with live database demos.

### 2.3 Out of scope (not built)
Patient portal pages, appointment reminders over WhatsApp/SMS, settings screens for departments and schedules, the ward-map screen, deployment to the internet, password reset and email verification, pharmacy stock, insurance claims, GST filing. These are listed honestly in §15.

## 3. Requirements and user roles

### 3.1 Functional requirements
| # | Requirement | Where it is implemented |
|---|---|---|
| F1 | A clinic signs up and gets its own isolated data | `signup_clinic()` in `backend/db/migrations/005_functions.sql`; RLS policies in 001–003 |
| F2 | Staff log in; each role sees only its menus and routes | `backend/app/middleware/auth.ts` (`requireAuth`, `requireRole`) |
| F3 | Register a patient with a per-clinic MRN (`OPD-000123`), no gaps | `next_mrn()` + trigger `patients_assign_mrn_trg` (001) |
| F4 | Search patients by MRN, phone, part of a name, or a misspelled name | `search_patients()` (`008_patient_search.sql`) |
| F5 | Book a slot inside the doctor's schedule; never twice; token per doctor per day | `book_appointment()` (005) + `appointments_no_overlap_excl` (002) |
| F6 | Move a visit through booked → checked in → in consultation → completed | `set_appointment_status()` (005) |
| F7 | Live queue on several screens at once | `queue_notify` trigger (004) + `backend/app/realtime/queue.sse.ts` |
| F8 | Record vitals, diagnoses, prescriptions and lab orders | `backend/db/queries/consultations/*.sql` |
| F9 | Bill a visit automatically; take part payments; refuse overpayment | `generate_opd_invoice()` (005), `payment_apply` trigger (004) |
| F10 | Admit to a bed; discharge and bill bed-days in one step | `admissions_bed_active_uniq` (003), `discharge_patient()` (005) |
| F11 | Dashboard: revenue, visits, no-shows, doctor load, top diagnoses | `backend/db/queries/analytics/*.sql`, views in 006 |
| F12 | Ask a question in English and get a table or chart | `backend/app/ai/` (guard + read-only role) |

### 3.2 Non-functional requirements
- **Integrity:** rules are constraints, triggers or functions in the database, not only checks in the API.
- **Isolation between clinics:** enforced by Row-Level Security, tested as the real application role.
- **Concurrency:** correct results when many users act at the same moment (tested with 8–20 parallel requests).
- **Performance:** common screens answer in a few milliseconds on about 43,000 appointments (measured, §11).
- **Privacy:** no patient names or phone numbers in logs (pino redaction in `backend/app/lib/logger.ts`); the AI only sees views without names, phones or addresses.
- **Money accuracy:** money is `numeric(12,2)` in SQL and a string in JSON; totals are computed by SQL, never with JavaScript floats.
- **Time:** all instants are `timestamptz`; each clinic has its own `clinics.timezone` (default `Asia/Kolkata`).

### 3.3 Roles
The enum `user_role` (`001_core.sql`) has five values. A *role* here is an application role stored in a column; the database roles are described in §12.

| Role | What they do |
|---|---|
| `owner` | everything, including staff, analytics, Ask OPDesk and the `/dbms` demos |
| `admin` | everything except changing the owner or other admins |
| `receptionist` | patients, booking, queue, billing, admissions |
| `doctor` | own queue and consultations; may admit but not discharge (discharge creates a bill) |
| `patient` | can book for themselves through the API; the portal screens are not built |

## 4. ER model

An **ER (entity–relationship) model** describes the things the system stores (entities), their properties (attributes) and how they relate (relationships). **Cardinality** says how many rows on one side relate to one row on the other (1:1, 1:N, M:N). **Participation** says whether every row must take part (total) or may not (partial).

![OPDesk ER diagram, 28 entities](assets/er-diagram.svg)

*Figure 1. ER diagram in crow's-foot notation, rendered from the Mermaid source in `docs/DATA-MODEL.md` §2 (`docs/assets/er-diagram.mmd`). Every tenant table also links to `clinics`; only the top-level links are drawn to keep the figure readable.*

### 4.1 Entities (28 tables)
| Group | Tables |
|---|---|
| Platform / tenancy | `clinics`, `clinic_counters`, `users` |
| Staff and scheduling | `departments`, `doctors`, `doctor_schedules`, `doctor_leaves` |
| Patients | `patients`, `patient_allergies` |
| OPD flow | `appointments`, `consultations`, `consultation_diagnoses`, `prescriptions`, `prescription_items` |
| Catalogs (shared by all clinics) | `icd_codes`, `medicines` |
| Lab | `lab_tests`, `lab_orders`, `lab_order_items` |
| In-patient | `wards`, `beds`, `admissions` |
| Billing | `invoices`, `invoice_items`, `payments` |
| System | `notifications`, `audit_log`, `ai_query_log` |

(`schema_migrations`, which records applied migrations, is bookkeeping and is not counted.)

### 4.2 ER concepts shown
| Concept | Definition | In OPDesk |
|---|---|---|
| **Strong entity** | has its own key | `patients` (key `id`; also unique `(clinic_id, mrn)`) |
| **Weak entity** | identified only together with its owner | `prescription_items` (key `prescription_id, line_no`), `invoice_items` (key `invoice_id, line_no`) |
| **Specialization (ISA)** | a sub-type with extra attributes | `users` → `doctors`; `doctors.user_id` is both the primary key and a foreign key to `users` |
| **M:N relationship** | many on both sides, stored in a junction table | `consultation_diagnoses` (consultations ↔ ICD codes), `prescription_items` (prescriptions ↔ medicines), `lab_order_items` (lab orders ↔ lab tests) |
| **Multivalued attribute** | an attribute with several values per entity | a patient's allergies → `patient_allergies(patient_id, allergen)` |
| **1:1 relationship** | at most one on each side | appointment → consultation (`consultations.appointment_id` unique not null) |
| **Relationship with a time rule** | 1:N over time, 1:0..1 at any moment | bed → admissions; partial unique index `admissions_bed_active_uniq` |

### 4.3 Cardinality and participation (main relationships)
The full table of 26 relationships is in `docs/DATA-MODEL.md` §2a. The main ones:

| Relationship | Cardinality | Participation (left / right) | Enforced by |
|---|---|---|---|
| clinics – users, patients, departments, wards | 1 : N | partial / total | `clinic_id not null` foreign key |
| users – doctors | 1 : 0..1 | partial / total | `doctors.user_id` is PK and FK |
| departments – doctors | 1 : N | partial / total | `department_id not null` |
| patients – appointments | 1 : N | partial / total | foreign key not null |
| doctors – appointments | 1 : N | partial / total | foreign key + exclusion constraint for overlaps |
| appointments – consultations | 1 : 0..1 | partial / total | unique not null `appointment_id` |
| consultations – icd_codes | M : N | partial / partial | junction `consultation_diagnoses` |
| prescriptions – prescription_items | 1 : 1..N | total / total | composite primary key; "at least one line" checked by the API transaction |
| beds – admissions | 1 : 0..1 at a time | partial / total | partial unique index where `discharged_at is null` |
| appointments / admissions – invoices | 0..1 : 0..1 | partial / partial | unique nullable FKs + `invoices_source_chk` |
| invoices – payments | 1 : N | partial / total | foreign key; `payment_apply` trigger |

### 4.4 Key design decisions
These are recorded with the rejected alternatives in `docs/DATA-MODEL.md` §8. The most important for grading:
1. **Surrogate `bigint` identity keys**, not UUIDs (smaller, ordered B-tree inserts, readable in `EXPLAIN`).
2. **Same-clinic composite foreign keys.** Postgres checks a foreign key without applying Row-Level Security, so a single-column FK could link clinic A's appointment to clinic B's patient. Every child therefore references `(clinic_id, id)` of its parent, for example `appointments_patient_fk foreign key (clinic_id, patient_id) references patients (clinic_id, id)` in `002_opd.sql`.
3. **No copies of `doctor_id` / `patient_id`** on consultations, prescriptions or lab orders. They follow from the appointment; storing them again would be a transitive dependency (§6).
4. **Deliberate historical copies** of prices (`lab_order_items.price_at_order`, `invoice_items.unit_price`), because the price on the day of the order is a different fact from today's catalog price (§6.6).

## 5. Relational schema

The **relational schema** is the set of tables, their columns and their keys. The migrations in `backend/db/migrations/` are the real schema; `docs/DATA-MODEL.md` §4 lists every column. Notation: **PK** primary key, **FK** foreign key, **UK** unique key, **T** = tenant table (has `clinic_id`, an RLS policy and FORCE RLS).

| Table | T | PK | Main FKs | Other keys and constraints | Migration |
|---|---|---|---|---|---|
| `clinics` | (policy on `id`) | `id` | – | UK `slug` (pattern check), GSTIN pattern, `timezone` default `Asia/Kolkata` | 001 |
| `clinic_counters` | T | `(clinic_id, counter_name)` | clinics | counter_name in (`mrn`, `invoice`) | 001 |
| `users` | T | `id` | clinics | UK `(clinic_id, email)`, check `email = lower(email)`, `role user_role` | 001 |
| `departments` | T | `id` | clinics | UK `(clinic_id, name)` | 001 |
| `doctors` | T | `user_id` | users, departments (composite) | UK `(clinic_id, medical_reg_no)`, `slot_minutes in (10,15,20,30)`, fee ≥ 0 | 001 |
| `doctor_schedules` | T | `id` | doctors | weekday 0–6, end > start, exclusion `doctor_schedules_no_overlap_excl` | 001 |
| `doctor_leaves` | T | `id` | doctors | UK `(doctor_id, leave_date)` | 001 |
| `patients` | T | `id` | clinics, users (portal, nullable) | UK `(clinic_id, mrn)`, phone/pincode checks, `patients_phone_chk` | 001 |
| `patient_allergies` | T | `(patient_id, allergen)` | patients | severity enum | 001 |
| `appointments` | T | `id` | patients, doctors, users (`booked_by`) | UK `appointments_token_uniq (doctor_id, visit_date, token_no)`, exclusion `appointments_no_overlap_excl`, `appointments_times_chk`, `appointments_slot_len_chk` | 002 |
| `consultations` | T | `id` | appointments (UK, not null) | vitals range checks | 002 |
| `icd_codes` | global | `code` | – | 179 rows seeded | 002 |
| `consultation_diagnoses` | T | `(consultation_id, icd_code)` | consultations, icd_codes | partial UK `consultation_diagnoses_one_primary_uniq` | 002 |
| `medicines` | global | `id` | – | UK `(brand_name, strength, form)`; 232 rows seeded | 002 |
| `prescriptions` | T | `id` | consultations (UK) | – | 002 |
| `prescription_items` | T (weak) | `(prescription_id, line_no)` | prescriptions, medicines | frequency pattern `1-0-1`, duration 1–365 | 002 |
| `lab_tests` | T | `id` | clinics | UK `(clinic_id, code)`, code pattern | 003 |
| `lab_orders` | T | `id` | consultations | status enum, time-order check | 003 |
| `lab_order_items` | T | `(lab_order_id, lab_test_id)` | lab_orders, lab_tests | `price_at_order not null` | 003 |
| `wards` | T | `id` | clinics | UK `(clinic_id, name)` | 003 |
| `beds` | T | `id` | wards | UK `(ward_id, bed_code)` | 003 |
| `admissions` | T | `id` | patients, beds, doctors | partial UKs `admissions_bed_active_uniq`, `admissions_patient_active_uniq` | 003 |
| `invoices` | T | `id` | patients, appointments (UK), admissions (UK) | UK `(clinic_id, invoice_no)`, `invoices_total_chk`, `invoices_source_chk`, `invoices_issued_chk` | 003 |
| `invoice_items` | T (weak) | `(invoice_id, line_no)` | invoices | generated column `amount`, quantity > 0 | 003 |
| `payments` | T | `id` | invoices, users (`received_by`) | amount > 0; app may insert only | 003 |
| `notifications` | T | `id` | patients, appointments | `status <> 'sent' or sent_at is not null` | 003 |
| `audit_log` | T | `id` | clinics | action in (`I`,`U`,`D`), old/new row match action; app may only insert | 003 |
| `ai_query_log` | T | `id` | users | status in (`ok`,`rejected`,`error`) | 003 |

Data types worth noting: 14 enum types (for example `appointment_status`, `invoice_status`); a user-defined range type `timerange` (`create type timerange as range (subtype = time)`, `001_core.sql`); `numeric(12,2)` for money; `timestamptz` for every instant; `jsonb` for audit snapshots.

## 6. Normalization

**Normalization** removes repeated facts by splitting a table so that every column depends on "the key, the whole key, and nothing but the key". A **functional dependency (FD)** `X → Y` means two rows with the same `X` always have the same `Y`. The full write-up is `docs/NORMALIZATION.md`; every step runs as SQL in `backend/db/demos/01_normalization.sql` on a 10-row sample register inside a throw-away `demo` schema.

### 6.1 Functional dependencies, tested in SQL
The script counts, for each FD, how many values of `X` appear with more than one value of `Y` (0 = the FD holds in the data). Query 8.8 below is this check. Recorded output:

```
                       fd                       | violations
------------------------------------------------+------------
 visit_no -> every other column                 |          0
 patient_phone -> patient_name, patient_address |          0
 doctor_name -> doctor_dept, doctor_fee         |          0
 doctor_dept -> dept_floor                      |          0
 diagnosis_code -> diagnosis                    |          0
 (doctor_name, visit_date, token) -> visit_no   |          0
```

One expected FD is **false**: `lab_code → price_charged`. CBC was charged 300 in two visits and 350 later. The price charged depends on the visit **and** the test.

Candidate keys of the register: `visit_no` and `(doctor_name, visit_date, token)`.

### 6.2 Anomalies (recorded output)
```
                         anomaly                          | rows_touched
----------------------------------------------------------+--------------
 update: Dr. Mehta's fee is written in                    |            4
 update: the General Medicine floor is written in         |            6
 delete: Orthopaedics + its floor + Dr. Rao exist only in |            2
```
- **Update anomaly:** raising Dr. Mehta's fee means changing 4 rows.
- **Insert anomaly:** a new doctor cannot be recorded before their first visit (the key `visit_no` cannot be null).
- **Delete anomaly:** deleting visits 104 and 109 loses the Orthopaedics department and Dr. Rao's fee.

### 6.3 1NF, 2NF, 3NF
| Step | Rule | What was done | Result |
|---|---|---|---|
| **1NF** | every value atomic, no repeating groups | `medicines` flattened to one row per (visit, line); lab tests moved to their own table `visit_labs` at once, because medicines and lab tests are two independent lists (a multivalued dependency; putting both in one table would pair every medicine with every test, the 4NF problem) | `register_1nf` 14 rows, `visit_labs` 9 rows |
| **2NF** | no non-key column depends on part of a key | in `register_1nf` (key `visit_no, line_no`) all visit columns depend on `visit_no` alone → split into `visits_2nf` and `visit_medicines` | 10 and 14 rows |
| **3NF** | no non-key column depends on another non-key column | four transitive chains removed: `patient_phone → name, address`; `doctor_name → dept, fee`; `doctor_dept → floor`; `diagnosis_code → diagnosis` | `patients` 6, `doctors` 4, `departments` 3, `icd_codes` 5, `visits` 10 rows |

### 6.4 BCNF
**BCNF** requires every determinant of a non-trivial FD to be a superkey. Every final demo table passes (table in `docs/NORMALIZATION.md` §6). Two candidate keys in one table are allowed: OPDesk's `appointments` has `id` and `(doctor_id, visit_date, token_no)`, and both determine the whole row.

A design that would be 3NF but not BCNF, and was avoided: `patient_doctor(patient, department, doctor)` with `doctor → department`. OPDesk keeps `department_id` only on `doctors`.

### 6.5 Lossless join, proved with EXCEPT ALL
A decomposition is **lossless** if joining the parts gives back exactly the original rows. A wrong split (`(visit_no, doctor_name)` and `(doctor_name, patient_phone)`) produced spurious rows:
```
 real_visits | rows_after_join | spurious_rows
-------------+-----------------+---------------
          10 |              16 |             6
```
The real decomposition was joined back in the view `demo.register_rebuilt` and compared as multisets in both directions (query 8.9):
```
 original_rows | rebuilt_rows | only_in_original | only_in_rebuilt
---------------+--------------+------------------+-----------------
            10 |             10 |                0 |               0
```

### 6.6 Controlled redundancy in OPDesk
| Copy | Why it is not a normalization error |
|---|---|
| `lab_order_items.price_at_order`, `invoice_items.unit_price` | the price on the day of the order is its own fact (`lab_code → price` does not hold over time); old bills must not change when the catalog changes |
| `invoice_items.amount` | a generated column, `generated always as (round(quantity * unit_price, 2)) stored` (`003_lab_ipd_billing.sql`), so it cannot drift |
| `invoices.subtotal`, `total` | kept only by triggers (`invoice_recalc`, `invoices_total`) and checked by `invoices_total_chk` |
| `appointments.visit_date` | needed in the unique index `(doctor_id, visit_date, token_no)`; an index expression cannot read the timezone from `clinics`; written only by `book_appointment()` |

## 7. Implementation: DDL and constraints

**DDL** (data definition language) is the SQL that creates tables and constraints. OPDesk has 8 migrations, applied in order by `npm run db:migrate` (`backend/app/scripts/migrate-lib.ts`): each file runs in one transaction, its checksum is stored, and an edited old migration is refused (proof in `plan/PROGRESS.md`, T1.3).

| File | Contents |
|---|---|
| `001_core.sql` | 14 enums, `timerange`, tenant functions `app_clinic_id()` / `app_user_id()`, 9 tables, RLS, grants, `next_mrn()` + MRN trigger |
| `002_opd.sql` | appointments, consultations, catalogs, diagnoses, prescriptions |
| `003_lab_ipd_billing.sql` | lab, wards/beds/admissions, invoices, payments, notifications, audit and AI logs |
| `004_triggers.sql` | audit, invoice totals, line lock, payment rules, queue notification |
| `005_functions.sql` | `book_appointment`, `set_appointment_status`, `generate_opd_invoice`, `discharge_patient`, `signup_clinic`, `auth_find_user` |
| `006_views.sql` | 7 `v_*` views, the materialized view and its wrapper, 7 `ai_*` views |
| `007_indexes.sql` | GIN trigram index, composite and partial indexes, `search_patients_by_name()` |
| `008_patient_search.sql` | phone index, staged `search_patients()` |

### 7.1 The exclusion constraint against double booking
An **exclusion constraint** generalizes a unique constraint: no two rows may satisfy a given operator together. Copied from `backend/db/migrations/002_opd.sql`:

```sql
  -- Token numbers restart every day for every doctor and are never reused that day.
  constraint appointments_token_uniq unique (doctor_id, visit_date, token_no),
  -- No double booking: two live appointments of one doctor may not overlap in time.
  -- Half-open '[)' so 10:00–10:15 and 10:15–10:30 touch without overlapping.
  -- Cancelled and no-show appointments free the slot again (the WHERE clause).
  constraint appointments_no_overlap_excl
    exclude using gist (doctor_id with =, tstzrange(slot_start, slot_end, '[)') with &&)
    where (status not in ('cancelled', 'no_show'))
```

Two rows conflict when they have the same doctor (`=`) **and** their time ranges overlap (`&&`). The `btree_gist` extension lets `=` on a `bigint` live in the same GiST index as the range. Tests in `backend/tests/db/opd.test.ts`: an overlap fails with SQLSTATE `23P01`; touching slots, another doctor, and a slot held by a cancelled or no-show visit are allowed.

The same idea stops overlapping weekly sessions, using the user-defined range type (`001_core.sql`):

```sql
  constraint doctor_schedules_no_overlap_excl
    exclude using gist (doctor_id with =, weekday with =, timerange(start_time, end_time, '[)') with &&)
```

### 7.2 Other constraints
- **Partial unique indexes** (a unique index that covers only rows matching a `WHERE`):
  `create unique index admissions_bed_active_uniq on admissions (bed_id) where discharged_at is null;` (one patient per bed at a time) and `consultation_diagnoses_one_primary_uniq ... where is_primary` (one primary diagnosis per consultation).
- **Multi-column checks**: `invoices_total_chk check (total = subtotal - discount + tax)`, `invoices_source_chk check (num_nonnulls(appointment_id, admission_id) <= 1)`, `invoices_issued_chk check (status = 'draft' or issued_at is not null)` (`003_lab_ipd_billing.sql`).
- **Time order**: `appointments_times_chk` (checked in ≤ called ≤ completed).
- **Generated column**: `invoice_items.amount`. Writing it directly fails with `428C9` (test in `backend/tests/db/lab-ipd-billing.test.ts`; 3 × 1200.50 → `3601.50`).
- **Same-clinic composite FKs**: a doctor in another clinic's department fails with `23503 doctors_department_fk` (`backend/tests/db/core.test.ts`).

## 8. SQL queries, annotated

All application SQL lives in `backend/db/queries/<area>/<name>.sql`, one statement per file, with a header comment naming the DBMS concept. The API loads each file and runs it with `$1, $2 …` parameters only (`backend/app/db/sql.ts`). Every query below is copied **verbatim** from the file named. Every query runs as the role `opdesk_app` under Row-Level Security, so none of them needs a `where clinic_id = …` filter.

Outputs are given only where a run was recorded; the source is named each time.

### 8.1 LEFT OUTER JOIN with GROUP BY: departments with their doctor count
`backend/db/queries/departments/list.sql`
```sql
-- departments/list: departments with how many doctors each has.
-- DBMS concepts: LEFT JOIN + GROUP BY (departments with no doctors still appear, with 0).
select d.id::text, d.name, d.description, count(doc.user_id)::int as doctor_count
  from departments d
  left join doctors doc on doc.department_id = d.id
 group by d.id
 order by d.name;
```
**Shows:** an outer join keeps departments with no matching doctor. `count(doc.user_id)` counts only non-null values, so an empty department shows 0, while `count(*)` would show 1. Grouping by `d.id` alone is allowed because `id` is the primary key, so the other columns are functionally dependent on it.
**Output:** no output was recorded for this query; it is exercised by `backend/tests/api/setup.test.ts`.

### 8.2 A chain of LEFT JOINs: the ward map
`backend/db/queries/beds/ward_map.sql`
```sql
-- beds/ward_map: every active bed of the clinic with its ward and, if occupied, the open admission.
-- Params: none (RLS limits rows to app.clinic_id).
-- DBMS concepts: LEFT JOIN on a filtered relation (open admissions only, so free beds keep a row with NULLs),
-- partial unique index admissions_bed_active_uniq guarantees at most one match per bed, inner joins for
-- the occupant's patient and doctor names, date arithmetic in SQL for the days a discharge would bill.
select w.id::text            as ward_id,
       w.name                as ward_name,
       w.ward_type::text     as ward_type,
       w.daily_rate::text    as daily_rate,
       b.id::text            as bed_id,
       b.bed_code,
       a.id::text            as admission_id,
       a.admitted_at,
       a.reason,
       p.id::text            as patient_id,
       p.full_name           as patient_name,
       p.mrn,
       u.id::text            as doctor_id,
       u.full_name           as doctor_name,
       case when a.id is null then null
            else greatest(1, ceil(extract(epoch from (now() - a.admitted_at)) / 86400.0)::int) end as days_so_far
  from wards w
  left join beds b       on b.ward_id = w.id and b.is_active
  left join admissions a on a.bed_id = b.id and a.discharged_at is null
  left join patients p   on p.id = a.patient_id
  left join users u      on u.id = a.admitting_doctor_id
 order by w.name, b.bed_code;
```
**Shows:** five-table outer join. The condition `a.discharged_at is null` is in the `ON` clause, not in `WHERE`; in `WHERE` it would throw away the free beds. The partial unique index guarantees at most one open admission per bed, so the join never duplicates a bed.
**Output (recorded 2026-12-11, T2.8, seeded dev DB, clinic 1):** General Ward 8 beds, 3 occupied, 5 free; Private Rooms 4 free.

### 8.3 Inner joins with a correlated LATERAL subquery: outstanding invoices
`backend/db/migrations/006_views.sql`, view `v_outstanding_invoices`
```sql
create view v_outstanding_invoices with (security_invoker = true) as
select i.clinic_id, i.id as invoice_id, i.invoice_no, i.status, i.patient_id, p.full_name as patient_name, p.mrn,
       i.total,
       paid.amount                                   as paid,
       (i.total - paid.amount)::numeric(12,2)        as due,
       i.issued_at,
       (current_date - (i.issued_at at time zone c.timezone)::date) as days_outstanding
  from invoices i
  join patients p on p.id = i.patient_id
  join clinics c  on c.id = i.clinic_id
  cross join lateral (
    select coalesce(sum(pm.amount), 0)::numeric(12,2) as amount from payments pm where pm.invoice_id = i.id
  ) paid
 where i.status in ('issued', 'partially_paid')
   and i.total > paid.amount;
```
**Shows:** a **correlated subquery** refers to a column of the outer query (`i.id`) and runs once per outer row. `LATERAL` lets a subquery in `FROM` do this. The `paid` value is then reused in the select list and in `WHERE`.
**Output:** in `backend/tests/db/views.test.ts` the hand-built fixture gives exactly two outstanding invoices, 400 and 500 due. On the seeded data (`docs/RESULTS.md` Q4, 2026-12-03) 1,617 of clinic 1's 13,956 invoices were open.

### 8.4 LATERAL aggregates with FILTER and a nested scalar subquery: patient profile
`backend/db/queries/patients/get.sql`
```sql
-- patients/get: one patient's profile with allergies and visit/billing summary.
-- Params: $1 patient id.
-- DBMS concepts: LATERAL correlated subqueries with aggregate FILTER for the summary, a nested correlated
-- scalar subquery (amount paid per invoice), json_agg for the allergy list (multivalued attribute stored
-- in its own table, 1NF), money cast to text (never a JS float).
-- The summary follows the same rules as the view v_patient_visit_summary (006): completed visits, invoices
-- that are not draft/void. It is not read from the view because the view's payments derived table is
-- grouped before the join, so the planner cannot push `patient_id = $1` into it: EXPLAIN showed every
-- payment of the clinic aggregated (15,357 rows, 26 ms) for one profile; the LATERAL form reads only this
-- patient's rows through appointments_patient_idx, invoices_patient_idx and payments_invoice_idx.
select p.id::text,
       p.mrn,
       p.full_name,
       p.gender,
       p.date_of_birth,
       p.phone,
       p.email,
       p.address_line,
       p.city,
       p.pincode,
       p.blood_group,
       p.emergency_contact_name,
       p.emergency_contact_phone,
       p.created_at,
       coalesce((
         select json_agg(json_build_object('allergen', a.allergen, 'severity', a.severity, 'notes', a.notes)
                         order by a.allergen)
           from patient_allergies a
          where a.patient_id = p.id
       ), '[]'::json)                                  as allergies,
       v.visits::int                                   as visits,
       v.last_visit,
       b.billed::numeric(12,2)::text                   as total_billed,
       (b.billed - b.paid)::numeric(12,2)::text        as outstanding
  from patients p
  cross join lateral (
    select count(*) filter (where a.status = 'completed')           as visits,
           max(a.visit_date) filter (where a.status = 'completed')  as last_visit
      from appointments a
     where a.patient_id = p.id
  ) v
  cross join lateral (
    select coalesce(sum(i.total), 0) as billed,
           coalesce(sum((select coalesce(sum(pm.amount), 0) from payments pm where pm.invoice_id = i.id)), 0) as paid
      from invoices i
     where i.patient_id = p.id
       and i.status not in ('draft', 'void')
  ) b
 where p.id = $1;
```
**Shows:** three kinds of subquery in one statement: a scalar subquery in the select list (allergies as JSON), two `LATERAL` derived tables, and a scalar subquery nested inside an aggregate. `FILTER (WHERE …)` restricts one aggregate without a second pass.
**Output (recorded 2026-12-04, `docs/RESULTS.md` Q5, patient 817):** 34 visits, 38,100.00 billed, 1,247.00 outstanding, in **1.2 ms**. Reading the same figures from the view `v_patient_visit_summary` took 26.1 ms, because the view aggregates all 15,357 payments of the clinic before the filter can apply. This is a real case where a view was the slower choice.

### 8.5 NOT EXISTS as "for all": finishing a lab order
`backend/db/queries/lab/advance_order.sql`
```sql
-- lab/advance_order: move the order forward after a result: sample_collected while tests are pending,
-- resulted (with resulted_at) once every test has a result. Params: $1 order id.
-- DBMS concepts: NOT EXISTS as "all rows satisfy", CASE in an UPDATE; lab_orders_times_chk keeps the times ordered.
update lab_orders lo
   set status       = case when not exists (select 1 from lab_order_items i where i.lab_order_id = lo.id and i.result_value is null)
                           then 'resulted'::lab_order_status else 'sample_collected'::lab_order_status end,
       collected_at = coalesce(lo.collected_at, now()),
       resulted_at  = case when not exists (select 1 from lab_order_items i where i.lab_order_id = lo.id and i.result_value is null)
                           then now() else null end
 where lo.id = $1 and lo.status <> 'cancelled'
returning lo.status::text;
```
**Shows:** SQL has no "for all" quantifier. "Every test has a result" is written as "there does not exist a test without a result", which is relational division in its simplest form.
**Output:** recorded in T2.7: entering the last result moves the order to `resulted` (dev-server smoke test; `backend/tests/api/consultations.test.ts`).

### 8.6 Set-returning function, LATERAL, range overlap, NOT EXISTS: free slots
`backend/db/queries/doctors/slots.sql`
```sql
-- doctors/slots: the bookable slots of one doctor on one date.
-- Params: $1 doctor id, $2 date (YYYY-MM-DD, the clinic's local date).
-- How: take the schedule blocks for that weekday, cut each block into slot_minutes steps with
-- generate_series on the clinic's wall clock, convert each step to a timestamptz in the clinic's timezone,
-- then mark a slot unavailable if it already started or overlaps a live appointment of this doctor.
-- The overlap test (tstzrange && tstzrange) is the same one the exclusion constraint
-- appointments_no_overlap_excl enforces, and its GiST index answers it.
-- DBMS concepts: generate_series (set-returning function), LATERAL, range types and the && operator,
-- correlated NOT EXISTS subquery, time-zone conversion with AT TIME ZONE.
with doc as (
  select d.user_id, make_interval(mins => d.slot_minutes) as step, c.timezone as tz
    from doctors d
    join clinics c on c.id = d.clinic_id
   where d.user_id = $1
),
steps as (
  select g.local_start, g.local_start + doc.step as local_end, doc.tz
    from doc
    join doctor_schedules s
      on s.doctor_id = doc.user_id
     and s.weekday = extract(dow from $2::date)
    cross join lateral generate_series($2::date + s.start_time,
                                       $2::date + s.end_time - doc.step,
                                       doc.step) as g(local_start)
)
select (st.local_start at time zone st.tz) as slot_start,
       (st.local_end   at time zone st.tz) as slot_end,
       (st.local_start at time zone st.tz) > now()
       and not exists (
         select 1
           from appointments a
          where a.doctor_id = $1
            and a.status not in ('cancelled', 'no_show')
            and tstzrange(a.slot_start, a.slot_end, '[)')
                && tstzrange(st.local_start at time zone st.tz, st.local_end at time zone st.tz, '[)')
       ) as available
  from steps st
 order by st.local_start;
```
**Shows:** rows that exist in no table (the slots) are generated with `generate_series`; `LATERAL` lets each schedule block feed its own series; the availability test uses the same range-overlap operator as the exclusion constraint.
**Output (recorded in T2.3, seeded dev DB):** doctor 12 on 2026-12-05 → 18 ten-minute slots from 10:00 to 13:00; unavailable exactly 11:20, 11:30, 12:10, 12:20, 12:30, 12:40, 12:50, which are the 7 booked appointments in the table.

### 8.7 UNION ALL of five tables with keyset pagination: patient timeline
`backend/db/queries/patients/timeline.sql`
```sql
-- patients/timeline: everything that happened to one patient, newest first, one keyset page.
-- Params: $1 patient id, $2 rows to fetch (limit + 1), $3 after-at (timestamptz text) or null,
-- $4 after-kind or null, $5 after-id or null.
-- DBMS concepts: UNION ALL of five differently-shaped tables into one (kind, id, at, title, status, detail)
-- relation (no duplicate removal needed: rows of different kinds can never be equal), 3–4-table joins per
-- branch, correlated subqueries with json_agg for the 1:N detail lists, scalar subquery for the amount
-- paid, keyset pagination over the union with the row-value comparison (at, kind, id) < (…).
-- Money is cast to text inside the JSON (a json number would become a JS float).
with entries as (
  -- 1. appointments (OPD visits), at = the booked slot
  select 'appointment'::text                       as kind,
         a.id,
         a.slot_start                              as at,
         'Visit · ' || du.full_name                as title,
         a.status::text                            as status,
         json_build_object(
           'doctorName',     du.full_name,
           'tokenNo',        a.token_no,
           'chiefComplaint', c.chief_complaint,
           'diagnosis',      (select cd.icd_code || ' ' || i.title
                                from consultation_diagnoses cd
                                join icd_codes i on i.code = cd.icd_code
                               where cd.consultation_id = c.id and cd.is_primary)
         )                                         as detail
    from appointments a
    join users du              on du.id = a.doctor_id
    left join consultations c  on c.appointment_id = a.id
   where a.patient_id = $1

  union all
  -- 2. prescriptions, at = when written
  select 'prescription', rx.id, rx.created_at,
         'Prescription · ' || du.full_name,
         null,
         json_build_object(
           'doctorName', du.full_name,
           'items', coalesce((
              select json_agg(json_build_object(
                       'medicine',     m.brand_name || ' (' || m.generic_name || ' ' || m.strength || ')',
                       'dose',         pi.dose,
                       'frequency',    pi.frequency,
                       'durationDays', pi.duration_days) order by pi.line_no)
                from prescription_items pi
                join medicines m on m.id = pi.medicine_id
               where pi.prescription_id = rx.id), '[]'::json),
           'advice', rx.advice)
    from prescriptions rx
    join consultations c on c.id = rx.consultation_id
    join appointments a  on a.id = c.appointment_id
    join users du        on du.id = a.doctor_id
   where a.patient_id = $1

  union all
  -- 3. lab orders, at = result time if resulted, else order time
  select 'lab_order', lo.id, coalesce(lo.resulted_at, lo.ordered_at),
         'Lab order',
         lo.status::text,
         json_build_object(
           'tests', coalesce((
              select json_agg(json_build_object(
                       'code', t.code, 'name', t.name, 'result', li.result_value,
                       'unit', t.unit, 'isAbnormal', li.is_abnormal) order by t.code)
                from lab_order_items li
                join lab_tests t on t.id = li.lab_test_id
               where li.lab_order_id = lo.id), '[]'::json))
    from lab_orders lo
    join consultations c on c.id = lo.consultation_id
    join appointments a  on a.id = c.appointment_id
   where a.patient_id = $1

  union all
  -- 4. invoices, at = issue time (creation time while still a draft)
  select 'invoice', inv.id, coalesce(inv.issued_at, inv.created_at),
         'Invoice ' || inv.invoice_no,
         inv.status::text,
         json_build_object(
           'invoiceNo', inv.invoice_no,
           'total',     inv.total::text,
           'paid',      (select coalesce(sum(pm.amount), 0)::numeric(12,2)::text
                           from payments pm where pm.invoice_id = inv.id))
    from invoices inv
   where inv.patient_id = $1

  union all
  -- 5. admissions (IPD stays), at = admission time
  select 'admission', ad.id, ad.admitted_at,
         'Admitted · ' || w.name || ' ' || b.bed_code,
         case when ad.discharged_at is null then 'admitted' else 'discharged' end,
         json_build_object('bedCode', b.bed_code, 'wardName', w.name, 'dischargedAt', ad.discharged_at)
    from admissions ad
    join beds b  on b.id = ad.bed_id
    join wards w on w.id = b.ward_id
   where ad.patient_id = $1
)
select e.kind,
       e.id::text,
       e.at,
       e.at::text as at_key,
       e.title,
       e.status,
       e.detail
  from entries e
 where $3::timestamptz is null
    or (e.at, e.kind, e.id) < ($3::timestamptz, $4::text, $5::bigint)
 order by e.at desc, e.kind desc, e.id desc
 limit $2;
```
**Shows:** a **set operation**. `UNION ALL` stacks five relations with the same column list (union-compatible). `UNION ALL` is used, not `UNION`, because rows of different kinds can never be equal, so duplicate removal would be wasted work. **Keyset pagination** continues from the last row seen with a row-value comparison `(at, kind, id) < (…)`, instead of `OFFSET`, so a new row added between pages is neither skipped nor repeated (tested in `backend/tests/api/patients.test.ts`).
**Output (recorded 2026-12-04, `docs/RESULTS.md` Q5):** patient 817 has 114 timeline entries; the first page of 26 rows took 7.6 ms.

### 8.8 GROUP BY … HAVING, scalar subqueries and UNION ALL: testing FDs
`backend/db/demos/01_normalization.sql`, section 1
```sql
select 'visit_no -> every other column' as fd,
       (select count(*) from (select visit_no from demo.register_unnormalized group by visit_no having count(*) > 1) x) as violations
union all
select 'patient_phone -> patient_name, patient_address',
       (select count(*) from (select patient_phone from demo.register_unnormalized group by patient_phone
                              having count(distinct (patient_name, patient_address)) > 1) x)
union all
select 'doctor_name -> doctor_dept, doctor_fee',
       (select count(*) from (select doctor_name from demo.register_unnormalized group by doctor_name
                              having count(distinct (doctor_dept, doctor_fee)) > 1) x)
union all
select 'doctor_dept -> dept_floor',
       (select count(*) from (select doctor_dept from demo.register_unnormalized group by doctor_dept
                              having count(distinct dept_floor) > 1) x)
union all
select 'diagnosis_code -> diagnosis',
       (select count(*) from (select diagnosis_code from demo.register_unnormalized group by diagnosis_code
                              having count(distinct diagnosis) > 1) x)
union all
select '(doctor_name, visit_date, token) -> visit_no',
       (select count(*) from (select doctor_name, visit_date, token from demo.register_unnormalized
                              group by doctor_name, visit_date, token having count(distinct visit_no) > 1) x);
```
**Shows:** `HAVING` filters groups after aggregation (unlike `WHERE`, which filters rows before). `count(distinct (a, b))` counts distinct row values. Each FD check is a scalar subquery over a derived table.
**Output:** the six rows with 0 violations shown in §6.1.

### 8.9 EXCEPT ALL in both directions: lossless-join proof
`backend/db/demos/01_normalization.sql`, section 7
```sql
select (select count(*) from demo.register_unnormalized) as original_rows,
       (select count(*) from demo.register_rebuilt)      as rebuilt_rows,
       (select count(*) from (select * from demo.register_unnormalized
                              except all
                              select * from demo.register_rebuilt) x) as only_in_original,
       (select count(*) from (select * from demo.register_rebuilt
                              except all
                              select * from demo.register_unnormalized) x) as only_in_rebuilt;
```
**Shows:** `EXCEPT ALL` is set difference on **multisets** (it keeps duplicates). If `A − B` and `B − A` are both empty, the two tables hold exactly the same rows, the same number of times.
**Output:** `10 | 10 | 0 | 0` (§6.5).

### 8.10 Aggregation with FILTER, CTEs and view reuse: dashboard KPIs
`backend/db/queries/analytics/kpis.sql`
```sql
-- analytics/kpis: the headline numbers of the dashboard, for the period and the previous period, in one round trip.
-- Params: $1 from, $2 to, $3 prev_from, $4 prev_to (dates, inclusive, clinic timezone; prev_to = from - 1),
--         $5 doctor id or null, $6 department id or null.
-- DBMS concepts:
--   * VIEW REUSE: revenue is read from v_daily_revenue (006_views.sql), which already sums payments per day
--     in the clinic timezone and never counts an invoice with three payments three times; bed occupancy is read
--     from v_bed_occupancy. Both views are security_invoker, so Row-Level Security limits them to this clinic.
--   * FILTER aggregates: one pass over the rows computes the current AND the previous period
--     (count(*) FILTER (WHERE is_current AND status = 'completed'), ...), instead of running the query twice.
--   * CTEs: one named step per figure, joined at the end (each CTE returns exactly one row, so the cross joins
--     cannot multiply rows).
--   * NULLIF: a rate with nothing to divide is NULL, not a division error and not a fake 0.
-- Revenue and beds ignore the doctor / department filter on purpose (payments are not tied to a doctor and
-- occupancy is "now"). A doctor or department of another clinic matches no rows (RLS), so visits are 0.
with rev as (
  select coalesce(sum(r.collected) filter (where r.day between $1::date and $2::date), 0)::numeric(12,2) as revenue,
         coalesce(sum(r.collected) filter (where r.day between $3::date and $4::date), 0)::numeric(12,2) as revenue_prev
    from v_daily_revenue r
   where r.day between $3::date and $2::date
),
scoped as (
  -- visits of both periods; is_current splits them (the previous period ends the day before `from`)
  select a.status, a.checked_in_at, a.called_at, (a.visit_date >= $1::date) as is_current
    from appointments a
    join doctors d on d.user_id = a.doctor_id
   where a.visit_date between $3::date and $2::date
     and ($5::bigint is null or a.doctor_id = $5::bigint)
     and ($6::bigint is null or d.department_id = $6::bigint)
),
cnt as (
  select count(*) filter (where is_current and status = 'completed')      as visits,
         count(*) filter (where not is_current and status = 'completed')  as visits_prev,
         count(*) filter (where is_current and status = 'no_show')        as no_shows,
         count(*) filter (where not is_current and status = 'no_show')    as no_shows_prev,
         -- minutes between check-in and being called, averaged over the visits that were called
         round(avg(extract(epoch from (called_at - checked_in_at)) / 60)
                 filter (where is_current and called_at is not null and checked_in_at is not null)) as avg_wait
    from scoped
),
beds as (
  select round(100.0 * sum(b.occupied) / nullif(sum(b.beds), 0), 1) as occupancy
    from v_bed_occupancy b
)
select rev.revenue::text                                                                as revenue,
       rev.revenue_prev::text                                                           as revenue_prev,
       cnt.visits::int                                                                  as visits,
       cnt.visits_prev::int                                                             as visits_prev,
       round(100.0 * cnt.no_shows      / nullif(cnt.no_shows + cnt.visits, 0), 1)::float8           as no_show_rate,
       round(100.0 * cnt.no_shows_prev / nullif(cnt.no_shows_prev + cnt.visits_prev, 0), 1)::float8 as no_show_rate_prev,
       cnt.avg_wait::int                                                                as avg_wait_minutes,
       beds.occupancy::float8                                                           as bed_occupancy
  from rev
 cross join cnt
 cross join beds;
```
**Shows:** `FILTER` computes the current period and the previous period in one scan, replacing a period-over-period window function. A **CTE** (`WITH` clause) names each step. `NULLIF(x, 0)` turns a division by zero into `NULL`.
**Output (recorded 2026-12-07, T2.10, seeded dev DB, November 2026):** revenue `856423.00`, 1,060 completed visits, no-show rate 11.2 %; all three matched direct SQL on the base tables.

### 8.11 Window function rank(): top diagnoses
`backend/db/queries/analytics/top_diagnoses.sql`
```sql
-- analytics/top_diagnoses: the ten most frequent diagnoses of the period, with a rank where equal counts share a rank.
-- Params: $1 from, $2 to (dates, inclusive, on appointments.visit_date), $3 doctor id or null, $4 department id or null.
-- DBMS concepts:
--   * WINDOW FUNCTION rank() OVER (ORDER BY cases DESC): ties get the same rank and the next rank is skipped
--     (3, 3, 5), unlike row_number() which would split a tie arbitrarily.
--   * Joins across M:N tables: consultation_diagnoses -> consultations -> appointments (for the date and the
--     doctor) and -> icd_codes (for the title). Every code counts once per consultation (its primary key).
--   * Aggregate first (CTE `counts`), rank after, so the window runs over one row per code.
--   * LIMIT 10 after ORDER BY rank, code: the code breaks ties so the order is stable. A tie that straddles
--     place 10 is cut after ten rows; the ranks shown are still true.
-- v_top_diagnoses (006_views.sql) is per MONTH and cannot be cut to an arbitrary date range, so this reads
-- the base tables.
with counts as (
  select cd.icd_code, count(*) as cases
    from consultation_diagnoses cd
    join consultations co on co.id = cd.consultation_id
    join appointments a   on a.id = co.appointment_id
    join doctors d        on d.user_id = a.doctor_id
   where a.visit_date between $1::date and $2::date
     and ($3::bigint is null or a.doctor_id = $3::bigint)
     and ($4::bigint is null or d.department_id = $4::bigint)
   group by cd.icd_code
)
select c.icd_code, ic.title, c.cases::int as cases,
       (rank() over (order by c.cases desc))::int as rank_no
  from counts c
  join icd_codes ic on ic.code = c.icd_code
 order by rank_no, c.icd_code
 limit 10;
```
**Shows:** a **window function** computes a value for each row from a set of related rows, without collapsing them as `GROUP BY` does. `rank()` gives tied rows the same rank. The query walks an M:N relationship through four joins.
**Output:** rank ties are checked on a hand-computed fixture in `backend/tests/api/analytics.test.ts`. On the seed (T1.10), the monthly view gave R50.9 (fever) as rank 1 in August–September and J06.9 (upper respiratory infection) in October–November.

### 8.12 generate_series zero-fill and UNION ALL: revenue trend
`backend/db/queries/analytics/revenue_trend.sql`
```sql
-- analytics/revenue_trend: one row per day of the period and of the previous period, money invoiced and collected.
-- Params: $1 from, $2 to, $3 prev_from, $4 prev_to (dates, inclusive, clinic timezone).
-- DBMS concepts:
--   * generate_series ZERO-FILL: the calendar is generated first (every day of both periods) and the view is
--     LEFT JOINed to it, so a day without invoices or payments still appears, as 0.00. Without the generated
--     calendar those days would be missing and a chart could not line the two periods up by position.
--   * VIEW REUSE: v_daily_revenue (006_views.sql) holds one row per clinic per day: `invoiced` by issue date,
--     `collected` by payment date, both in the clinic timezone (a FULL OUTER JOIN inside the view keeps days that
--     only have payments or only have invoices).
--   * UNION ALL of two generated calendars, tagged with a series name; the service splits them into
--     `points` and `previous`.
-- Integer series (0 .. days-1) added to the start date avoids time-zone surprises that a timestamp series has.
with calendar as (
  select 'current'::text as series, $1::date + n as day from generate_series(0, $2::date - $1::date) as n
  union all
  select 'previous'::text,          $3::date + n        from generate_series(0, $4::date - $3::date) as n
)
select cal.series,
       cal.day,
       coalesce(r.invoiced, 0)::numeric(12,2)::text  as invoiced,
       coalesce(r.collected, 0)::numeric(12,2)::text as collected
  from calendar cal
  left join v_daily_revenue r on r.day = cal.day
 order by (cal.series = 'previous'), cal.day;
```
**Shows:** a LEFT JOIN from a generated calendar fills in days that have no rows with 0.00.
**Output:** checked on the fixture in `backend/tests/api/analytics.test.ts` (an invoice with three payments counts its revenue once: `1700.00`).

### 8.13 GROUP BY on computed columns, time zones and FILTER: no-show heatmap
`backend/db/queries/analytics/heatmap.sql`
```sql
-- analytics/heatmap: no-show rate for every weekday x hour cell that had visits.
-- Params: $1 from, $2 to (dates, inclusive, on appointments.visit_date), $3 doctor id or null, $4 department id or null.
-- DBMS concepts:
--   * GROUP BY on computed columns: the weekday (ISO: 1 = Monday ... 7 = Sunday) and the hour are taken from
--     slot_start converted to the CLINIC's timezone with AT TIME ZONE. A slot at 00:30 IST is 19:00 UTC of the
--     day before, so grouping in UTC would put it on the wrong weekday and hour.
--   * FILTER aggregate: count(*) FILTER (WHERE status = 'no_show') next to count(*) in the same pass.
--   * Only visits whose outcome is known (completed or no_show) are counted, the same rule as v_no_show_by_slot
--     (006_views.sql). That view has no date column, so it cannot answer "for this period"; this query applies
--     the same definition to the base table with the date range and the doctor / department filters.
--   * Optional filters ($n IS NULL OR ...), join to `clinics` for the timezone and to `doctors` for the department.
select extract(isodow from a.slot_start at time zone c.timezone)::int as weekday,
       extract(hour   from a.slot_start at time zone c.timezone)::int as hour,
       count(*)::int                                                  as total,
       (count(*) filter (where a.status = 'no_show'))::int            as no_shows,
       round(100.0 * count(*) filter (where a.status = 'no_show') / count(*), 1)::float8 as rate
  from appointments a
  join clinics c on c.id = a.clinic_id
  join doctors d on d.user_id = a.doctor_id
 where a.status in ('completed', 'no_show')
   and a.visit_date between $1::date and $2::date
   and ($3::bigint is null or a.doctor_id = $3::bigint)
   and ($4::bigint is null or d.department_id = $4::bigint)
 group by 1, 2
 order by 1, 2;
```
**Shows:** grouping by expressions, and converting each instant to the clinic's own time zone before grouping.
**Output:** the fixture test places a slot at IST midnight in the correct cell (`backend/tests/api/analytics.test.ts`). On the seed (T1.10) the no-show rate per weekday was between 10.7 % and 11.7 %, with Monday the busiest day.

### 8.14 Summary: which query shows which concept
| Concept | Queries |
|---|---|
| Inner join (3+ tables) | 8.3, 8.7, 8.11 |
| Left outer join | 8.1, 8.2, 8.7, 8.12 |
| Full outer join | `v_daily_revenue` (§9) |
| Correlated / scalar subquery | 8.3, 8.4, 8.7, 8.8 |
| EXISTS / NOT EXISTS | 8.5, 8.6, `book_appointment()` (§10) |
| LATERAL | 8.3, 8.4, 8.6 |
| UNION ALL / UNION / EXCEPT ALL | 8.7, 8.8, 8.12 / `mv_monthly_clinic_stats` (§9) / 8.9 |
| GROUP BY, HAVING, FILTER | 8.1, 8.8, 8.10, 8.13 |
| Window function | 8.11, `v_top_diagnoses` (§9), `row_number()` in `generate_opd_invoice()` |
| CTE | 8.6, 8.7, 8.10, 8.11, 8.12 |

`INTERSECT` and the `lag()`/`lead()` window functions are not used anywhere in the code (checked with grep on 2026-12-11).

## 9. Views and the materialized view

A **view** is a stored query that can be read like a table. A **materialized view** stores the result of the query on disk and must be refreshed. All are in `backend/db/migrations/006_views.sql`.

### 9.1 Dashboard views (`v_*`)
All seven are created `with (security_invoker = true)`: the view runs with the rights of the user who reads it, so the base tables' Row-Level Security filters the view to that user's clinic.

| View | Shows | Concept | Checked result (`backend/tests/db/views.test.ts`, hand-computed fixture) |
|---|---|---|---|
| `v_daily_revenue` | per day: invoiced, collected, outstanding | CTEs, aggregate **before** join, FULL OUTER JOIN | 2 Nov: 1500 invoiced / 300 collected / 900 outstanding; 3 Nov: 300 collected; a multi-payment invoice is not double-counted |
| `v_doctor_load` | per doctor per day: booked, completed, no-shows, average minutes | `FILTER`, interval arithmetic | 4 / 3 / 1 / 1, average consultation 12.0 min, wait 10.0 min |
| `v_no_show_by_slot` | weekday × hour no-show rate | `extract`, `AT TIME ZONE` | Monday 10:00 → 25.0 % |
| `v_top_diagnoses` | ICD code counts per month with rank | `rank() over (partition by …)` | J06.9 rank 1 |
| `v_bed_occupancy` | per ward: beds, occupied, free, % | LEFT JOIN to a `distinct` derived table | 3 / 1 / 2 / 33.3 % |
| `v_outstanding_invoices` | open invoices with paid and due | LATERAL correlated sum (query 8.3) | 400 + 500 due |
| `v_patient_visit_summary` | per patient: visits, last visit, billed, owed | two derived tables joined | matches `patients/get.sql` |

The FULL OUTER JOIN in `v_daily_revenue`, verbatim:
```sql
create view v_daily_revenue with (security_invoker = true) as
with paid_per_invoice as (
  select invoice_id, sum(amount) as paid from payments group by invoice_id
),
invoiced as (
  select i.clinic_id,
         (i.issued_at at time zone c.timezone)::date as day,
         count(*)                                    as invoices,
         sum(i.total)                                as invoiced,
         sum(i.total - coalesce(p.paid, 0))          as outstanding
    from invoices i
    join clinics c on c.id = i.clinic_id
    left join paid_per_invoice p on p.invoice_id = i.id
   where i.status in ('issued', 'partially_paid', 'paid')
   group by i.clinic_id, (i.issued_at at time zone c.timezone)::date
),
collected as (
  select p.clinic_id,
         (p.paid_at at time zone c.timezone)::date as day,
         count(*)      as payments,
         sum(p.amount) as collected
    from payments p
    join clinics c on c.id = p.clinic_id
   group by p.clinic_id, (p.paid_at at time zone c.timezone)::date
)
select coalesce(i.clinic_id, c.clinic_id)  as clinic_id,
       coalesce(i.day, c.day)              as day,
       coalesce(i.invoices, 0)             as invoices,
       coalesce(i.invoiced, 0)::numeric(12,2)    as invoiced,
       coalesce(c.payments, 0)             as payments,
       coalesce(c.collected, 0)::numeric(12,2)   as collected,
       coalesce(i.outstanding, 0)::numeric(12,2) as outstanding
  from invoiced i
  full outer join collected c on c.clinic_id = i.clinic_id and c.day = i.day;
```
A day may have invoices but no payments, or payments but no invoices; the FULL OUTER JOIN keeps both kinds. Payments are summed per invoice in `paid_per_invoice` **before** the join, so an invoice with three payments is not counted three times.

The window function in `v_top_diagnoses`:
```sql
select c.clinic_id, c.month, c.icd_code, ic.title, ic.chapter, c.cases,
       rank() over (partition by c.clinic_id, c.month order by c.cases desc) as rank_in_month
  from counts c
  join icd_codes ic on ic.code = c.icd_code;
```
`PARTITION BY` restarts the ranking for every clinic and month.

Four of these views are reused by the analytics queries (`v_daily_revenue` in 8.10 and 8.12, `v_bed_occupancy` in 8.10, `v_doctor_load` in `analytics/doctor_load.sql`, `v_outstanding_invoices` in `analytics/outstanding.sql`).

### 9.2 The materialized view `mv_monthly_clinic_stats`
It holds monthly KPIs per clinic (appointments, completed, no-shows, unique patients, new patients, invoiced, collected). Notable parts:
- The list of months is built with `UNION` (not `UNION ALL`), so each (clinic, month) appears once even if it occurs in all four sources.
- `create unique index mv_monthly_clinic_stats_uniq on mv_monthly_clinic_stats (clinic_id, month);` is required for `REFRESH MATERIALIZED VIEW CONCURRENTLY`, which lets readers keep reading during a refresh.
- **Row-Level Security does not apply to the contents of a materialized view.** So the app role is not allowed to read it (`revoke all on mv_monthly_clinic_stats from public;`). It reads the wrapper view instead:

```sql
create view v_monthly_clinic_stats with (security_barrier = true) as
select * from mv_monthly_clinic_stats where clinic_id = app_clinic_id();
```
- Refresh is only possible through `refresh_monthly_stats()`, a `security definer` function owned by `opdesk_owner`.

Tested in `backend/tests/db/views.test.ts`: November shows 4 appointments / 1500 invoiced / 600 collected; the wrapper shows only the caller's clinic; `opdesk_app` reading the raw materialized view fails with `42501` (permission denied).

Honest note: the seed script and the tests call `refresh_monthly_stats()`, but no scheduled job refreshes it yet and the dashboard reads the live views instead.

### 9.3 Privacy views for the AI (`ai_*`)
Seven views (`ai_appointments`, `ai_doctors`, `ai_patients`, `ai_diagnoses`, `ai_revenue`, `ai_payments`, `ai_beds`) expose ids, dates, categories and amounts only: no patient names, phones, addresses, emails or notes. Unlike the `v_*` views they run with the **owner's** rights and filter `where … clinic_id = app_clinic_id()` themselves, so that the AI role needs no right on any base table. `security_barrier = true` stops a condition in the user's query from running before the clinic filter. Only `opdesk_ai` may read them (§12).

## 10. Triggers, functions and transactions

A **trigger** is a function the database runs automatically when a row is inserted, updated or deleted. A **stored function** is code stored and run inside the database. A **transaction** is a group of statements that succeed or fail together (atomicity).

### 10.1 Triggers (`backend/db/migrations/004_triggers.sql`, plus 001 and 003)
| Trigger function | When | What it does | Proof (test file) |
|---|---|---|---|
| `audit_row_change` | AFTER insert/update/delete on 10 clinical and billing tables | writes old and new row as `jsonb` with `app_user_id()`; key columns passed as trigger arguments (`TG_ARGV`) so composite keys work (`invoice:line`); skips updates that changed nothing | `triggers.test.ts`: status change → audit rows `I` and `U` with old/new status and `changed_by` |
| `invoices_total` | BEFORE insert/update on invoices | `total := subtotal - discount + tax` | totals 1100 → 750 → 350 → 318 with discount/tax |
| `invoice_recalc` | AFTER change on invoice_items | re-sums the subtotal from the lines | same test |
| `invoice_items_lock` | BEFORE change on invoice_items | lines change only while the invoice is `draft` (`invoice_locked:`) | lines locked after issue |
| `payment_apply` | AFTER insert on payments | locks the invoice `FOR UPDATE`; only issued/partly paid invoices take money; sets `partially_paid` / `paid`; raises `overpayment:` | 400 → `partially_paid`, +600 → `paid`; 300.01 on 300 → error and no row kept |
| `queue_notify` | AFTER insert / status update on appointments | `pg_notify('queue_<clinic_id>', json)` | a second connection LISTENing receives the payload on commit |
| `set_updated_at`, `patients_assign_mrn_trg`, `invoices_assign_no_trg` | BEFORE | timestamps, MRN `OPD-000001`, invoice number `INV-2026-000001` | `core.test.ts`, `lab-ipd-billing.test.ts` |

`payment_apply`, verbatim:
```sql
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
```
Raising an exception inside the trigger aborts the whole `INSERT`, so the payment row is never stored. The `FOR UPDATE` lock makes two cashiers paying the same invoice wait for each other; `backend/tests/api/billing.test.ts` runs 8 parallel payments and the paid total never exceeds the invoice total.

### 10.2 Stored functions (`backend/db/migrations/005_functions.sql`)
| Function | Purpose |
|---|---|
| `book_appointment(patient, doctor, slot_start, source, reason)` | checks tenant, doctor, patient, past slot, leave, schedule, alignment; locks the doctor row; token = max + 1 for the doctor and day; inserts |
| `set_appointment_status(id, status)` | a state machine: `booked → checked_in / cancelled / no_show`, `checked_in → in_consultation / cancelled / no_show`, `in_consultation → completed`; anything else raises `invalid_transition:` |
| `generate_opd_invoice(appointment)` | consultation fee + lab tests at the price on the order day → issued invoice; `invoice_exists:` on a second call |
| `discharge_patient(admission, at)` | closes the admission (frees the bed) and issues a bed-days invoice, all in one transaction |
| `signup_clinic(…)`, `auth_find_user(slug, email)` | `security definer` functions for sign-up and login, which happen before a clinic context exists |

Errors use SQLSTATE `P0001` with a `code:` prefix (for example `slot_misaligned:`); `backend/app/lib/errors.ts` maps them to HTTP 400/404/409.

### 10.3 Concurrency: 20 parallel bookings for one slot
Two receptionists may book the same slot at the same moment. "Check if free, then insert" fails here, because both checks can pass before either insert. OPDesk uses two layers:
1. `book_appointment()` locks the doctor's row: `select * into v_doctor from doctors where user_id = p_doctor_id for update;`. Bookings for one doctor therefore run one after another, and the token `max + 1` can never be computed twice.
2. The exclusion constraint `appointments_no_overlap_excl` is the final guard: any overlapping insert fails with `23P01`, which the API returns as `409 slot_taken`.

```mermaid
sequenceDiagram
  participant R1 as Request 1
  participant R2 as Requests 2..20
  participant DB as PostgreSQL
  R1->>DB: book_appointment(...): SELECT doctors ... FOR UPDATE
  R2->>DB: book_appointment(...): SELECT doctors ... FOR UPDATE (waits)
  DB-->>R1: lock granted, token = max+1
  R1->>DB: INSERT appointments, COMMIT
  DB-->>R2: lock granted, one at a time
  R2->>DB: INSERT appointments (overlapping slot)
  DB-->>R2: ERROR 23P01 appointments_no_overlap_excl
  Note over R2: API answers 409 slot_taken
```

Recorded results:
| Test | Result | Source |
|---|---|---|
| 10 parallel `book_appointment` calls, database level | 1 fulfilled, 9 rejected with `23P01`, 1 row stored | `backend/tests/db/functions.test.ts` (T1.8) |
| 20 parallel `POST /appointments` (doctor row held until 10 bookings wait together) | `{201: 1, 409: 19}`, tokens stay `[1, 2, 3]` (losers used no token) | `backend/tests/api/appointments.test.ts` (T2.5) |
| 20 parallel bookings from the `/dbms` page | 1 accepted, 19 `slot_taken` | `backend/app/services/dbms.service.ts` `concurrencyDemo` (T6.2, 2026-12-07) |
| 8 parallel "call next patient" | 1 × 200, 7 × 409 `already_serving` | `backend/tests/api/queue.test.ts` (T2.6) |
| 2 parallel admissions to one bed | `[201, 409]`, one open row | `backend/tests/api/beds.test.ts` (T2.8, 2026-12-11) |
| 5 parallel "complete consultation" | 1 × 200, one invoice | `backend/tests/api/consultations.test.ts` (T2.7) |

The queue's "call next" also uses `FOR UPDATE SKIP LOCKED` (`backend/db/queries/queue/next_waiting.sql`):
```sql
select a.id::text
  from appointments a
 where a.doctor_id = $1
   and a.visit_date = (select (now() at time zone c.timezone)::date from clinics c where c.id = app_clinic_id())
   and a.status = 'checked_in'
 order by a.token_no
 limit 1
   for update skip locked;
```
If another desk is changing the front-of-queue patient at that moment (holding a row lock), `SKIP LOCKED` passes over that row instead of waiting. The queue test confirms that a locked front row is skipped in under 3 seconds.

### 10.4 Transactions and rollback
- **Every API request** runs inside `withTenant()` (`backend/app/db/tx.ts`): `BEGIN` → `set_config('app.clinic_id', …, true)` → queries → `COMMIT`, or `ROLLBACK` on any error. The `true` makes the setting local to the transaction, so a pooled connection never carries one clinic's context into the next request (tested in `backend/tests/db/tx.test.ts`: same connection, setting gone after commit).
- **All-or-nothing discharge.** `discharge_patient()` updates the admission, inserts an invoice and a line, and issues it. In `functions.test.ts` a failing discharge leaves the admission open and no invoice; a successful one after 2 days 3 hours bills 3 × 1500 = `4500.00` and frees the bed. Through the API (`beds.test.ts`, 2026-12-11): 2 d 3 h → 3 days, `3600.00`, one `bed` line "General Ward bed G-04, 3 days"; a second discharge → 409 with still one invoice.
- **The rollback demo on `/dbms`** (`rollbackDemo` in `backend/app/services/dbms.service.ts`) runs in one transaction: count open admissions and invoices → `SAVEPOINT demo_fail` → a discharge dated before the admission (rejected by `admissions_discharge_chk`) → `ROLLBACK TO SAVEPOINT` → a real discharge (counts change inside the transaction) → roll back everything → count again. Recorded on 2026-12-07: counts identical before and after, in 3 runs.
- **Migrations** run one transaction per file, so a failing migration leaves no partial schema (`migrate.test.ts`: rollback reported with line number and SQLSTATE `42P01`).

## 11. Indexing and query optimization

An **index** is an extra structure that lets the database find rows without reading the whole table. `EXPLAIN (ANALYZE, BUFFERS)` runs a query and shows the plan, the real time and the number of 8 kB pages ("buffers") touched. Buffers are the fairer comparison because times on this laptop vary 2–3× between runs.

**Setup (from `docs/RESULTS.md`, 2026-12-03):** dev database with the seed (3 clinics, 6,000 patients, 43,435 appointments, 37,092 invoices, 40,886 payments), PostgreSQL 17.12, run as `opdesk_app` with `app.clinic_id = 1`, so the RLS filter is part of every plan. 3 runs each side. Queries: `backend/db/demos/03_explain.sql`. Indexes: `backend/db/migrations/007_indexes.sql`.

| # | Query | Before | After | Buffers | Time (3 runs) |
|---|---|---|---|---|---|
| Q1 | patient search `ilike '%deshp%'` | Seq Scan on patients | Bitmap Index Scan on GIN `patients_full_name_trgm_idx` (inside `search_patients_by_name`) | 268 → 62 | 15.6 / 10.1 / 12.3 ms → 1.4 ms (17.3 ms on a connection's first call) |
| Q2 | doctor 6's day list in token order | Bitmap scan on the clinic + Filter (16,381 rows removed) + Sort | Index Scan using `appointments_token_uniq`, no Sort | 395 → 74 | 30.9 / 10.7 / 7.0 ms → 1.0 / 1.3 / 0.54 ms |
| Q3 | collections per day for November | Index Scan on `payments_clinic_idx` + Filter (14,191 rows removed) | Bitmap Index Scan on `payments_clinic_paid_at_idx (clinic_id, paid_at)` | 215 → 26 | 19.9 / 10.9 / 16.1 ms → 5.7 / 5.4 / 12.5 ms |
| Q4 | 50 oldest outstanding invoices | Parallel Bitmap Heap Scan + Sort + Gather Merge | Index Scan on partial `invoices_open_issued_idx`, no Sort | 496 → 250 | 184.8 / 173.1 / 248.7 ms → 1.4 / 4.6 / 1.8 ms |

What each experiment teaches:
- **Q1, GIN + trigrams, and an RLS lesson.** A B-tree cannot help `'%deshp%'` because the pattern has no fixed start. A GIN index over 3-letter pieces (`pg_trgm`) can. But when the query ran as `opdesk_app`, Postgres **still did a Seq Scan**: under RLS the policy must be checked before any operator that is not `LEAKPROOF`, and `ILIKE` is not, so it cannot become an index condition. The fix is `search_patients_by_name()`, a `security definer` function that filters `clinic_id = app_clinic_id()` itself (decision D-009 in `plan/DECISIONS.md`).
- **Q2, composite index and the leftmost-prefix rule.** The unique key `(doctor_id, visit_date, token_no)` from migration 002 matches the two equality conditions and then the `ORDER BY`, so rows come out already sorted.
- **Q3, column order in a composite index.** Equality column first (`clinic_id`), range column second (`paid_at`). The old single-column index was dropped because the new one starts with the same column.
- **Q4, partial index.** Only about 12 % of invoices are open (1,617 of 13,956 in clinic 1). An index with `where status in ('issued','partially_paid')` stores only those, already ordered by `issued_at`, so `LIMIT 50` reads 50 entries and stops. Its `WHERE` must match the view's condition exactly, or the planner cannot use it.

Further measurements (`docs/RESULTS.md` Q5, 2026-12-04): exact phone lookup uses `patients_clinic_phone_idx` in 0.09 ms (text equality is leakproof, so it works under RLS); the typo search `search_patients('ananya kulkrni')` takes 16 ms on a session's first call and 3.7 ms warm.

**Live version on `/dbms`** (T6.2, 2026-12-07): the page runs a query with index scans switched off inside a transaction (`set_config('enable_indexscan', 'off', true)` and the bitmap and index-only variants), then normally. Recorded: day list 6.7 ms → 0.13 ms; payments range 9.0 ms → 0.64 ms.

## 12. Security

### 12.1 Database roles and GRANT (`backend/db/bootstrap.sql`)
A **database role** is a login with its own privileges. **GRANT/REVOKE** give or remove privileges. The principle used is **least privilege**: each role gets only what it needs.

| Role | Used by | Privileges |
|---|---|---|
| `opdesk_owner` | migrations only | owns all objects; `nosuperuser`, `nobypassrls` |
| `opdesk_app` | the API | per-table grants; **`nobypassrls`**; no DELETE on clinical or billing tables; `audit_log` and `payments`: insert and select only; catalogs read-only |
| `opdesk_ai` | Ask OPDesk only | `default_transaction_read_only = on`, `statement_timeout = '3s'`, SELECT on the 7 `ai_*` views only |

Other measures in `bootstrap.sql`: `revoke all on database … from public`, explicit `grant connect`, `revoke create on schema public from public`. In 005, `revoke execute … from public` and `grant execute … to opdesk_app` on every function.

Recorded checks (T0.2 and later tests): all three roles have `rolsuper = f` and `rolbypassrls = f`; `create table` as `opdesk_ai` fails with "cannot execute CREATE TABLE in a read-only transaction"; as `opdesk_ai`, `select * from patients` fails with "permission denied for table patients" (`views.test.ts`); `opdesk_app` UPDATE or DELETE on `audit_log` fails with `42501` (`lab-ipd-billing.test.ts`).

### 12.2 Row-Level Security (multi-tenancy)
**Row-Level Security (RLS)** adds a hidden condition to every query on a table, chosen by a **policy**. Every tenant table has:
```sql
alter table patients enable row level security;
alter table patients force row level security;
create policy patients_tenant on patients
  using (clinic_id = app_clinic_id()) with check (clinic_id = app_clinic_id());
```
(`backend/db/migrations/001_core.sql`; 002 and 003 do the same, 003 in a `DO` loop over 12 tables.) `USING` filters what can be read; `WITH CHECK` refuses writes into another clinic. `FORCE` makes the policy apply to the table owner too. `app_clinic_id()` reads the transaction-local setting that `withTenant()` sets from the verified login token; the clinic id is never taken from the request body or URL.

Recorded proof:
- `backend/tests/db/core.test.ts` (as `opdesk_app`): clinic A sees only A's rows; insert into B → `42501`; update of B's row touches 0 rows; no context → 0 rows.
- 26 tables have FORCE RLS (counted in `pg_class.relforcerowsecurity`, T1.12).
- `/dbms` RLS demo (T6.2, 2026-12-07): the same `select count(*) from patients` returns 2601 for the own clinic, 0 for a non-existent clinic id, and 0 with no clinic set.
- The T2.5 red-team run (local server) tried tenant isolation, patient IDOR, doctor scope, JWT tampering and the booking race; all held. It found one bug (a NUL character in text gave a 500), which was fixed (SQLSTATE 22021/22P05 → 400).

### 12.3 The AI read-only path
"Ask OPDesk" turns a question into SQL. Model-written SQL is untrusted, so it passes several independent barriers:
1. `backend/app/ai/guard.ts` refuses anything that is not one `SELECT`/`WITH` statement, any comment, quoted identifier or dollar quoting, any word such as `insert`, `drop`, `set_config`, `lateral`, `generate_series`, any `pg_*` function, row locking, and any relation that is not an `ai_*` view; it adds `LIMIT` (at most 500).
2. `backend/app/ai/run.ts` runs it on a separate pool that logs in as `opdesk_ai`, inside `begin read only`, with `set local statement_timeout = 3000`, and **always rolls back**.
3. The role itself can read only the `ai_*` views, which contain no names, phones or addresses.
4. Every question, its SQL and its outcome go to `ai_query_log`.

Recorded (T7.1, 2026-12-07): all six suggested questions answered on seeded data; "drop table patients" and a request for names and phone numbers were refused and logged. Tests: `backend/tests/unit/ai-guard.test.ts`. Ask OPDesk runs in **mock mode** (prepared SQL for the six suggested questions) unless `AI_MODE=live` and an API key are set; the live mode code exists but its checks were not run (§15).

### 12.4 Application layer
- Passwords: bcrypt cost 12; the same 401 for every failed login; a dummy hash is compared for unknown users so timing does not reveal which emails exist (`backend/app/services/auth.service.ts`).
- Session: HS256 JWT with the algorithm pinned, in an `httpOnly`, `SameSite=Lax` cookie (`Secure` in production), 7 days; the role and `is_active` are re-read from the database on every request (`backend/app/middleware/auth.ts`).
- Rate limits: login 5 failures/min per IP + email, 30/min per IP; sign-up 10/hour per IP; Ask 20 questions per 10 minutes per user. These are kept in memory (see §15).
- `helmet` headers, a CORS allowlist, zod validation of every input, and no database error text in responses or logs.

## 13. Architecture and screens

```mermaid
flowchart LR
  subgraph Browser
    FE["Next.js app<br/>React Query, Recharts"]
    TV["TV queue board<br/>/app/queue/board"]
  end
  subgraph API["Express 5 API (TypeScript)"]
    R["Routes + zod + requireRole"] --> S[Services]
    S --> TX["withTenant transaction<br/>set_config app.clinic_id"]
    SSE["SSE hub<br/>one LISTEN connection"]
    AI["Ask OPDesk<br/>guard, then run"]
  end
  subgraph PG["PostgreSQL 17"]
    T[("28 tables + RLS")]
    V[("v_* views, MV")]
    F[["functions + triggers"]]
    AIV[("ai_* views")]
  end
  FE -- "REST /api/v1, cookie JWT" --> R
  FE -- "SSE /queue/stream" --> SSE
  TV -- "SSE /queue/stream" --> SSE
  TX -- "role opdesk_app" --> T
  TX --> V
  TX --> F
  F -- "pg_notify queue_clinic" --> SSE
  AI -- "role opdesk_ai, read only, 3 s" --> AIV
```

**Request lifecycle.** The browser sends the session cookie → `requireAuth` verifies the JWT and re-reads the user → `requireRole` checks the role → zod validates input → the service calls `withTenant()` and runs SQL files from `backend/db/queries/` → RLS filters every row; constraints and triggers enforce the rules → database errors are mapped to API error codes. The API contract (routes, shapes, error codes) is `contracts/API.md`.

**Live queue.** A status change fires the `queue_notify` trigger → `pg_notify` is delivered on commit → the API's single LISTEN connection (`backend/app/realtime/queue.sse.ts`) forwards it as a server-sent event to every open screen of that clinic. A rolled-back change is never announced (`queue.test.ts`). Recorded latency: on the Today screen, a check-in appeared in a second browser window after 739 ms and a "call next" after 841 ms (T2.6); on the TV board, updates arrived 194–334 ms after the action in the other window (T4.3, 2026-12-11, `plan/AI-LOG.md`).

**Stack versions (from `plan/PROGRESS.md`):** Node 24.19, Express 5.3.0, TypeScript 6.0.3 (backend) / 5.9.3 (frontend), Next.js 16.4.6, React 19.3.0, Tailwind CSS 4.3.3, PostgreSQL 17.12.

### Screens
Images are in `docs/assets/screens/`; they are re-taken after the final re-seed with the same names.

| | |
|---|---|
| ![Landing page](assets/screens/01-landing.png) *Figure 2. Landing page.* | ![Today screen](assets/screens/02-today.png) *Figure 3. Today: one queue lane per doctor, live.* |
| ![Patient profile](assets/screens/03-patient-profile.png) *Figure 4. Patient profile with allergies and the timeline (query 8.7).* | ![Booking](assets/screens/04-book.png) *Figure 5. Booking a visit; free slots from query 8.6.* |
| ![Invoice](assets/screens/05-invoice.png) *Figure 6. Invoice with lines, payments and amount due.* | ![Dashboard](assets/screens/06-dashboard.png) *Figure 7. Analytics dashboard (queries 8.10–8.13).* |
| ![Ask OPDesk](assets/screens/07-ask.png) *Figure 8. Ask OPDesk, showing the SQL it ran.* | ![DBMS page](assets/screens/08-dbms.png) *Figure 9. The /dbms page with live demos.* |
| ![TV queue board](assets/screens/09-queue-board.png) *Figure 10. TV queue board for the waiting room.* | |

## 14. Testing

Backend tests use `vitest` and `supertest`. Before every run the test database `opdesk_test` is rebuilt from the migrations, and API tests log in as `opdesk_app`, so they run under RLS exactly like production.

**Total on 2026-12-11: 618 tests in 22 files, all passing** (`plan/PROGRESS.md`, T2.8 entry), and `scripts/check.ps1` (tests, type check, lint, secret scan) printed CHECK PASSED.

| Area | Files | Tests recorded when the task closed |
|---|---|---|
| Database: constraints, RLS, triggers, functions, views, indexes, migrations, transactions | `tests/db/core`, `opd`, `lab-ipd-billing`, `triggers`, `functions`, `views`, `indexes`, `migrate`, `tx` | the DB suite reached 85 tests at T1.11; `functions` 14, `indexes` 7, `migrate` 6, `tx` 16 |
| API | `tests/api/health`, `middleware`, `auth`, `setup`, `patients`, `appointments`, `queue`, `consultations`, `billing`, `analytics`, `beds` | `middleware` 15, `auth` 20, `setup` 26, `patients` 10, `appointments` 11, `queue` 11, `consultations` 105, `billing` 99, `analytics` 137, `beds` 8 |
| Unit | `tests/unit/errors`, `ai-guard` | `errors` 36 |

Kinds of tests that matter most for a DBMS project:
- **Constraint tests** expect the exact SQLSTATE and constraint name (`23P01 appointments_no_overlap_excl`, `23505 consultation_diagnoses_one_primary_uniq`, `23514 patients_phone_chk`).
- **Tenant isolation tests** on every resource: another clinic's id → 404, never data.
- **Concurrency tests** with real parallel connections (§10.3).
- **Hand-computed fixtures** for views and analytics, with another clinic's rows present to prove they are excluded.
- **Money tests** on exact strings (`0.10 + 0.20 = 0.30`).

Frontend: there are no automated frontend tests. Screens were checked with Playwright scripts and screenshots at 1440 px and 390 px against the real API (recorded per task in `plan/PROGRESS.md`); `npm run typecheck`, `lint` and `build` pass.

## 15. Conclusion, limitations and future work

### 15.1 Conclusion
OPDesk shows that the rules of a clinic register can live in the database: an exclusion constraint prevents double booking under real concurrency, triggers keep money consistent and audited, functions make multi-step operations atomic, and Row-Level Security keeps clinics apart even if an application query is wrong. The schema was derived from an ER model and normalized to BCNF with each step checked in SQL. Index choices were made from measured plans, and one measurement (Q1) showed a real interaction between RLS and index use that changed the design.

### 15.2 Limitations (as of 11 December 2026)
Open rule gaps found by the red-team review, waiting for a decision (`plan/TASKS.md`, "Proposed"):
- **P-2:** a booked visit for a future day can be checked in today; check-in should be allowed only on the visit day.
- **P-3:** once a patient is called in (`in_consultation`) there is no way back; a wrong call can only end as `completed`.
- **P-4:** no booking limits: one patient can hold overlapping appointments with different doctors, a patient login can book any number of slots, and slots can be booked far in the future (year 9999 was accepted).
- **P-5:** logging out does not cancel the session token; a copied token keeps working for up to 7 days.
- **P-6:** a deactivated doctor can still be booked (`book_appointment` does not check `users.is_active`).
- **P-7:** completing a visit through the plain status route skips the invoice; only the consultation's "complete" route bills it (the UI uses only that route).
- **P-8:** no route creates a draft invoice, so the "add line" and "issue" routes have nothing to act on in normal use.

Other limitations:
- Rate limits are stored in memory: correct for one API process, not for several.
- There is no password reset, email verification or account lockout.
- The system is not deployed; it runs locally only (Neon/Render/Vercel deployment is deferred).
- The ward-map, admission and discharge **screens** are not built; the API for them is (T2.8).
- Ask OPDesk runs in mock mode unless `AI_MODE=live` and `ANTHROPIC_API_KEY` are set; live mode has not been tested end to end.
- The patient portal, appointment reminders (the `notifications` table exists but nothing sends messages), and the settings screens are not built.
- No scheduled job refreshes `mv_monthly_clinic_stats`.
- No backup script exists yet; backup and restore with `pg_dump` / `pg_restore` are planned, not tested.
- The `/dbms` demos require `DEMO_MODE=true` and leave one cancelled "DBMS demo" appointment per concurrency run.

### 15.3 Future work
In order (from `plan/TASKS.md`, "Post-review"): fix P-2 to P-8 with new migrations and tests; session revocation, password reset and a shared rate-limit store; the ward-map and settings screens; the patient portal and reminders; deployment with a nightly `pg_dump` backup and a tested restore; India's DPDP Act basics (consent text, data export and deletion); a free-tier AI provider for live mode (decision D-010).

## 16. References
1. A. Silberschatz, H. F. Korth, S. Sudarshan. *Database System Concepts*, 7th ed. McGraw-Hill, 2019. (ER model, normalization, transactions, indexing.)
2. R. Elmasri, S. B. Navathe. *Fundamentals of Database Systems*, 7th ed. Pearson, 2016.
3. E. F. Codd. "A Relational Model of Data for Large Shared Data Banks." *Communications of the ACM* 13(6), 1970.
4. PostgreSQL 17 Documentation, The PostgreSQL Global Development Group:
   - Row Security Policies: https://www.postgresql.org/docs/17/ddl-rowsecurity.html
   - Constraints (exclusion constraints): https://www.postgresql.org/docs/17/ddl-constraints.html
   - Range Types: https://www.postgresql.org/docs/17/rangetypes.html
   - btree_gist: https://www.postgresql.org/docs/17/btree-gist.html
   - pg_trgm: https://www.postgresql.org/docs/17/pgtrgm.html
   - Partial Indexes: https://www.postgresql.org/docs/17/indexes-partial.html
   - Using EXPLAIN: https://www.postgresql.org/docs/17/using-explain.html
   - Explicit Locking: https://www.postgresql.org/docs/17/explicit-locking.html
   - Materialized Views: https://www.postgresql.org/docs/17/rules-materializedviews.html
   - Window Functions: https://www.postgresql.org/docs/17/functions-window.html
   - NOTIFY: https://www.postgresql.org/docs/17/sql-notify.html
5. World Health Organization. *ICD-10: International Statistical Classification of Diseases and Related Health Problems*, 10th revision (source of the diagnosis codes in `icd_codes`).

**Project documents used:** `docs/DATA-MODEL.md`, `docs/NORMALIZATION.md`, `docs/RESULTS.md`, `docs/DBMS-COVERAGE.md`, `contracts/API.md`, `plan/PROGRESS.md`, `plan/TASKS.md`, `plan/DECISIONS.md`.
