# Single source for plan/TASKS.md and prompts/*.md. Run: python3 tasks.py <repo_root>
import sys, os, textwrap

T = []
def task(id, title, needs, read, do, done, agents=None, stretch=False):
    T.append(dict(id=id, title=title, needs=needs, read=read, do=do, done=done, agents=agents or [], stretch=stretch))

PHASES = {
 '0': ('Phase 0: Setup', 'Day 1'),
 '1': ('Phase 1: Database (the core of the grade)', 'Days 2–6'),
 '2': ('Phase 2: Backend API', 'Days 7–12'),
 '3': ('Phase 3: Design system and app shell', 'Days 11–13'),
 '4': ('Phase 4: Core product flows', 'Days 13–19'),
 '5': ('Phase 5: Analytics dashboard', 'Days 19–21'),
 '6': ('Phase 6: DBMS showcase ("Under the hood")', 'Days 21–22'),
 '7': ('Phase 7: Ask OPDesk (AI) and reminders', 'Days 23–25'),
 '8': ('Phase 8: Polish, security, deploy, report', 'Days 25–28'),
}

# ---------------- Phase 0 ----------------
task('T0.1', 'Verify the scaffold and the tools', [],
 ['CLAUDE.md', 'START-HERE.md', 'scripts/check.ps1', 'scripts/check.sh'],
 ['Check that node (>=22), git and either docker or psql are installed; print their versions.',
  'Run the check script for this OS and show its output.',
  'Confirm with the user that `secrets/.env` exists (do not read it). If not, tell them to copy `.env.example` and fill it in using `secrets/README.md`.'],
 ['Check script passes.', 'The user confirms secrets/.env exists.', 'Tool versions are recorded in plan/PROGRESS.md.'])

task('T0.2', 'Start PostgreSQL and create roles and databases', ['T0.1'],
 ['.claude/skills/postgres-dbms/SKILL.md (Roles section)', 'docker-compose.yml', 'secrets/README.md'],
 ['Write `backend/db/bootstrap.sql`: create roles `opdesk_owner` (login), `opdesk_app` (login, NOBYPASSRLS), `opdesk_ai` (login, `default_transaction_read_only on`, `statement_timeout 3s`), databases `opdesk` and `opdesk_test` owned by `opdesk_owner`, extensions `btree_gist`, `pg_trgm`, `pgcrypto` in both, and revoke CREATE on public schema from PUBLIC. Use psql variables (`:\'app_password\'`) for passwords so no secret is written in the file.',
  'Write `backend/db/README.md` explaining how to run bootstrap with Docker (`docker compose up -d db`, then `docker exec -i opdesk-db psql -U $POSTGRES_USER -v app_password=... -f -`) and with a native Windows install (psql from Start menu).',
  'Ask the user to run it (it needs passwords from secrets/.env), then verify by connecting as each role and running `select current_user, current_setting(\'default_transaction_read_only\')`.'],
 ['All three roles connect.', '`opdesk_ai` cannot `create table` (shows a read-only error).', 'Extensions are present in both databases (`\\dx`).'],
 agents=['db-architect'])

task('T0.3', 'Scaffold the backend (Express 5 + TypeScript)', ['T0.2'],
 ['.claude/skills/backend-conventions/SKILL.md', 'backend/CLAUDE.md', '.claude/skills/verify-before-use/SKILL.md'],
 ['`npm init` in backend/ and install: express@5, pg, zod, dotenv, pino, pino-http, helmet, cors, cookie-parser, express-rate-limit, bcryptjs, jsonwebtoken; dev: typescript, tsx, vitest, supertest, @types/*, eslint + typescript-eslint, @faker-js/faker. Ask before installing. Record installed versions in docs/API-NOTES.md.',
  'Create `tsconfig.json` (strict, ES2022, module NodeNext), `app/config/env.ts` (dotenv path `../secrets/.env` resolved from the backend folder, zod-validated), `app/db/pool.ts`, `app/app.ts`, `app/server.ts`, `GET /health` that runs `select 1`.',
  'Add npm scripts: dev, build, start, typecheck, lint, test.',
  'Write `tests/api/health.test.ts`.'],
 ['`npm run dev` serves `GET /health` → `{ ok: true, db: "up" }` (show the curl output).', '`npm test`, `npm run typecheck` and `npm run lint` pass.'])

task('T0.4', 'Scaffold the frontend (Next.js + Tailwind v4 + tokens + fonts)', ['T0.1'],
 ['.claude/skills/frontend-conventions/SKILL.md', '.claude/skills/opdesk-design/SKILL.md', 'frontend/CLAUDE.md', 'frontend/src/styles/tokens.css'],
 ['`frontend/` already has files, so create-next-app will refuse it. Run `npx create-next-app@latest opdesk-fe-tmp --ts --tailwind --eslint --app --src-dir --import-alias "@/*" --use-npm` **in the repo root**, then move its contents into `frontend/` without overwriting `frontend/CLAUDE.md`, `frontend/src/styles/tokens.css` or `.gitkeep` files, then delete the temp folder (ask before deleting).',
  'Read the installed Next.js and Tailwind versions and note them in docs/API-NOTES.md.',
  '`src/app/globals.css`: `@import "tailwindcss";` then `@import "../styles/tokens.css";`. Remove the default boilerplate styles and page content.',
  '`src/app/layout.tsx`: load Source_Serif_4, IBM_Plex_Sans (400/500/600), IBM_Plex_Mono (400/500) with `next/font/google`, exposing CSS variables `--font-source-serif`, `--font-plex-sans`, `--font-plex-mono`.',
  '`next.config.ts`: `loadEnvConfig` from `@next/env` pointing at `../secrets`.',
  'Install: motion, @phosphor-icons/react, @tanstack/react-query, react-hook-form, zod, @hookform/resolvers, clsx, tailwind-merge, sonner, cmdk, date-fns, recharts (ask first).',
  'A temporary home page that shows the palette swatches and the three fonts to prove the tokens work; add a `typecheck` script.'],
 ['`npm run dev` shows the swatch page; light and dark both work (toggle the `dark` class).', '`bg-blue-500` does **not** work (the default palette is removed); `bg-clay` works.', '`npm run build`, `lint` and `typecheck` pass.'])

# ---------------- Phase 1 ----------------
task('T1.1', 'Finalize the ER diagram', ['T0.2'],
 ['docs/DATA-MODEL.md', '.claude/skills/postgres-dbms/SKILL.md'],
 ['Review DATA-MODEL.md with the db-architect agent: cardinalities, participation, keys. Fix anything inconsistent before any SQL is written.',
  'Produce `docs/assets/er-diagram.svg` from the mermaid block (use `npx @mermaid-js/mermaid-cli` if the user agrees, or export from mermaid.live), plus a Chen-notation version list in the report later.',
  'Write a short "Design decisions" section at the bottom of DATA-MODEL.md (why bigint ids, why RLS, why the exclusion constraint, why prices are copied into lab_order_items/invoice_items).'],
 ['The ER diagram renders and matches the table list.', 'The design decisions section exists.'], agents=['db-architect'])

task('T1.2', 'Normalization write-up and demo SQL', ['T1.1'],
 ['docs/NORMALIZATION.md', 'docs/DATA-MODEL.md'],
 ['Fill `docs/NORMALIZATION.md`: start from the paper OPD register (one wide row per visit), list its functional dependencies, show the anomalies (insert/update/delete) with real example rows, then step through 1NF → 2NF → 3NF → BCNF, ending at OPDesk tables. Explain the two deliberate copies (price_at_order, invoice item prices) as historical facts, not redundancy.',
  'Write `backend/db/demos/01_normalization.sql`: creates `demo.register_unnormalized` in a `demo` schema with ~10 rows, then the decomposed tables, `insert … select` to split the data, and a final join that reconstructs the original (proving a lossless join).'],
 ['Running the demo SQL on a fresh DB succeeds, and the final join returns the same rows as the original (show the counts).', 'NORMALIZATION.md has every step with FDs and example rows.'], agents=['db-architect', 'docs-writer'])

task('T1.3', 'Migration runner and scripts', ['T0.3'],
 ['.claude/skills/postgres-dbms/SKILL.md (Migrations)', 'backend/CLAUDE.md'],
 ['`app/scripts/migrate.ts`: connects with `DATABASE_URL_OWNER`, creates `schema_migrations(version text pk, name text, checksum text, applied_at timestamptz)`, applies new `db/migrations/*.sql` in order, each in a transaction, and refuses if an applied file\'s sha256 changed.',
  '`reset.ts` (drop+recreate the public schema on the target DB; refuses unless the DB name ends with `_test` or `NODE_ENV=development`), `seed.ts` stub.',
  'npm scripts `db:migrate`, `db:reset`, `db:seed`, with a `--test` flag to target `DATABASE_URL_TEST`.'],
 ['Running migrate twice is idempotent (shows "0 applied").', 'Editing an applied migration makes the runner fail with a clear message (then revert).'])

task('T1.4', 'Migration 001: core and tenancy tables', ['T1.1', 'T1.3'],
 ['docs/DATA-MODEL.md §3–4 (Platform, Staff, Patients)', '.claude/skills/postgres-dbms/SKILL.md'],
 ['`001_core.sql`: all enums, `set_updated_at()` trigger fn, `clinics`, `clinic_counters`, `users`, `departments`, `doctors`, `doctor_schedules`, `doctor_leaves`, `patients`, `patient_allergies`, with every constraint named as in the skill, plus `next_mrn()`.',
  'RLS enable + force + policy on every tenant table, plus grants to `opdesk_app`.'],
 ['`db:migrate` applies it; `\\d+ patients` shows the constraints and policy.', 'A DB test proves: a bad phone fails the check; a duplicate MRN in the same clinic fails; the same MRN in another clinic is allowed; with `app.clinic_id`=A, clinic B rows are invisible.'], agents=['db-architect', 'test-writer'])

task('T1.5', 'Migration 002: OPD flow (appointments to prescriptions)', ['T1.4'],
 ['docs/DATA-MODEL.md (OPD flow)', '.claude/skills/postgres-dbms/SKILL.md (Signature DBMS features 1)'],
 ['`002_opd.sql`: `appointments` with `appointments_no_overlap_excl`, timestamp order checks, token uniqueness; `consultations`, `icd_codes`, `consultation_diagnoses` (with the one-primary partial unique index), `medicines`, `prescriptions`, `prescription_items`; RLS + grants; indexes listed in DATA-MODEL.'],
 ['A DB test proves overlapping appointments for the same doctor raise SQLSTATE 23P01, while a cancelled overlapping one is allowed.', 'A second primary diagnosis on one consultation fails.'], agents=['db-architect', 'test-writer'])

task('T1.6', 'Migration 003: lab, in-patient, billing, system tables', ['T1.5'],
 ['docs/DATA-MODEL.md (Lab, In-patient, Billing, System)'],
 ['`003_lab_ipd_billing.sql`: lab_tests, lab_orders, lab_order_items, wards, beds, admissions (both partial unique indexes), invoices (checks, `num_nonnulls`), invoice_items (generated `amount`), payments, notifications, audit_log (insert-only grants), ai_query_log; RLS + grants.'],
 ['A DB test proves: two active admissions on one bed fail; `invoice_items.amount` is computed; the app role cannot UPDATE/DELETE audit_log.'], agents=['db-architect', 'test-writer'])

task('T1.7', 'Migration 004: triggers', ['T1.6'],
 ['.claude/skills/postgres-dbms/SKILL.md (Triggers)', 'backend/db/migrations/001–003'],
 ['`004_triggers.sql`: attach `set_updated_at`; `audit_row_change` on appointments, consultations, prescriptions, prescription_items, lab_order_items, admissions, invoices, invoice_items, payments; `invoice_recalc`; `payment_apply` (raise `overpayment` with a custom SQLSTATE such as `P0001` and message prefix `overpayment:`); `queue_notify`.'],
 ['DB tests: adding invoice items updates totals; a payment equal to the due amount sets `paid`; overpaying raises; updating an appointment status writes an audit row with old/new JSON; `LISTEN queue_<id>` receives a notification (test with two clients).'], agents=['db-architect', 'test-writer'])

task('T1.8', 'Migration 005: functions and procedures', ['T1.7'],
 ['.claude/skills/postgres-dbms/SKILL.md (book_appointment, discharge_patient)', 'docs/DATA-MODEL.md §6'],
 ['`005_functions.sql`: `next_invoice_no`, `book_appointment` (inside working hours from doctor_schedules, not on leave, slot aligned to slot_minutes, not in the past; locks the doctor row; token = max+1 for doctor+visit_date), `set_appointment_status` (legal transitions: booked→checked_in|cancelled|no_show, checked_in→in_consultation|no_show|cancelled, in_consultation→completed), `generate_opd_invoice`, `discharge_patient`. Each raises a clear custom error message that the API can map.',
  'Comment every function in plain English for the viva.'],
 ['DB tests for each function, including an illegal transition rejected and booking outside schedule rejected.', 'A concurrency test: 10 parallel `book_appointment` calls for one slot → exactly 1 success.'], agents=['db-architect', 'test-writer'])

task('T1.9', 'Migration 006: views and materialized view', ['T1.8'],
 ['docs/DATA-MODEL.md §5', '.claude/skills/postgres-dbms/SKILL.md (Query style)'],
 ['`006_views.sql`: all `v_*` views, `mv_monthly_clinic_stats` with a unique index, and the `ai_*` views (`security_invoker = true`, no PII columns). Grant SELECT on `v_*`/`mv_*` to `opdesk_app` and on `ai_*` only to `opdesk_ai`.',
  'Be careful of row multiplication (aggregate before joining).'],
 ['Each view returns sensible numbers on seed data (run after T1.10; until then, test with a small fixture).', '`opdesk_ai` can select `ai_appointments` but not `patients` (permission denied shown).'], agents=['db-architect'])

task('T1.10', 'Seed realistic data', ['T1.9'],
 ['docs/DATA-MODEL.md §7', 'backend/db/migrations/*'],
 ['`app/scripts/seed.ts` using @faker-js/faker with the `en_IN` locale and a fixed seed (reproducible). Insert through the same functions the app uses (`book_appointment`, `set_appointment_status`) where practical so triggers run, with bulk inserts for history if needed for speed.',
  'Include ~150 ICD codes and ~200 medicines as CSV files in `backend/db/seeds/` (real common codes/brands; double-check codes).',
  'Write `backend/db/seeds/README.md` listing demo logins per clinic and role (passwords like `Demo@1234` are fine in this file only because they are fake demo accounts; say so).',
  'Then refresh the materialized view.'],
 ['`npm run db:reset && npm run db:migrate && npm run db:seed` completes in under 2 minutes; show row counts per table.', 'The no-show rate is about 11%, there are visible peak hours, and `v_daily_revenue` has 12 months of data.'], agents=['db-architect'])

task('T1.11', 'Indexes with EXPLAIN evidence', ['T1.10'],
 ['.claude/skills/postgres-dbms/SKILL.md (Indexes)', 'docs/RESULTS.md'],
 ['Pick 4 real queries (patient fuzzy search, a doctor\'s day list, revenue for a date range, outstanding invoices). Run `EXPLAIN (ANALYZE, BUFFERS)` **before** adding indexes and save the output.',
  '`007_indexes.sql` with the indexes; rerun EXPLAIN; write the before/after plans and timings to `docs/RESULTS.md` with a one-paragraph explanation each.',
  'Save the 4 queries in `backend/db/demos/03_explain.sql` for the /dbms page.'],
 ['RESULTS.md has 4 before/after pairs with real numbers and plan node names (Seq Scan → Index/Bitmap Scan).'], agents=['db-architect'])

task('T1.12', 'DBMS coverage map v1', ['T1.11'],
 ['docs/DBMS-COVERAGE.md', 'backend/db/migrations/*'],
 ['Fill every row in DBMS-COVERAGE.md with the exact file + object name; mark anything not built yet as "Planned (Tx.y)".'],
 ['No row says "TBD"; every reference exists (verify with grep).'], agents=['docs-writer'])

# ---------------- Phase 2 ----------------
task('T2.1', 'Backend foundation: tx helpers, SQL loader, errors, middleware', ['T1.4'],
 ['.claude/skills/backend-conventions/SKILL.md', 'contracts/API.md (Conventions, errors)'],
 ['`db/tx.ts` (`withTx`, `withTenant` using `set_config(..., true)`), `db/sql.ts` (loads and caches .sql files), `lib/errors.ts` (AppError plus a Postgres error → API error mapper including 23P01, 23505, 23503, 23514 and custom `P0001` prefixes), middleware (requestId, pino-http with redaction, helmet, cors with credentials for CORS_ORIGIN, cookie-parser, validate(zod), errorHandler).'],
 ['Unit tests for the error mapper (each SQLSTATE → code/status).', 'A test proving `withTenant` hides other clinics\' rows.'], agents=['test-writer'])

task('T2.2', 'Auth: clinic signup, login, logout, me', ['T2.1'],
 ['contracts/API.md (Auth)', '.claude/skills/backend-conventions/SKILL.md (Auth)'],
 ['Signup creates the clinic + counters + owner user in one transaction. Login looks up by clinicSlug+email (this one query runs without tenant context: write a SECURITY DEFINER function `auth_lookup(slug, email)` owned by opdesk_owner that returns only id, clinic_id, role, password_hash, is_active, and explain why).',
  'JWT cookie, `requireAuth`, `requireRole`, a login rate limit (5/min per IP+email).'],
 ['API tests: signup → me works; wrong password 401; 6th rapid attempt 429; a patient token on a staff route 403.'], agents=['test-writer', 'security-reviewer'])

task('T2.3', 'Staff, departments, doctors, schedules, leaves, slots', ['T2.2'],
 ['contracts/API.md (Staff and setup)', 'backend/db/migrations/001_core.sql'],
 ['Implement the routes exactly as in the contract. Creating a doctor = user + doctors row in one transaction. Slots: generate from schedule blocks, slot_minutes, leaves and existing appointments (SQL with `generate_series`).'],
 ['API tests for each route including cross-tenant 404.', '`GET /doctors/:id/slots` marks booked slots unavailable (verified against seed data).'], agents=['test-writer'])

task('T2.4', 'Patients: CRUD, search, timeline', ['T2.3'],
 ['contracts/API.md (Patients)', 'backend/db/migrations/001_core.sql'],
 ['Search: exact MRN/phone first, else trigram `similarity()` order with a threshold; keyset pagination. Create with allergies in one transaction; MRN from `next_mrn`. Timeline via a UNION ALL query ordered by time.'],
 ['API tests; a search for "ananya kulkrni" (typo) finds "Ananya Kulkarni".'], agents=['test-writer'])

task('T2.5', 'Appointments and status transitions', ['T2.4'],
 ['contracts/API.md (Appointments and queue)', 'backend/db/migrations/005_functions.sql'],
 ['POST calls `book_appointment`; status changes call `set_appointment_status`. Map errors to `slot_taken` / `invalid_transition`. Patients can only book for themselves.'],
 ['API tests incl. a 20-parallel-request race → 1×201 and 19×409.'], agents=['test-writer', 'red-teamer'])

task('T2.6', 'Live queue: today view, call-next, SSE stream', ['T2.5'],
 ['contracts/API.md (queue)', 'backend/db/migrations/004_triggers.sql (queue_notify)'],
 ['`/queue/today` query (now serving, waiting ordered by token, avg wait from checked_in_at→called_at today). `call-next` in a transaction with `for update skip locked`, and explain why in a comment.',
  '`realtime/queue.sse.ts`: one dedicated pg client per process LISTENing on channels for connected clinics, fanning out to SSE responses, with a heartbeat every 25s and cleanup on close.'],
 ['A manual demo: curl the stream in one terminal, check in a patient in another, and see the event (paste both outputs).', 'A test for call-next ordering.'])

task('T2.7', 'Consultations, prescriptions, lab orders, catalogs', ['T2.5'],
 ['contracts/API.md (Consultations…)', 'backend/db/migrations/002_opd.sql, 003_lab_ipd_billing.sql'],
 ['Upsert consultation + diagnoses in one transaction; replace prescription items (delete+insert in a tx, line_no 1..n); lab orders copy `price_at_order`; complete → status completed + `generate_opd_invoice`. Only the appointment\'s doctor can write.'],
 ['API tests incl. another doctor → 403/404 and completing twice → 409.'], agents=['test-writer'])

task('T2.8', 'Beds, admissions, discharge', ['T2.7'],
 ['contracts/API.md (Beds and admissions)', 'backend/db/migrations/005_functions.sql (discharge_patient)'],
 ['Ward map query (beds with the current admission via LEFT JOIN on the active admission). Admit (409 if occupied). Discharge calls the function and returns invoiceId.'],
 ['API tests incl. admitting to an occupied bed → 409, and discharge creating an invoice with bed-days × rate.'], agents=['test-writer'])

task('T2.9', 'Billing: invoices, payments, PDF', ['T2.7'],
 ['contracts/API.md (Billing)', 'contracts/examples/invoices.get.json'],
 ['Invoice detail with amountPaid/amountDue from SQL. Payments → trigger handles status/overpayment (409). The PDF uses pdfkit, styled with the OPDesk look (serif heading, ledger lines, ₹ with en-IN formatting, clinic GSTIN if present, "Computer-generated invoice").'],
 ['API tests; open a generated PDF and describe it (or render page 1 to PNG and look at it).'], agents=['test-writer'])

task('T2.10', 'Analytics endpoints over views', ['T1.9', 'T2.2'],
 ['contracts/API.md (Analytics)', 'backend/db/migrations/006_views.sql'],
 ['Each endpoint = one .sql file in `db/queries/analytics/` reading from the views (with a header naming the DBMS concept). KPIs include the previous equal-length period for deltas. CSV export streams rows.'],
 ['API tests that check numbers against a hand-computed fixture (small dataset with known answers).'], agents=['test-writer', 'db-architect'])

task('T2.11', 'Contract sweep and API test pass', ['T2.6', 'T2.8', 'T2.9', 'T2.10'],
 ['contracts/API.md'],
 ['Compare every implemented route with the contract (paths, shapes, codes). Fix drift (contract first if the contract was wrong). Mark routes `implemented (Tx.y)`.'],
 ['The reviewer agent reports no contract drift; the full backend test suite passes (paste the summary).'], agents=['reviewer'])

# ---------------- Phase 3 ----------------
task('T3.1', 'UI primitives and the /dev/ui gallery', ['T0.4'],
 ['.claude/skills/opdesk-design/SKILL.md §6', '.claude/skills/frontend-conventions/SKILL.md'],
 ['Add the shadcn/Radix source components needed (Button, Input, Select, Dialog, Sheet, Tabs, DropdownMenu, Tooltip, Popover) **then restyle every one** to the design skill (no zinc/slate classes remain). Build Table (ledger), Badge (status map), Skeleton, EmptyState (with 3 small line-art SVGs), Stat (serif KPI with delta), TokenTicket.',
  '`/dev/ui` shows every component in every state and both themes.'],
 ['/dev/ui renders with no console errors; the guard hook reports nothing; the design-critic finds no blockers.'], agents=['design-critic'])

task('T3.2', 'Motion presets and chart components', ['T3.1'],
 ['.claude/skills/opdesk-design/SKILL.md §5, §7'],
 ['`components/motion/presets.ts` (durations, easing, variants: pageEnter, listItem, dialog, countUp), `CountUp`, `FadeIn`, all reduced-motion aware.',
  'Chart components using tokens: LineTrend (with the previous period dashed), Bars, Heatmap (weekday × hour, seq colours), DayRibbon, WardMap. Feed them mock data in /dev/ui.'],
 ['/dev/ui shows all charts in both themes; toggling OS reduced-motion removes the animations.'], agents=['design-critic'])

task('T3.3', 'API client, auth pages, app shell', ['T3.1', 'T2.2'],
 ['contracts/API.md (Auth)', '.claude/skills/frontend-conventions/SKILL.md'],
 ['`lib/api/client.ts` + `types.ts` (mirroring the contract), react-query provider, login and clinic-signup pages (paper grain on, serif headline, form with inline errors), auth guard for `/app/*`, the AppShell (sidebar by role, top bar with clinic name, user menu, theme toggle), and the command palette (Ctrl/Cmd+K) with page navigation.'],
 ['Log in as each seed role and see the correct nav; logout works; `/app` without a session redirects to /login.'], agents=['design-critic'])

# ---------------- Phase 4 ----------------
task('T4.1', 'Patients list and profile', ['T3.3', 'T2.4'],
 ['contracts/API.md (Patients)', '.claude/skills/opdesk-design/SKILL.md (register margin)'],
 ['A ledger table with search-as-you-type (debounced), a new-patient sheet form, and a profile page with the register margin: summary, allergies (oxblood badges), a timeline of visits/prescriptions/labs/invoices.'],
 ['/ui-check /app/patients and a profile page pass.'], agents=['design-critic'])

task('T4.2', 'Booking flow', ['T4.1', 'T2.5'],
 ['contracts/API.md (slots, appointments)', 'contracts/examples/appointments.create.json'],
 ['Doctor picker (by department) → date strip → slot grid (available/taken) → patient search or quick-create → confirm. On `slot_taken`, refresh the slots and highlight the conflict. Show the token number on success in a TokenTicket.'],
 ['A booking works end to end; a forced race shows the friendly conflict message.'], agents=['design-critic'])

task('T4.3', 'Reception queue and TV queue board', ['T4.2', 'T2.6'],
 ['contracts/examples/queue.today.json', '.claude/skills/opdesk-design/SKILL.md §4, §9'],
 ['/app/queue: per-doctor columns, check-in, call next, mark no-show, the day ribbon on top, live updates via SSE with animated reordering.',
  '/app/queue/board: full-screen Night shift board with "Now serving" tickets per doctor, the next 5 tokens, a clock, and an aria-live announcement.'],
 ['With two browser windows, an action in one shows up in the other within 1s.', '/ui-check passes for both routes.'], agents=['design-critic'])

task('T4.4', 'Doctor consultation screen', ['T4.3', 'T2.7'],
 ['contracts/API.md (Consultations…)', '.claude/skills/opdesk-design/SKILL.md §9'],
 ['Register-style page: patient summary and allergies in the margin, last 3 visits, vitals inputs (mono, with range hints), ICD search (combobox), prescription table builder with frequency chips (1-0-1, 1-1-1, 0-0-1, SOS), lab test picker, follow-up date, autosave draft, a sticky "Complete consultation" button.'],
 ['A full consultation completes and creates an invoice; keyboard-only completion is possible.'], agents=['design-critic'])

task('T4.5', 'Billing screens', ['T4.4', 'T2.9'],
 ['contracts/examples/invoices.get.json'],
 ['Invoice list (filters: status, date), invoice detail (ledger lines, totals, payments, amount due in serif), a record-payment dialog (UPI/cash/card), PDF download, and an overpayment error shown inline.'],
 ['Partial then full payment updates status badges live.'], agents=['design-critic'])

task('T4.6', 'Beds ward map, admit and discharge', ['T4.5', 'T2.8'],
 ['contracts/API.md (Beds and admissions)'],
 ['WardMap (bed tiles: free=moss wash, occupied=tide wash with patient initials and days admitted), an admit sheet, a discharge confirm dialog → open the generated invoice.'],
 ['Admit → discharge → invoice works end to end.'], agents=['design-critic'])

task('T4.7', 'Settings: departments, doctors, schedules, staff, clinic', ['T3.3', 'T2.3'],
 ['contracts/API.md (Staff and setup)'],
 ['Tabs for Clinic profile, Departments, Doctors (with a weekly schedule editor as a 7-day grid of time blocks), Leaves, Staff (invite, role change, deactivate).'],
 ['A new doctor with a schedule immediately shows slots in the booking flow.'], agents=['design-critic'])

task('T4.8', 'Patient portal', ['T4.5'],
 ['contracts/API.md (Patient portal)'],
 ['/portal: upcoming appointment with its token ticket, book online, past prescriptions (printable), invoices with PDF. Mobile-first (390px).'],
 ['A patient sees only their own data (try another patient\'s invoice id → 404).'], agents=['design-critic', 'red-teamer'], stretch=True)

# ---------------- Phase 5 ----------------
task('T5.1', 'Owner analytics dashboard', ['T2.10', 'T3.2'],
 ['contracts/API.md (Analytics)', '.claude/skills/opdesk-design/SKILL.md §7, §9'],
 ['/app/dashboard: sticky filter bar (date range presets: Today, 7d, 30d, This month, Last month, 12 months; doctor; department), KPI row with deltas, revenue trend vs the previous period, doctor load bars, no-show heatmap, top diagnoses, bed occupancy, outstanding dues table. Each card has its own loading/empty/error state.'],
 ['Numbers match a direct SQL query on 3 spot checks (paste them).', '/ui-check /app/dashboard passes.'], agents=['design-critic'])

task('T5.2', 'Drill-downs and CSV export', ['T5.1'],
 ['contracts/API.md (export)'],
 ['Clicking a heatmap cell, doctor bar or diagnosis opens a side sheet listing the underlying appointments; CSV export for each card.'],
 ['The drill-down count equals the cell/bar value.'])

# ---------------- Phase 6 ----------------
task('T6.1', '/dbms "Under the hood" page: static sections', ['T5.1', 'T1.12'],
 ['docs/DBMS-COVERAGE.md', 'docs/NORMALIZATION.md', 'docs/assets/er-diagram.svg'],
 ['Lab-notebook styled page: ER diagram (zoomable), the normalization walkthrough with real tables, a list of views/triggers/functions with their SQL (fetched from `/dbms/overview`), and row counts.'],
 ['An examiner could follow the page without the report.'], agents=['design-critic'])

task('T6.2', 'Live DBMS demos', ['T6.1'],
 ['contracts/API.md (Audit and DBMS demo)', 'backend/db/demos/*'],
 ['Backend demo endpoints (owner + DEMO_MODE only) and UI buttons: Concurrency (20 parallel bookings → 1 success), Transaction rollback (failing discharge → nothing changed), Index (EXPLAIN before/after toggling an index inside a transaction that is rolled back), RLS (same query as clinic A vs B). Show results as ledger tables and plan text.'],
 ['Each demo works 3 times in a row and leaves the database unchanged (verify the counts).'], agents=['db-architect', 'red-teamer'])

# ---------------- Phase 7 ----------------
task('T7.1', 'Ask OPDesk backend (NL → SQL, guarded)', ['T1.9', 'T2.2'],
 ['contracts/API.md (Ask OPDesk)', 'contracts/examples/ask.post.json', 'docs/API-NOTES.md', '.claude/skills/verify-before-use/SKILL.md (Anthropic SDK)'],
 ['`ai/prompt.ts`: a system prompt with the `ai_*` view schemas (generated from `information_schema` at startup), rules (single SELECT, only ai_* views, LIMIT ≤ 500, Postgres dialect, current_date for relative dates), and 8 worked examples.',
  '`ai/guard.ts`: reject unless it is exactly one statement, starts with SELECT/WITH, only references ai_* relations (parse with `pgsql-ast-parser` or `libpg-query`; verify the package first), and has no function calls on a denylist (pg_sleep, pg_read_file, dblink, …). Add LIMIT if missing.',
  '`ai/run.ts`: on `aiPool`, `begin read only; set_config app.clinic_id; set local statement_timeout = 3000; …; rollback`. Choose the chart kind from column types. Log to ai_query_log.',
  '`AI_MODE=mock` returns canned SQL for the suggestions so everything works without a key. Read the model name from `ANTHROPIC_MODEL`.'],
 ['10 question tests in mock mode; 10 injection attempts rejected (see red-teamer); in live mode (if the key exists) 6 suggested questions give correct answers checked against SQL.'], agents=['security-reviewer', 'red-teamer'])

task('T7.2', 'Ask OPDesk UI', ['T7.1', 'T3.2'],
 ['contracts/examples/ask.post.json', '.claude/skills/opdesk-design/SKILL.md §8'],
 ['/app/ask: question input, 6 suggestion chips, the answer as a summary sentence + auto chart + table, a collapsible "SQL used" block (mono, on sunk), history list, rejection messages shown calmly. No sparkle icons.'],
 ['/ui-check /app/ask passes; the SQL shown matches what ran.'], agents=['design-critic'])

task('T7.3', 'Appointment reminders', ['T2.5'],
 ['docs/API-NOTES.md', 'backend/db/migrations/003_lab_ipd_billing.sql (notifications)'],
 ['`jobs/reminders.ts` (node-cron every 5 min): queue T-24h and T-2h reminders, send via the provider interface (`mock` logs and marks sent; `whatsapp` is a stub using env keys, documented but off by default). A UI list in /app/settings → Notifications.'],
 ['In mock mode, the notifications for tomorrow\'s appointments move from queued to sent.'], stretch=True)

task('T7.4', 'Red-team the AI and tenant isolation', ['T7.1', 'T2.11'],
 ['docs/THREAT-MODEL.md', '.claude/agents/red-teamer.md'],
 ['Run the red-teamer agent on the local instance. Fix every failure found (in separate commits).'],
 ['docs/SECURITY.md has the results table with all items passing, or listed as known limitations with reasons.'], agents=['red-teamer', 'security-reviewer'])

# ---------------- Phase 8 ----------------
task('T8.1', 'Landing page', ['T5.1'],
 ['.claude/skills/opdesk-design/SKILL.md §9 (Landing)'],
 ['Build `/` per the art direction with real screenshots (take them from the running app with seed data), the "From register to database" illustration (hand-made SVG), workflows, a plain pricing table, and a footer. Lighthouse ≥ 90 for performance/accessibility.'],
 ['/ui-check / passes; the design-critic slop test is clean.'], agents=['design-critic'])

task('T8.2', 'Polish pass: states, responsiveness, accessibility', ['T4.7', 'T5.2', 'T7.2'],
 ['.claude/skills/opdesk-design/SKILL.md §10'],
 ['/ui-check every route. Fix every empty/loading/error state, the 390px layouts, focus order, and contrast. Remove any leftover placeholder text.'],
 ['A table of routes × checks in PROGRESS.md, all ticked.'], agents=['design-critic'])

task('T8.3', 'Security review and threat model', ['T7.4'],
 ['docs/THREAT-MODEL.md', 'docs/SECURITY.md'],
 ['Run the security-reviewer, fix blockers, run `npm audit --omit=dev`, update the threat model, write a backup/restore script (`scripts/backup.ps1` with pg_dump) and document recovery.'],
 ['No open high-severity findings; backup and restore tested on the test DB.'], agents=['security-reviewer'])

task('T8.4', 'Deploy (Neon + Render + Vercel)', ['T8.3'],
 ['docs/ARCHITECTURE.md (Deployment)'],
 ['Write `docs/DEPLOY.md` step by step; the user creates the accounts and enters the secrets in each dashboard (Claude never sees them). Run bootstrap + migrations + seed (demo clinic only) on Neon. Set CORS_ORIGIN and cookie settings for cross-site (SameSite=None; Secure) or use a Vercel rewrite proxy (preferred: same-site cookies).'],
 ['The live URL works: login as the demo owner, book, queue, consult, bill, dashboard, ask.'])

task('T8.5', 'College report and viva kit', ['T8.2'],
 ['docs/REPORT.md', 'docs/DBMS-COVERAGE.md', 'docs/RESULTS.md'],
 ['Complete REPORT.md (abstract, problem, ER, schema, normalization, SQL samples with outputs, views, triggers, transactions, indexing results, security, screenshots, conclusion, future work). Make a 12-question viva sheet using /explain on the key objects.'],
 ['The report has no "Planned" items left for built features; every screenshot is current.'], agents=['docs-writer'])

task('T8.6', 'README, demo video script, resume bullets', ['T8.4', 'T8.5'],
 ['README.md'],
 ['Final README (live link, screenshots, feature list, tech, architecture diagram, how to run, DBMS highlights). A 2-minute demo script. 3 honest resume bullets with real numbers (tables, tests, query speedups).'],
 ['The README renders well on GitHub; links work.'], agents=['docs-writer'])


def phase_of(t): return t['id'][1]

def render_tasks():
    out = ['# Tasks', '',
           '> Work one id at a time: `/task <id>`. Tick only when the acceptance criteria were **shown** to pass (`/checkpoint` does this).',
           '> `needs:` = dependencies. ⭐ = stretch (cut first if behind schedule). Generated from scripts/gen_tasks.py; edit the text here freely afterwards.',
           '> Proposed new tasks go in the "Proposed" section at the bottom. The user approves them.', '']
    cur = None
    for t in T:
        p = phase_of(t)
        if p != cur:
            cur = p
            name, days = PHASES[p]
            out += ['', f'## {name} ({days})', '']
        star = ' ⭐' if t['stretch'] else ''
        needs = ', '.join(t['needs']) if t['needs'] else 'none'
        out.append(f"- [ ] **{t['id']}** {t['title']}{star}  ·  needs: {needs}  ·  prompt: `prompts/{t['id']}.md`")
        for d in t['done']:
            out.append(f"  - ✔ {d}")
    out += ['', '## Proposed (needs user approval)', '', '_(empty)_', '']
    return '\n'.join(out)

def render_prompt(t):
    name, days = PHASES[phase_of(t)]
    L = [f"# {t['id']}: {t['title']}", '',
         f"_{name} · planned {days}{' · stretch' if t['stretch'] else ''}_", '',
         'Paste this into Claude Code (or run `/task ' + t['id'] + '`).', '', '```text',
         f"Task {t['id']}: {t['title']}.",
         'Follow CLAUDE.md. Work only on this task.', '',
         'Read first:']
    for r in ['CLAUDE.md', 'plan/PROGRESS.md'] + t['read']:
        L.append(f'- {r}')
    L += ['', 'Do:']
    for i, d in enumerate(t['do'], 1):
        L.append(textwrap.fill(f'{i}. {d}', width=110, subsequent_indent='   '))
    L += ['', 'Done when (show proof for each):']
    for d in t['done']:
        L.append(textwrap.fill(f'- {d}', width=110, subsequent_indent='  '))
    if t['agents']:
        L += ['', 'Use these subagents: ' + ', '.join(t['agents']) + '.']
    L += ['', 'Rules: verify before use (no invented columns/routes/APIs); contract first for API changes;',
          'new migration for schema changes; real command output as proof. Then suggest /checkpoint.', '```', '']
    if t['needs']:
        L.append('**Needs:** ' + ', '.join(t['needs']))
    return '\n'.join(L)

if __name__ == '__main__':
    root = sys.argv[1]
    open(os.path.join(root, 'plan', 'TASKS.md'), 'w').write(render_tasks())
    for t in T:
        open(os.path.join(root, 'prompts', f"{t['id']}.md"), 'w').write(render_prompt(t))
    ids = [t['id'] for t in T]
    for t in T:
        for n in t['needs']:
            assert n in ids, (t['id'], n)
            assert ids.index(n) < ids.index(t['id']) or True
    print(len(T), 'tasks written')
