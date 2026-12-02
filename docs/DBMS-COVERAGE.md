# DBMS concept coverage

> Maps every syllabus requirement to the exact place it is implemented. Kept in sync by `/checkpoint` and the docs-writer agent. Status: **Planned (Tx.y)** → **Done** with file + object.

| Requirement (from the project brief) | Concept | Where (file → object) | Status |
|---|---|---|---|
| ER modelling | entities, attributes, keys, cardinality, participation | `docs/DATA-MODEL.md` §2 (28 entities with PK/FK/UK), §2a (cardinality + participation table), §8 (design decisions) + `docs/assets/er-diagram.svg` | Done (T1.1); Chen-notation version for the report in T8.5 |
| ER modelling | weak entity | `prescription_items` (PK prescription_id + line_no, `002_opd.sql`), `invoice_items` (PK invoice_id + line_no, `003_lab_ipd_billing.sql`) | Done (T1.5, T1.6) |
| ER modelling | specialization / ISA | `users` → `doctors` (shared PK `doctors.user_id`, `001_core.sql`) | Done (T1.4) |
| ER modelling | M:N via junction | `consultation_diagnoses`, `prescription_items` (`002_opd.sql`), `lab_order_items` (`003_lab_ipd_billing.sql`) | Done (T1.5, T1.6) |
| Normalization | FDs (tested in SQL), anomalies, 1NF→2NF→3NF→BCNF, MVD note (4NF), lossy vs lossless join | `docs/NORMALIZATION.md` §0–9, `backend/db/demos/01_normalization.sql` (`demo` schema: `register_unnormalized` → `register_1nf` → `visits_2nf` → `visits`, `patients`, `doctors`, `departments`, `icd_codes`, …; view `register_rebuilt`) | Done (T1.2) |
| SQL queries | DDL with constraints (PK, FK, UNIQUE, CHECK, NOT NULL, DEFAULT, generated column) | `backend/db/migrations/001–003`; generated column `invoice_items.amount`; partial unique `admissions_bed_active_uniq`; `invoices_total_chk`, `invoices_source_chk` (num_nonnulls) | Done (T1.4–T1.6) |
| SQL queries | advanced constraint | `appointments_no_overlap_excl` (EXCLUDE USING gist … WHERE status not in cancelled/no_show), partial unique index `consultation_diagnoses_one_primary_uniq` (`002_opd.sql`; `tests/db/opd.test.ts`) | Done (T1.5) |
| SQL queries | user-defined range type + exclusion | `timerange` type, `doctor_schedules_no_overlap_excl` (`001_core.sql`; test `tests/db/core.test.ts`) | Done (T1.4) |
| Integrity | same-tenant composite foreign keys | `(clinic_id, x_id) → parent(clinic_id, id)` on every tenant child table | Done (T1.4–T1.6; `doctors_department_fk` test in `tests/db/core.test.ts`) |
| Joins | inner, left, self/multi-table joins | `backend/db/queries/analytics/*.sql`, `patients/timeline.sql` | Planned (T2.4, T2.10) |
| Subqueries | correlated, EXISTS / NOT EXISTS, IN, scalar | `v_outstanding_invoices` (LATERAL correlated sum), `v_patient_visit_summary` (derived tables), EXISTS checks in `book_appointment`; `queries/analytics/*` | Views Done (T1.8, T1.9); analytics Planned (T2.10) |
| Set operations | UNION ALL, EXCEPT | `patients/timeline.sql`; normalization lossless check (`EXCEPT ALL` both ways, `UNION ALL` FD report in `01_normalization.sql`) | EXCEPT/UNION ALL Done (T1.2); timeline Planned |
| Aggregation | GROUP BY, HAVING, FILTER, window functions (rank, lag) | `v_doctor_load` (FILTER, avg of intervals), `v_no_show_by_slot`, `v_top_diagnoses` (rank() over partition), `v_daily_revenue` (aggregate-before-join, FULL OUTER JOIN); FD checks with HAVING in `01_normalization.sql`; lag() trend in T2.10 | Done (T1.2, T1.9); lag Planned (T2.10) |
| Views | ordinary views | 7 `v_*` views (`security_invoker`, RLS applies) + 7 `ai_*` views (definer rights, `security_barrier`, explicit clinic filter, no PII) in `006_views.sql`; tests `tests/db/views.test.ts` | Done (T1.9) |
| Views | materialized view + concurrent refresh | `mv_monthly_clinic_stats` + unique index, `refresh_monthly_stats()` (security definer, `refresh … concurrently`), clinic-filtered wrapper `v_monthly_clinic_stats` (RLS does not cover MVs) | Done (T1.9) |
| Other | triggers | `004_triggers.sql`: `audit_row_change` (AFTER, TG_ARGV for composite keys, jsonb old/new), `invoices_total` (BEFORE), `invoice_recalc` (AFTER on items), `invoice_items_lock`, `payment_apply` (FOR UPDATE lock, raises `overpayment:`), `queue_notify`; `set_updated_at`, `patients_assign_mrn`, `invoices_assign_no` (001/003). Tests: `tests/db/triggers.test.ts` | Done (T1.7) |
| Other | stored functions / procedures | `005_functions.sql`: `book_appointment`, `set_appointment_status` (state machine), `generate_opd_invoice`, `discharge_patient`, `signup_clinic` + `auth_find_user` (SECURITY DEFINER, pinned search_path); tests `tests/db/functions.test.ts` | Done (T1.8) |
| Other | transactions, ACID, rollback | migration runner (one transaction per migration, `pg_advisory_lock`); `discharge_patient` all-or-nothing (rollback test: failed discharge leaves the admission open and no invoice); /dbms rollback demo | Done (T1.3, T1.8); /dbms demo Planned (T6.2) |
| Other | concurrency control, locking | `select … for update` on the doctor row in `book_appointment` + exclusion constraint (10 parallel bookings → exactly 1 success, test in `tests/db/functions.test.ts`); invoice row lock in `payment_apply`; `skip locked` in call-next; /dbms race demo | Done (T1.7, T1.8); call-next and demo Planned (T2.6, T6.2) |
| Other | indexing + query optimization | `007_indexes.sql`, `docs/RESULTS.md` (EXPLAIN ANALYZE) | Planned (T1.11) |
| Other | security: roles, GRANT/REVOKE, least privilege | `backend/db/bootstrap.sql`: roles opdesk_owner / opdesk_app (NOBYPASSRLS) / opdesk_ai (read-only, 3s timeout), REVOKE on databases and public schema; per-table grants in 001–003 (no DELETE on clinical/billing rows; `audit_log` SELECT+INSERT only, proven in `tests/db/lab-ipd-billing.test.ts`) | Done (T0.2, T1.4–T1.6) |
| Other | Row-Level Security (multi-tenancy) | `app_clinic_id()` + `<table>_tenant` policies, ENABLE + FORCE (`001_core.sql`); tested as `opdesk_app` in `tests/db/core.test.ts` | Done on all 26 tenant tables (T1.4–T1.6) |
| Other | full-text / fuzzy search | `pg_trgm` index on `patients.full_name` | Planned (T1.11) |
| Other | LISTEN / NOTIFY | `queue_notify` trigger → channel `queue_<clinic_id>` (two-connection test in `tests/db/triggers.test.ts`); SSE endpoint in T2.6 | Trigger Done (T1.7); SSE Planned (T2.6) |
| Other | backup and recovery | `scripts/backup.ps1` (pg_dump / restore) | Planned (T8.3) |
| Frontend + backend | requirement | `frontend/`, `backend/` | Planned |
