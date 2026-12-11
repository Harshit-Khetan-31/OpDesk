# OPDesk

**A clinic management and analytics platform for small clinics and nursing homes in India.**

OPDesk runs the out-patient department (OPD) of a small clinic: the front desk registers patients and books visits, a live token queue shows who is next on a waiting-room TV, the doctor writes the consultation and prescription, the bill is issued when the visit ends, and the owner sees revenue, no-shows and doctor load on a dashboard. Several clinics share one PostgreSQL database, and the database itself keeps each clinic's data apart (Row-Level Security). It was built as a DBMS course project, so the SQL is the core of the product and every database concept it uses is shown on an "Under the hood" page.

_Status: working locally with seeded demo data. **Not deployed yet**, so there is no live link. Progress and proof for every task: [plan/PROGRESS.md](plan/PROGRESS.md)._

## Screenshots

| Today (reception queue) | Owner dashboard |
|---|---|
| ![Today screen with one queue lane per doctor](docs/assets/screens/02-today.png) | ![Analytics dashboard with revenue and no-show charts](docs/assets/screens/06-dashboard.png) |
| **TV queue board** | **Under the hood (/dbms)** |
| ![Waiting-room board showing the token now serving per doctor](docs/assets/screens/09-queue-board.png) | ![DBMS page with the ER diagram and normalization steps](docs/assets/screens/08-dbms.png) |

More screens are in [docs/assets/screens/](docs/assets/screens/).

## What is built

Each item below runs against the real API and database. "Not built" items are listed at the end.

- **Multi-clinic (multi-tenant).** Every clinic table has `clinic_id` and a forced Row-Level Security policy. The API sets the clinic for each request inside a transaction (`withTenant` in `backend/app/db/tx.ts`).
- **Accounts and roles.** Clinic sign-up, login, logout. Roles: owner, admin, receptionist, doctor (patient accounts exist in the data, but the patient portal screens are not built).
- **Patients.** Register, edit, allergies, profile with visit history and a timeline. Search by MRN, phone or name, and it tolerates spelling mistakes ("ananya kulkrni" finds "Ananya Kulkarni").
- **Booking.** Free slots come from each doctor's weekly schedule and leave days. Two people cannot book the same slot, even at the same instant: the database rejects the second one.
- **Live token queue.** The Today screen has one lane per doctor with Check in, Call next and No-show. Changes reach every open screen through PostgreSQL `LISTEN/NOTIFY` and Server-Sent Events (SSE).
- **TV queue board** at `/app/queue/board`: full screen, the token now serving for each doctor and the next five, updated live.
- **Consultation screen** for doctors: complaint, vitals, ICD-10 diagnoses, a prescription builder (dose, 1-0-1 pattern, days), lab orders. Completing the visit issues the bill in the same transaction.
- **Billing.** Invoices whose totals are kept by triggers, part payments, an overpayment check, and a one-page PDF invoice with ₹ amounts.
- **Beds and admissions (API only).** Ward map, admit, discharge with automatic bed-day billing. The endpoints and tests exist; the ward-map **screen is not built**.
- **Analytics dashboard** for the owner: revenue, collections, no-show rate, peak hours, doctor load, top diagnoses, bed occupancy, CSV export. All numbers come from SQL views.
- **Ask OPDesk.** Ask a question in plain English and get a table or chart. It runs in **mock mode** (six prepared questions with prepared SQL) unless the server has `ANTHROPIC_API_KEY` set and `AI_MODE=live`. Live mode is written but has not been run yet. Either way, the SQL runs through a checker and a read-only database role that can see only privacy-safe `ai_*` views.
- **Audit log.** Triggers record who changed what on 10 tables.
- **"Under the hood" page** at `/dbms`: ER diagram, normalization from a paper register to BCNF, and live demos (parallel bookings, transaction rollback, EXPLAIN before/after an index, RLS). The live demos need an owner login and `DEMO_MODE=true` on the server.

**Not built yet:** ward-map screen, settings screens for departments/doctors/schedules (the API exists), patient portal, appointment reminders, deployment. See [plan/TASKS.md](plan/TASKS.md).

## Tech stack

Versions are the ones installed and recorded in [plan/PROGRESS.md](plan/PROGRESS.md) ("Environment").

| Layer | What |
|---|---|
| Database | PostgreSQL 17.12, extensions `btree_gist`, `pg_trgm`, `pgcrypto` |
| Backend | Node.js 24.19, Express 5.3, TypeScript 6.0, `pg` with raw parameterised SQL (no ORM), zod, pino, pdfkit, vitest + supertest |
| Frontend | Next.js 16.4 (App Router), React 19.3, TypeScript 5.9, Tailwind CSS 4.3, Radix UI, motion, Recharts, TanStack Query |
| AI | Anthropic SDK (live mode, not yet run) or mock mode |

## Architecture

```mermaid
flowchart LR
  Browser["Browser<br/>Next.js app<br/>(Today, TV board, consult, billing, dashboard, /dbms)"]
  API["Express 5 API<br/>/api/v1"]
  subgraph PG["PostgreSQL 17"]
    App[("role opdesk_app<br/>tables under RLS")]
    AI[("role opdesk_ai<br/>read-only, ai_* views only")]
    Notify["trigger queue_notify<br/>pg_notify on channel queue_N<br/>(N = clinic id)"]
  end
  Browser -- "HTTP + session cookie" --> API
  API -- "withTenant(clinicId, userId)<br/>set_config(app.clinic_id, …, true)" --> App
  API -- "Ask OPDesk: checked SELECT,<br/>3 s timeout, rolled back" --> AI
  App --> Notify
  Notify -- "LISTEN queue_N" --> API
  API -- "Server-Sent Events" --> Browser
```

- The API never connects as the table owner. Migrations use a separate owner role.
- An appointment change fires the `queue_notify` trigger (`backend/db/migrations/004_triggers.sql`). The notification is delivered only when the transaction commits. The API holds one `LISTEN` connection (`backend/app/realtime/queue.sse.ts`) and forwards each event to that clinic's open screens.

## Run it locally

You need Node.js 22 or newer and PostgreSQL 17 (a native install or `docker compose up -d db`). Full first-time setup, including creating the three database roles with `backend/db/run-bootstrap.ps1`, is in [START-HERE.md](START-HERE.md).

1. Create `secrets/.env` from the template `secrets/.env.example` and fill in the values. The keys are:
   `NODE_ENV`, `API_PORT`, `DATABASE_URL`, `DATABASE_URL_OWNER`, `DATABASE_URL_READONLY`, `DATABASE_URL_TEST`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `JWT_SECRET`, `CORS_ORIGIN`, `NEXT_PUBLIC_API_URL`, `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL`, `AI_MODE`, `NOTIFY_PROVIDER`, `WHATSAPP_API_URL`, `WHATSAPP_API_TOKEN`, `DEMO_MODE`.
   Never commit this file.
2. Build and fill the database (about 90 seconds for the seed):
   ```bash
   cd backend
   npm install
   npm run db:migrate
   npm run db:seed
   ```
   To start again from empty: `npm run db:reset` (allowed on the dev database only when `NODE_ENV=development`), then migrate and seed.
3. Start the API on port 4000: `cd backend && npm run dev`
4. Start the web app on port 3000: `cd frontend && npm install && npm run dev`
5. Open http://localhost:3000 and sign in with a demo login below.

Checks: `cd backend && npm test` runs the backend tests against a separate `opdesk_test` database. The full check (tests, types, lint, secret scan) is `powershell -ExecutionPolicy Bypass -File scripts/check.ps1` on Windows or `bash scripts/check.sh` elsewhere.

## Demo logins

These are fake accounts that exist only in a seeded database. The password is public on purpose. **Every password is `Demo@1234`.** Full list: [backend/db/seeds/README.md](backend/db/seeds/README.md).

| Clinic short name | Owner | Reception | Doctors |
|---|---|---|---|
| `sanjeevani-pune` (Sanjeevani Clinic, Pune) | `owner@sanjeevani.demo` | `reception1@sanjeevani.demo` | `doctor1@sanjeevani.demo` … `doctor10@sanjeevani.demo` |
| `narmada-indore` (Narmada Nursing Home, Indore) | `owner@narmada.demo` | `reception1@narmada.demo` | `doctor1@narmada.demo` … `doctor8@narmada.demo` |
| `periyar-kochi` (Periyar Family Clinic, Kochi) | `owner@periyar.demo` | `reception1@periyar.demo` | `doctor1@periyar.demo` … `doctor7@periyar.demo` |

Each clinic also has `admin@…` and `reception2@…`. Seeded doctors work Monday to Saturday, so on a Sunday the Today queue is empty.

## DBMS highlights (measured numbers)

All numbers come from real runs recorded in [plan/PROGRESS.md](plan/PROGRESS.md) and [docs/RESULTS.md](docs/RESULTS.md).

| What | Result | Where it is |
|---|---|---|
| Schema | 28 tables (plus `schema_migrations`) in 8 numbered migrations | [docs/DATA-MODEL.md](docs/DATA-MODEL.md), `backend/db/migrations/` |
| Tenant isolation | `FORCE ROW LEVEL SECURITY` on 26 tables (the 2 shared catalogs `icd_codes` and `medicines` have no RLS; the app may only `SELECT` them); counted 2026-12-04 (T1.12) | `backend/db/migrations/001_core.sql` (9 tables), `002_opd.sql` (5), `003_lab_ipd_billing.sql` (12) |
| Double-booking | 20 parallel booking requests for one slot → 1 accepted, 19 rejected (`409 slot_taken`), recorded 2026-12-07 (T2.5) and repeatable from the /dbms page | exclusion constraint `appointments_no_overlap_excl` (`002_opd.sql`) + function `book_appointment` (`005_functions.sql`) |
| Indexes | Outstanding invoices: 173–249 ms → 1.4–4.6 ms with a partial index; patient name search: Seq Scan 268 buffers → GIN trigram index 62 buffers, 1.4 ms (2026-12-03) | [docs/RESULTS.md](docs/RESULTS.md), `007_indexes.sql` |
| Normalization | 10-row paper register → 1NF → 2NF → 3NF/BCNF; lossless rebuild 10 rows = 10 rows, 0 differences both ways | [docs/NORMALIZATION.md](docs/NORMALIZATION.md), `backend/db/demos/01_normalization.sql` |
| Seed data | 6,000 patients and about 43,400 appointments over 12 months for 3 clinics, seeded in 88.8 s (2026-12-03) | [backend/db/seeds/README.md](backend/db/seeds/README.md) |
| Tests | 618 backend tests passing (database, API, unit), 2026-12-11 | `backend/tests/` |

## Project docs

- [Data model and ER diagram](docs/DATA-MODEL.md)
- [Normalization](docs/NORMALIZATION.md)
- [DBMS concept coverage](docs/DBMS-COVERAGE.md)
- [Measured results (EXPLAIN)](docs/RESULTS.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Security](docs/SECURITY.md) and [threat model](docs/THREAT-MODEL.md)
- [API contract](contracts/API.md)
- [College report](docs/REPORT.md)
- [Viva questions and answers](docs/VIVA.md)
- [Demo script and presentation run-sheet](docs/DEMO-SCRIPT.md)
- [Design decisions](plan/DECISIONS.md)
