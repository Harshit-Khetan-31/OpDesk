# Progress

**Last updated:** 2026-12-02 (T1.6 done; Day 1 of the deadline schedule complete)
**Current phase:** 1 Database
**Next:** T1.7, migration 004: triggers (Day 2). Day-by-day plan to the 13 Dec presentation: plan/PLAN.md "Deadline schedule" (D-008).

## Done
- Scaffold: CLAUDE.md, .claude (agents, commands, skills, hooks), plan, prompts (52 tasks), contracts v1 draft, docs (data model, API notes, coverage map), design tokens.
- **T0.1** Verify scaffold and tools: `scripts/check.ps1` printed CHECK PASSED (52 tasks all have prompts, guard scan 138 files clean). Versions recorded below. User confirmed `secrets/.env` exists; all 15 required keys were checked as set (names only, values not read).
- **T0.2** Roles and databases: `backend/db/bootstrap.sql` + `run-bootstrap.ps1` / `verify-roles.ps1` (passwords read from secrets/.env by the script, via psql `getenv`). User ran both; output: opdesk_owner, opdesk_app, opdesk_ai connect to `opdesk` and opdesk_owner to `opdesk_test`; opdesk_ai shows read_only=on, statement_timeout=3s; `create table` as opdesk_ai fails "cannot execute CREATE TABLE in a read-only transaction"; all three roles rolsuper=f, rolbypassrls=f; btree_gist 1.7, pg_trgm 1.6, pgcrypto 1.3 in both databases.
- **T0.3** Backend skeleton (Express 5.3 + TypeScript 6, ESM): `npm run dev` + `curl -i localhost:4000/health` → `200 {"ok":true,"db":"up","version":"0.1.0"}` with helmet headers and `X-Request-Id`; `npm test` 5/5 passed (health up, health 503 when the DB fails, 404 shape, bad JSON 400); typecheck and lint exit 0; `npm run build` emits dist/.
- **T0.4** Frontend skeleton (Next.js 16.4.6, React 19.3, Tailwind 4.3.3): `npm run dev` → `GET / 200` showing the swatch page; screenshots at 1440px and 390px checked (both palettes render, no horizontal overflow). Tailwind compile probe: `bg-blue-500`, `text-indigo-600`, `bg-zinc-100` → no CSS; `bg-clay` → `background-color: var(--clay)`. `npm run typecheck` (from a clean `.next`), `lint` and `build` exit 0.
- **T1.1** ER diagram finalized: `docs/assets/er-diagram.svg` rendered with mermaid-cli (system Chrome); a check found all 28 table names in the SVG and no syntax error; the preview image was inspected. DATA-MODEL.md gained §2a (cardinality + participation for every relationship) and §8 (16 design decisions). Fixes made in review: added the 3 missing entities (clinic_counters, audit_log, ai_query_log) and 7 missing relationships; same-clinic composite FKs; MRN from the locked counter (not a sequence); `visit_date` in the clinic's timezone with `unique (doctor_id, visit_date, token_no)`; removed the contradictory doctor_id/patient_id on consultations; `timerange` exclusion for overlapping schedules; emails lower-cased with a check (no citext); two `security definer` functions for signup and login (RLS blocks them otherwise).
- **T1.2** Normalization: `backend/db/demos/01_normalization.sql` (run with `backend/db/demos/run-demo.ps1` on opdesk_test, re-runnable) builds a 10-row register → 1NF → 2NF → 3NF/BCNF in a `demo` schema; output: 6 FD checks with 0 violations, `lab_code -> price` broken (CBC 300/350), lossy split 16 rows vs 10 (6 spurious), lossless rebuild `original_rows 10 | rebuilt_rows 10 | only_in_original 0 | only_in_rebuilt 0` (EXCEPT ALL both ways). `docs/NORMALIZATION.md` §0–9 filled with FDs, anomalies, example rows per step, BCNF table, deliberate copies, register→OPDesk mapping. check.ps1 passed.
- **T1.3** Migration runner: `npm run db:migrate [-- --test]`, `db:reset -- --test`, `db:seed` (stub, exits 1 until T1.10). Proof on opdesk_test with a temporary probe file: run 1 `1 applied, 0 already up to date`, run 2 `0 applied, 1 already up to date`; after editing it: "Migration 001_probe_t13.sql was edited after it was applied" + both checksums, exit 1; after reverting: 0 applied. Reset refused for `opdesk` when NODE_ENV=test. `tests/db/migrate.test.ts` 6 tests (order, idempotent, edited/missing/out-of-order files, rollback with line + SQLSTATE 42P01, bad names, own BEGIN, CRLF checksum); backend 11/11 passed; check.ps1 passed. Probe deleted, opdesk_test reset and left empty.
- **T1.4** Migration 001 (`001_core.sql`): 14 enums, `timerange`, `app_clinic_id()`/`app_user_id()`, 9 tables with named constraints, composite same-clinic FKs, ENABLE+FORCE RLS on all, grants to opdesk_app, `next_mrn()` + MRN trigger. Applied to opdesk_test and opdesk (`1 applied`); `\d+ patients` shows 7 checks, 3 unique keys, composite FK, the forced `patients_tenant` policy and both triggers. `tests/db/core.test.ts` (run as opdesk_app): MRNs OPD-000001/000002 in A and OPD-000001 in B; duplicate MRN in A → 23505 `patients_clinic_mrn_uniq`; bad phones → 23514 `patients_phone_chk`; A sees only A's rows, B's rows invisible, insert into B blocked (42501), update of B touches 0 rows; no context → 0 rows; cross-clinic department → 23503 `doctors_department_fk`; overlapping schedule → 23P01. Vitest now rebuilds opdesk_test from the migrations before every run (globalSetup). 23/23 tests passed.
- **T1.5** Migration 002 (`002_opd.sql`): appointments (exclusion with WHERE, token unique, time-order checks, 4 indexes), consultations (vitals checks, 1:1), icd_codes + medicines (global, read-only to the app), consultation_diagnoses (one-primary partial unique index), prescriptions, prescription_items (weak); RLS + grants. Applied to opdesk_test and opdesk. `tests/db/opd.test.ts` (opdesk_app): overlap → 23P01 `appointments_no_overlap_excl`; touching slots and another doctor allowed; overlapping a cancelled or no-show appointment allowed; reused token → 23505; second primary diagnosis → 23505 `consultation_diagnoses_one_primary_uniq`; second consultation per appointment rejected; bad frequency rejected; app cannot write catalogs (42501). Suite 34/34.
- **T1.6** Migration 003 (`003_lab_ipd_billing.sql`): lab_tests/orders/items (price_at_order), wards/beds/admissions (partial unique active-bed and active-patient indexes), invoices (arithmetic, num_nonnulls and issued checks, `next_invoice_no()` + trigger), invoice_items (generated `amount`), payments, notifications, audit_log, ai_query_log; RLS on all 12 via a DO loop; grants (payments, audit_log, ai_query_log insert-only). Applied to both DBs. `tests/db/lab-ipd-billing.test.ts`: second active admission on a bed → 23505 `admissions_bed_active_uniq`, bed free after discharge; 3 × 1200.50 → amount `3601.50`; writing `amount` → 428C9; total/discount checks; appointment+admission → `invoices_source_chk`; INV-yyyy-000001/000002; price_at_order 300 kept after catalog 350; app UPDATE/DELETE on audit_log → 42501 "permission denied for table audit_log"; payment update → 42501. Suite 45/45.
- Design direction v2 recorded (PLAN.md section, D-007, new task T3.0 before T3.1).

## In progress
_(nothing)_

## Known issues
- psql is not on PATH in the Claude Code bash shell; `_env.ps1` (Assert-Psql) now falls back to `D:\Postgres\bin` (T1.3), so the PowerShell DB scripts work there too.
- `git status` shows `scripts/check.sh` mode change 100755 to 100644 (Windows file system; no content change).
- `.gitignore` previously ignored `secrets/.env.example` (the `.env.*` rule); fixed with a `!secrets/.env.example` line after it. The template is untracked until the next commit.
- Postgres `postgres` superuser password was briefly set to a placeholder during install; user changed it (they reported done).
- Docker not installed: not needed, native PostgreSQL is used.
- Tests connect to `opdesk_test` as `opdesk_owner` (that is what `DATABASE_URL_TEST` holds). Fine for `/health`, but the table owner skips RLS unless `FORCE ROW LEVEL SECURITY` is set, so the RLS tests in T1.4/T2.1 must run as `opdesk_app` against the test DB or they prove nothing.
- npm 11 warns that esbuild's postinstall was not run (allow-scripts). tsx works anyway; if it ever fails with an esbuild error, run `npm approve-scripts esbuild` in backend/.
- T0.4: the whole-page Night shift toggle was not clicked by Claude (headless screenshots can't click); the dark tokens were checked through the always-dark right panel. The user should click "Night shift" once on http://localhost:3000.
- The frontend's ThemeToggle does not remember the choice yet (T3.3 adds that).
- The frontend uses TypeScript 5.9.3 (create-next-app default), the backend 6.0.3.
- The error handler in `app/app.ts` is minimal (404, bad JSON, 500). T2.1 replaces it with AppError + SQLSTATE mapping.

## Environment
- OS: Windows 11 Home (10.0.26300) - Node: v24.19.0 - npm: 11.17.0 - Git: 2.56.0.windows.4 - Claude Code: 2.1.280
- PostgreSQL: 17.12 native install at `D:\Postgres` (data in `D:\Postgres\data`), service `postgresql-x64-17` running; `psql` at `D:\Postgres\bin` (user PATH)
- Docker: not installed (not used) - Next.js: 16.4.6 - React: 19.3.0 - Tailwind: 4.3.3 - Express: 5.3.0 - TypeScript: 6.0.3 (backend), 5.9.3 (frontend)

## Handoff
**2026-11-29.** Phase 0 (T0.1–T0.4) committed and pushed. GitHub remote: `origin` = https://github.com/Harshit-Khetan-31/Open_Desk (private).

Next:
1. Phase 1: `/task T1.1` (ER diagram), then T1.3 (migration runner), T1.2 (normalization), T1.4 (first migration).
2. Open Claude Code in `D:\opdesk-scaffold\opdesk` (not the parent folder), otherwise the project's slash commands (/task, /checkpoint) are not found.

Reminders: PostgreSQL 17 runs as the Windows service `postgresql-x64-17` (auto-start) from `D:\Postgres`. Re-run `backend/db/verify-roles.ps1` any time to re-check the roles.
