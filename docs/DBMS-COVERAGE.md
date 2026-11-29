# DBMS concept coverage

> Maps every syllabus requirement to the exact place it is implemented. Kept in sync by `/checkpoint` and the docs-writer agent. Status: **Planned (Tx.y)** → **Done** with file + object.

| Requirement (from the project brief) | Concept | Where (file → object) | Status |
|---|---|---|---|
| ER modelling | entities, attributes, keys, cardinality, participation | `docs/DATA-MODEL.md` §2 (28 entities with PK/FK/UK), §2a (cardinality + participation table), §8 (design decisions) + `docs/assets/er-diagram.svg` | Done (T1.1); Chen-notation version for the report in T8.5 |
| ER modelling | weak entity | `prescription_items`, `invoice_items` | Planned (T1.5, T1.6) |
| ER modelling | specialization / ISA | `users` → `doctors` | Planned (T1.4) |
| ER modelling | M:N via junction | `consultation_diagnoses`, `prescription_items`, `lab_order_items` | Planned (T1.5, T1.6) |
| Normalization | FDs, anomalies, 1NF→BCNF, lossless join | `docs/NORMALIZATION.md`, `backend/db/demos/01_normalization.sql` | Planned (T1.2) |
| SQL queries | DDL with constraints (PK, FK, UNIQUE, CHECK, NOT NULL, DEFAULT, generated column) | `backend/db/migrations/001–003` | Planned |
| SQL queries | advanced constraint | `appointments_no_overlap_excl` (EXCLUDE USING gist) | Planned (T1.5) |
| SQL queries | user-defined range type + exclusion | `timerange` type, `doctor_schedules_no_overlap_excl` | Planned (T1.4) |
| Integrity | same-tenant composite foreign keys | `(clinic_id, x_id) → parent(clinic_id, id)` on every tenant child table | Planned (T1.4–T1.6) |
| Joins | inner, left, self/multi-table joins | `backend/db/queries/analytics/*.sql`, `patients/timeline.sql` | Planned (T2.4, T2.10) |
| Subqueries | correlated, EXISTS / NOT EXISTS, IN, scalar | `v_outstanding_invoices`, `queries/analytics/*` | Planned (T1.9, T2.10) |
| Set operations | UNION ALL, EXCEPT | `patients/timeline.sql`, normalization lossless check | Planned |
| Aggregation | GROUP BY, HAVING, FILTER, window functions (rank, lag) | `v_doctor_load`, `v_top_diagnoses`, revenue trend | Planned (T1.9) |
| Views | ordinary views | `v_*` in `006_views.sql` | Planned (T1.9) |
| Views | materialized view + concurrent refresh | `mv_monthly_clinic_stats` | Planned (T1.9) |
| Other | triggers | `004_triggers.sql`: audit, invoice_recalc, payment_apply, queue_notify, set_updated_at | Planned (T1.7) |
| Other | stored functions / procedures | `005_functions.sql`: book_appointment, set_appointment_status, discharge_patient, generate_opd_invoice | Planned (T1.8) |
| Other | transactions, ACID, rollback | `discharge_patient`, /dbms rollback demo | Planned (T1.8, T6.2) |
| Other | concurrency control, locking | `for update` in book_appointment, `skip locked` in call-next, race demo | Planned (T1.8, T2.6, T6.2) |
| Other | indexing + query optimization | `007_indexes.sql`, `docs/RESULTS.md` (EXPLAIN ANALYZE) | Planned (T1.11) |
| Other | security: roles, GRANT/REVOKE, least privilege | `backend/db/bootstrap.sql`: roles opdesk_owner / opdesk_app (NOBYPASSRLS) / opdesk_ai (read-only, 3s timeout), REVOKE on databases and public schema; table grants in migrations | Roles Done (T0.2); table grants Planned (T1.4+) |
| Other | Row-Level Security (multi-tenancy) | policies in every tenant migration | Planned (T1.4) |
| Other | full-text / fuzzy search | `pg_trgm` index on `patients.full_name` | Planned (T1.11) |
| Other | LISTEN / NOTIFY | `queue_notify` → SSE | Planned (T2.6) |
| Other | backup and recovery | `scripts/backup.ps1` (pg_dump / restore) | Planned (T8.3) |
| Frontend + backend | requirement | `frontend/`, `backend/` | Planned |
