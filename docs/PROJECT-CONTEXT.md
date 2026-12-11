# OPDesk: project context (for the team and for pasting into a fresh Claude chat)

Last checked: 11 Dec 2026, against the repository, `plan/PROGRESS.md`, `docs/RESULTS.md`, `docs/VIVA.md` and the running app.
This file is the source for the team guide PDF (`docs/OPDesk-Team-Guide.pdf`). No secrets, keys or real personal data are in it; all names in the demo data are fake (generated with Faker, Indian locale).

## 1. The project in one paragraph
OPDesk runs the out-patient department (OPD) of a small Indian clinic or nursing home. The front desk registers patients and books visits; each visit gets a token number; a live token queue shows who is next on the reception screen and on a waiting-room TV; the doctor writes the consultation and prescription; the bill is issued the moment the visit is completed; the owner sees revenue, no-shows and doctor load on a dashboard and can ask questions in plain English ("Ask OPDesk"). Many clinics share one PostgreSQL database, and the **database itself** keeps each clinic's data apart (Row-Level Security). It is a DBMS course project, so the SQL is the core of the product: rules live in PostgreSQL (constraints, triggers, functions, views), not only in application code. An "Under the hood" page (`/dbms`) shows the ER diagram, normalization and live database demos.

Status: works locally with seeded fake data. **Not deployed** (no live link).

## 2. Team and roles for the presentation (12 Dec 2026)
| Person | Part |
|---|---|
| Harshit | Opening, project overview, the full live demo, closing, routes questions |
| Hamdan | Tech stack and SQL: database design, normalization, how SQL is used in every feature |
| Ishan | Honest limitations (Admit, Why, Fix) |
| Hardik | Future expansion plan (Now, Next, Later) |

## 3. Tech stack
| Layer | Technology | Why |
|---|---|---|
| Database | PostgreSQL 17.12 + extensions `btree_gist` (exclusion constraints), `pg_trgm` (fuzzy name search), `pgcrypto` | Rules enforced by the database; RLS for multi-tenancy |
| Backend (API) | Node.js 24, Express 5.3, TypeScript 6 | Thin HTTP layer over SQL |
| DB access | `pg` (node-postgres) with **raw parameterised SQL** (`$1, $2`), no ORM | Every query is visible SQL, kept in `backend/db/queries/*.sql` |
| Validation, logs | zod (checks request bodies), pino (logs, phones redacted) | |
| Auth | bcryptjs password hashes, JWT in an HTTP-only cookie, role checks | Roles: owner, admin, receptionist, doctor (patient role exists in data only) |
| Live updates | PostgreSQL `LISTEN/NOTIFY` + Server-Sent Events (SSE) | Waiting-room TV updates in under 1 s |
| PDF | pdfkit (invoice PDF with ₹ and the OPDesk mark) | |
| Frontend | Next.js 16.4 (App Router), React 19.3, TypeScript, Tailwind CSS 4.3, Radix UI, TanStack Query, Recharts, motion | |
| AI | Ask OPDesk: mock mode (6 prepared questions with prepared SQL); live mode (Anthropic SDK) written but not run | |
| Tests | vitest + supertest: 618 backend tests passing (11 Dec 2026) | |

Three database roles: `opdesk_owner` (owns tables, runs migrations only), `opdesk_app` (the API; not owner, not superuser, cannot bypass RLS), `opdesk_ai` (read-only, 3-second timeout, can read only 7 `ai_*` views).

## 4. How it works (one request)
1. Browser sends a request with the session cookie to `/api/v1/...`.
2. Auth middleware checks the JWT → `{ userId, clinicId, role }`; role check; zod validates input.
3. The service runs SQL inside `withTenant` (`backend/app/db/tx.ts`): `BEGIN` → `set_config('app.clinic_id', <id>, true)` → queries → `COMMIT`.
4. RLS policies add a hidden `WHERE clinic_id = app_clinic_id()` to every query; constraints and triggers enforce rules; database errors become API error codes (e.g. `409 slot_taken`).
5. On an appointment change the trigger `queue_notify` sends `pg_notify('queue_<clinic>')`; the API's LISTEN connection forwards it over SSE to that clinic's screens.

## 5. Database (the DBMS part)
- **28 tables** in 8 numbered migrations (`backend/db/migrations/001…008`): clinics, clinic_counters, users, departments, doctors, doctor_schedules, doctor_leaves, patients, patient_allergies, appointments, consultations, icd_codes, medicines, consultation_diagnoses, prescriptions, prescription_items, lab_tests, lab_orders, lab_order_items, wards, beds, admissions, invoices, invoice_items, payments, notifications, audit_log, ai_query_log.
- ER ideas: ISA (`users` → `doctors`, shared key), weak entities (`prescription_items`, `invoice_items` keyed by parent + line no), M:N junctions (`consultation_diagnoses`, `prescription_items`, `lab_order_items`), multivalued attribute as a table (`patient_allergies`), composite same-clinic foreign keys `(clinic_id, x_id)`.
- Normalization: a 10-row paper register → 1NF → 2NF → 3NF/BCNF, run as SQL (`backend/db/demos/01_normalization.sql`); lossless rebuild 10 rows = 10 rows, 0 differences both ways (EXCEPT ALL); a bad split gives 16 rows (6 spurious).
- Constraints: PK, FK, UNIQUE, CHECK, NOT NULL, DEFAULT, generated column (`invoice_items.amount`), 14 enum types, a custom range type `timerange`, **exclusion constraint** `appointments_no_overlap_excl` (no two live visits of one doctor overlap), partial unique indexes.
- Security: `FORCE ROW LEVEL SECURITY` on 26 tables (the 2 shared catalogs `icd_codes`, `medicines` are read-only); GRANT/REVOKE least privilege; no DELETE on clinical or billing rows.
- Triggers (`004_triggers.sql`): audit log on 10 tables, invoice totals, payment apply (locks invoice, refuses overpayment, sets partially paid / paid), queue notify, MRN and invoice numbering.
- Functions (`005_functions.sql`): `book_appointment` (locks the doctor row, checks schedule/leave, next token), `set_appointment_status` (state machine), `generate_opd_invoice`, `discharge_patient` (all-or-nothing), `signup_clinic`, `auth_find_user`.
- Views (`006_views.sql`): 7 `v_*` analytics views (security_invoker, RLS applies), 7 `ai_*` views (no names/phones), materialized view `mv_monthly_clinic_stats` with concurrent refresh.
- Indexes (`007_indexes.sql`): GIN trigram for name search, composite and partial indexes, measured with EXPLAIN ANALYZE.
- Query styles used: inner/left/full outer joins, correlated and EXISTS/NOT EXISTS subqueries, LATERAL, UNION ALL/EXCEPT ALL, GROUP BY/HAVING/FILTER, window `rank()` and `row_number()`, CTEs, generate_series, upsert (ON CONFLICT), keyset pagination, `FOR UPDATE` / `SKIP LOCKED`.

## 6. Measured results
| What | Result |
|---|---|
| Double booking | 20 parallel bookings of one slot → 1 accepted, 19 refused (`409 slot_taken`) |
| Call next race | 8 parallel call-nexts → 1 success, 7 refused |
| Tenant isolation | RLS demo: own clinic ~2,600 patients / missing clinic 0 / no clinic 0 |
| Outstanding invoices | 173–249 ms → 1.4–4.6 ms with a partial index |
| Name search | Seq Scan 268 buffers → GIN trigram index 62 buffers, 1.4 ms |
| /dbms EXPLAIN demo | day list 6.7 → 0.13 ms; payments 9.0 → 0.64 ms |
| Live queue | check-in seen on another screen after 739 ms, call-next after 841 ms |
| Seed | 6,000 patients, ~43,400 appointments, 3 clinics, 12 months, 88.8 s |
| Tests | 618 backend tests passing |

## 7. Who sees what
- Owner: everything incl. dashboard, Ask OPDesk, /dbms live demos. Admin: like owner minus some staff rules. Reception: Today, appointments, booking, patients, billing. Doctor: Today, own appointments, patients, consultation for **own** visits only (another doctor's visit → 404 by design; the UI hides those buttons since fix P-9 on 11 Dec).
- Ask OPDesk's role sees only `ai_*` views without names, phones or addresses.

## 8. Limitations (say them first)
P-2 check-in allowed before the visit day · P-3 no undo after calling a patient by mistake · P-4 no per-patient booking limits / booking horizon · P-5 logout does not revoke the login token (7-day JWT) · P-6 a deactivated doctor can still be booked · P-7 completing through the status route skips the bill (UI does not offer it) · P-8 no API to create a draft invoice · rate limits in memory · no password reset · not deployed · Ask OPDesk live mode not run · ward-map, settings and patient-portal screens not built · no backup script.

## 9. Future plan
S-1 security and trust · S-2 settings screens and onboarding · S-3 beds screens, walk-in bills, GST invoice · S-4 patient portal and WhatsApp/SMS reminders · S-5 free deployment (Neon, Render, Vercel) with backups and CI · S-6 DPDP Act compliance · S-7 plans, payments, Hindi · S-8 free AI provider (Gemini) for live Ask OPDesk. Also: UI declutter (U-2…U-5).

## 10. Demo logins (fake, public on purpose)
Clinic short name `sanjeevani-pune`, password `Demo@1234`: `reception1@sanjeevani.demo`, `reception2@sanjeevani.demo` (TV board), `doctor1@sanjeevani.demo` (Dr. Triloki Varrier-Verma, General Medicine, Room 1), `owner@sanjeevani.demo`. Doctors work Mon–Sat 10:00–13:00 (some also 17:00–20:00 Mon–Fri); Sunday has no schedule. Frontend runs on port 3001 on this laptop (3000 is another project), API on 4000.

## 11. Analogies used in the guide
- Restaurant: browser = dining room, API = waiter, database = kitchen and storeroom with the rules on the wall.
- RLS = each clinic gets glasses that only show its own rows.
- Exclusion constraint = one chair per time slot; the second person is turned away at the door, not after sitting down.
- Transaction = a bank transfer: both sides happen or neither.
- Trigger = a doorbell that rings automatically when something changes.
- Index = the index at the back of a book.
- Materialized view = a printed monthly report that you reprint on demand.
- LISTEN/NOTIFY + SSE = a public-address system announcing the next token.
