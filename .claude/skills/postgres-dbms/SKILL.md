---
name: postgres-dbms
description: OPDesk's PostgreSQL rules and DBMS-concept patterns - naming, types, migrations, roles, Row-Level Security, triggers, procedures, views, exclusion constraints, indexes and EXPLAIN, and how each maps to the course syllabus. Use before writing any SQL, migration, seed, analytics query, or DBMS documentation.
---

# PostgreSQL and DBMS patterns for OPDesk

## Naming and types
- Tables: plural snake_case (`appointments`). PK `id bigint generated always as identity`. FK `<singular>_id`.
- Junction/weak tables use a composite PK (`prescription_items (prescription_id, line_no)`).
- Constraint names are explicit: `<table>_<what>_chk`, `_uniq`, `_fk`, `_excl`. These names appear in error messages and in the viva.
- Enums: `create type appointment_status as enum (...)`. To add a value use `alter type … add value`, in its own migration.
- Money `numeric(12,2)` with `check (x >= 0)`. Time `timestamptz`. Dates `date`. Phone `text` with a check regex `^[6-9][0-9]{9}$` (Indian mobile).
- Every table has `created_at timestamptz not null default now()`; mutable tables also have `updated_at` maintained by the `set_updated_at()` trigger.

## Migrations
- Files: `backend/db/migrations/NNN_name.sql`, applied in order by `npm run db:migrate` (`app/scripts/migrate.ts`), each in its own transaction, recorded in `schema_migrations(version, name, applied_at, checksum)`. The runner refuses to run if a committed file's checksum changed.
- Run as the owner role (`DATABASE_URL_OWNER`). Runtime code uses `opdesk_app`, and the AI uses `opdesk_ai`.
- Never edit an applied migration; write a new one.

## Roles (created in bootstrap, not migrations; see T0.2)
| Role | Login | Purpose | Notes |
|---|---|---|---|
| `opdesk_owner` | yes | owns schema, runs migrations | never used by the running app |
| `opdesk_app` | yes | the API | DML on tables, EXECUTE on functions, **no BYPASSRLS** |
| `opdesk_ai` | yes | ask-your-data | `SELECT` on `ai_*` views only, `default_transaction_read_only = on`, `statement_timeout = '3s'` |

## Multi-tenancy with Row-Level Security (the pattern, for every tenant table)
```sql
alter table patients enable row level security;
alter table patients force row level security;          -- applies even to the table owner
create policy patients_tenant on patients
  using (clinic_id = current_setting('app.clinic_id', true)::bigint)
  with check (clinic_id = current_setting('app.clinic_id', true)::bigint);
create index patients_clinic_idx on patients (clinic_id);
```
The API sets context per transaction: `select set_config('app.clinic_id', $1, true)` (the `true` = local to the transaction). Global catalogs (`icd_codes`, `medicines`) have no `clinic_id` and no RLS. They are read-only to the app.
`ai_*` views are **definer-rights** views with `security_barrier = true` and an explicit `where clinic_id = app_clinic_id()` (T1.9 decision: `security_invoker` would need SELECT on the base tables for `opdesk_ai`, which must not read `patients`). `opdesk_ai` sessions set `app.clinic_id`; with no context the views are empty. Dashboard `v_*` views are `security_invoker = true`.

## Signature DBMS features (and where they go)
1. **No double booking:** an exclusion constraint (needs `btree_gist`):
   ```sql
   alter table appointments add constraint appointments_no_overlap_excl
     exclude using gist (doctor_id with =, tstzrange(slot_start, slot_end, '[)') with &&)
     where (status not in ('cancelled','no_show'));
   ```
   Concurrent bookings for the same slot → exactly one succeeds; others get SQLSTATE `23P01` → API 409 `slot_taken`.
2. **`book_appointment(...)` function:** validates the doctor's schedule/leave, locks the doctor row (`select … for update`) to serialize **token number** generation per doctor per day, inserts, and returns the row. It shows transactions, locking and procedural SQL.
3. **Triggers:**
   - `set_updated_at` (BEFORE UPDATE) on mutable tables
   - `audit_row_change` (AFTER INSERT/UPDATE/DELETE) on clinical and billing tables → `audit_log` with `to_jsonb(OLD/NEW)` and `current_setting('app.user_id', true)`
   - `invoice_recalc` (AFTER changes on `invoice_items`) → recomputes `invoices.subtotal/total`
   - `payment_apply` (AFTER INSERT on `payments`) → sets the invoice status `partially_paid`/`paid`, and rejects overpayment
   - `queue_notify` (AFTER INSERT/UPDATE OF status on `appointments`) → `pg_notify('queue_' || clinic_id, json)`
4. **`discharge_patient(admission_id)` procedure:** in one transaction it sets `discharged_at`, frees the bed, creates an invoice with bed-days × ward rate + lab tests, and returns the invoice id. It's used for the **rollback demo** (it fails on purpose if the patient has unpaid lab orders in demo mode → everything rolls back).
5. **Views** (dashboard): `v_daily_revenue`, `v_doctor_load`, `v_no_show_by_slot` (weekday × hour), `v_top_diagnoses`, `v_bed_occupancy`, `v_outstanding_invoices`, `v_patient_visit_summary`. **Materialized view:** `mv_monthly_clinic_stats`, refreshed nightly and on demand (`refresh materialized view concurrently` needs a unique index).
6. **AI views** (`ai_appointments`, `ai_revenue`, `ai_diagnoses`, `ai_doctors`, `ai_beds`): no names, phones, addresses or free-text notes, only ids, dates, categories and amounts.
7. **Indexes:** composite `(clinic_id, doctor_id, slot_start)`, partial `where status = 'booked'`, `gin (full_name gin_trgm_ops)` for fuzzy patient search, `(clinic_id, paid_at)` on payments. Every index gets an EXPLAIN ANALYZE before/after in `docs/RESULTS.md`.
8. **Normalization demo:** `backend/db/demos/01_normalization.sql` creates `demo.register_unnormalized` (in its own `demo` schema) (one wide row per visit, with medicines as a comma list and repeated doctor/department data), then shows 1NF → 2NF → 3NF/BCNF with real rows and the functional dependencies written as comments.

## Query style
- Use explicit `join … on`, never comma joins. Use table aliases (`a` appointments, `p` patients, `d` doctors).
- Use CTEs for readable analytics; window functions (`rank() over (partition by …)`, `lag()`) for trends.
- Watch for **row multiplication** when joining two one-to-many tables before aggregating. Aggregate in a subquery/CTE first.
- Analytics always filter by date range params `$1::date`, `$2::date` and run inside the tenant context.
- Every query file in `db/queries/` starts with a comment saying which syllabus concept it shows (it feeds `docs/DBMS-COVERAGE.md`).

## Syllabus map (keep docs/DBMS-COVERAGE.md in sync)
ER modelling → `docs/DATA-MODEL.md` · Normalization → `docs/NORMALIZATION.md` + demo SQL · Joins/subqueries → `db/queries/analytics/*.sql` · Aggregation and views → the views migration · Constraints → every table · Transactions/concurrency → `book_appointment`, `discharge_patient`, the /dbms demos · Triggers → the triggers migration · Indexing → the indexes migration + RESULTS.md · Security/authorization → roles, GRANT, RLS · Recovery (basic) → `pg_dump` backup script, explained in the report.
