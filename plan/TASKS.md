# Tasks

> Work one id at a time: `/task <id>`. Tick only when the acceptance criteria were **shown** to pass (`/checkpoint` does this).
> `needs:` = dependencies. ⭐ = stretch (cut first if behind schedule). Generated from scripts/gen_tasks.py; edit the text here freely afterwards.
> ✂ = deferred until after the 13 Dec presentation (D-008). Day-by-day order: plan/PLAN.md "Deadline schedule".
> Proposed new tasks go in the "Proposed" section at the bottom. The user approves them.


## Phase 0: Setup (Day 1)

- [x] **T0.1** Verify the scaffold and the tools  ·  needs: none  ·  prompt: `prompts/T0.1.md`
  - ✔ Check script passes.
  - ✔ The user confirms secrets/.env exists.
  - ✔ Tool versions are recorded in plan/PROGRESS.md.
- [x] **T0.2** Start PostgreSQL and create roles and databases  ·  needs: T0.1  ·  prompt: `prompts/T0.2.md`
  - ✔ All three roles connect.
  - ✔ `opdesk_ai` cannot `create table` (shows a read-only error).
  - ✔ Extensions are present in both databases (`\dx`).
- [x] **T0.3** Scaffold the backend (Express 5 + TypeScript)  ·  needs: T0.2  ·  prompt: `prompts/T0.3.md`
  - ✔ `npm run dev` serves `GET /health` → `{ ok: true, db: "up" }` (show the curl output).
  - ✔ `npm test`, `npm run typecheck` and `npm run lint` pass.
- [x] **T0.4** Scaffold the frontend (Next.js + Tailwind v4 + tokens + fonts)  ·  needs: T0.1  ·  prompt: `prompts/T0.4.md`
  - ✔ `npm run dev` shows the swatch page; light and dark both work (toggle the `dark` class).
  - ✔ `bg-blue-500` does **not** work (the default palette is removed); `bg-clay` works.
  - ✔ `npm run build`, `lint` and `typecheck` pass.

## Phase 1: Database (the core of the grade) (Days 2–6)

- [x] **T1.1** Finalize the ER diagram  ·  needs: T0.2  ·  prompt: `prompts/T1.1.md`
  - ✔ The ER diagram renders and matches the table list.
  - ✔ The design decisions section exists.
- [x] **T1.2** Normalization write-up and demo SQL  ·  needs: T1.1  ·  prompt: `prompts/T1.2.md`
  - ✔ Running the demo SQL on a fresh DB succeeds, and the final join returns the same rows as the original (show the counts).
  - ✔ NORMALIZATION.md has every step with FDs and example rows.
- [x] **T1.3** Migration runner and scripts  ·  needs: T0.3  ·  prompt: `prompts/T1.3.md`
  - ✔ Running migrate twice is idempotent (shows "0 applied").
  - ✔ Editing an applied migration makes the runner fail with a clear message (then revert).
- [x] **T1.4** Migration 001: core and tenancy tables  ·  needs: T1.1, T1.3  ·  prompt: `prompts/T1.4.md`
  - ✔ `db:migrate` applies it; `\d+ patients` shows the constraints and policy.
  - ✔ A DB test proves: a bad phone fails the check; a duplicate MRN in the same clinic fails; the same MRN in another clinic is allowed; with `app.clinic_id`=A, clinic B rows are invisible.
- [x] **T1.5** Migration 002: OPD flow (appointments to prescriptions)  ·  needs: T1.4  ·  prompt: `prompts/T1.5.md`
  - ✔ A DB test proves overlapping appointments for the same doctor raise SQLSTATE 23P01, while a cancelled overlapping one is allowed.
  - ✔ A second primary diagnosis on one consultation fails.
- [x] **T1.6** Migration 003: lab, in-patient, billing, system tables  ·  needs: T1.5  ·  prompt: `prompts/T1.6.md`
  - ✔ A DB test proves: two active admissions on one bed fail; `invoice_items.amount` is computed; the app role cannot UPDATE/DELETE audit_log.
- [x] **T1.7** Migration 004: triggers  ·  needs: T1.6  ·  prompt: `prompts/T1.7.md`
  - ✔ DB tests: adding invoice items updates totals; a payment equal to the due amount sets `paid`; overpaying raises; updating an appointment status writes an audit row with old/new JSON; `LISTEN queue_<id>` receives a notification (test with two clients).
- [x] **T1.8** Migration 005: functions and procedures  ·  needs: T1.7  ·  prompt: `prompts/T1.8.md`
  - ✔ DB tests for each function, including an illegal transition rejected and booking outside schedule rejected.
  - ✔ A concurrency test: 10 parallel `book_appointment` calls for one slot → exactly 1 success.
- [x] **T1.9** Migration 006: views and materialized view  ·  needs: T1.8  ·  prompt: `prompts/T1.9.md`
  - ✔ Each view returns sensible numbers on seed data (run after T1.10; until then, test with a small fixture).
  - ✔ `opdesk_ai` can select `ai_appointments` but not `patients` (permission denied shown).
- [x] **T1.10** Seed realistic data  ·  needs: T1.9  ·  prompt: `prompts/T1.10.md`
  - ✔ `npm run db:reset && npm run db:migrate && npm run db:seed` completes in under 2 minutes; show row counts per table.
  - ✔ The no-show rate is about 11%, there are visible peak hours, and `v_daily_revenue` has 12 months of data.
- [x] **T1.11** Indexes with EXPLAIN evidence  ·  needs: T1.10  ·  prompt: `prompts/T1.11.md`
  - ✔ RESULTS.md has 4 before/after pairs with real numbers and plan node names (Seq Scan → Index/Bitmap Scan).
- [x] **T1.12** DBMS coverage map v1  ·  needs: T1.11  ·  prompt: `prompts/T1.12.md`
  - ✔ No row says "TBD"; every reference exists (verify with grep).

## Phase 2: Backend API (Days 7–12)

- [x] **T2.1** Backend foundation: tx helpers, SQL loader, errors, middleware  ·  needs: T1.4  ·  prompt: `prompts/T2.1.md`
  - ✔ Unit tests for the error mapper (each SQLSTATE → code/status).
  - ✔ A test proving `withTenant` hides other clinics' rows.
- [x] **T2.2** Auth: clinic signup, login, logout, me  ·  needs: T2.1  ·  prompt: `prompts/T2.2.md`
  - ✔ API tests: signup → me works; wrong password 401; 6th rapid attempt 429; a patient token on a staff route 403.
- [x] **T2.3** Staff, departments, doctors, schedules, leaves, slots  ·  needs: T2.2  ·  prompt: `prompts/T2.3.md`
  - ✔ API tests for each route including cross-tenant 404.
  - ✔ `GET /doctors/:id/slots` marks booked slots unavailable (verified against seed data).
- [x] **T2.4** Patients: CRUD, search, timeline  ·  needs: T2.3  ·  prompt: `prompts/T2.4.md`
  - ✔ API tests; a search for "ananya kulkrni" (typo) finds "Ananya Kulkarni".
- [x] **T2.5** Appointments and status transitions  ·  needs: T2.4  ·  prompt: `prompts/T2.5.md`
  - ✔ API tests incl. a 20-parallel-request race → 1×201 and 19×409.
- [x] **T2.6** Live queue: today view, call-next, SSE stream  ·  needs: T2.5  ·  prompt: `prompts/T2.6.md`
  - ✔ A manual demo: curl the stream in one terminal, check in a patient in another, and see the event (paste both outputs).
  - ✔ A test for call-next ordering.
- [x] **T2.7** Consultations, prescriptions, lab orders, catalogs  ·  needs: T2.5  ·  prompt: `prompts/T2.7.md`
  - ✔ API tests incl. another doctor → 403/404 and completing twice → 409.
- [x] **T2.8** Beds, admissions, discharge  ·  needs: T2.7  ·  prompt: `prompts/T2.8.md`
  - ✔ API tests incl. admitting to an occupied bed → 409, and discharge creating an invoice with bed-days × rate.
- [x] **T2.9** Billing: invoices, payments, PDF  ·  needs: T2.7  ·  prompt: `prompts/T2.9.md`
  - ✔ API tests; open a generated PDF and describe it (or render page 1 to PNG and look at it).
- [x] **T2.10** Analytics endpoints over views  ·  needs: T1.9, T2.2  ·  prompt: `prompts/T2.10.md`
  - ✔ API tests that check numbers against a hand-computed fixture (small dataset with known answers).
- [ ] **T2.11** Contract sweep and API test pass  ·  needs: T2.6, T2.8, T2.9, T2.10  ·  prompt: `prompts/T2.11.md`
  - ✔ The reviewer agent reports no contract drift; the full backend test suite passes (paste the summary).

## Phase 3: Design system and app shell (Days 11–13)

- [ ] **T3.0** Design direction v2: research, rules and prototype  ·  needs: T0.4  ·  prompt: `prompts/T3.0.md`  (approved 2026-11-29, D-007)
  - ✔ Moodboard with screenshots of the reference sites and what to borrow from each.
  - ✔ `.claude/skills/opdesk-design/SKILL.md` updated with the two-zone rules, 3D/motion rules, performance budget and reduced-motion fallback.
  - ✔ The user approves a clickable prototype of the landing hero before T3.1 starts.
- [ ] **T3.1** _(partly done 2026-12-07: Button, Field, Badge, Card, Table, Dialog, States, Ticket, Seal exist and are used by every page; the /dev/ui gallery and Tabs/Sheet/Toast wrappers are not built)_ UI primitives and the /dev/ui gallery  ·  needs: T0.4, T3.0  ·  prompt: `prompts/T3.1.md`
  - ✔ /dev/ui renders with no console errors; the guard hook reports nothing; the design-critic finds no blockers.
- [ ] **T3.2** Motion presets and chart components  ·  needs: T3.1  ·  prompt: `prompts/T3.2.md`
  - ✔ /dev/ui shows all charts in both themes; toggling OS reduced-motion removes the animations.
- [x] **T3.3** API client, auth pages, app shell  ·  needs: T3.1, T2.2  ·  prompt: `prompts/T3.3.md`
  - ✔ Log in as each seed role and see the correct nav; logout works; `/app` without a session redirects to /login.

## Phase 4: Core product flows (Days 13–19)

- [x] **T4.1** Patients list and profile  ·  needs: T3.3, T2.4  ·  prompt: `prompts/T4.1.md`
  - ✔ /ui-check /app/patients and a profile page pass.
- [x] **T4.2** Booking flow  ·  needs: T4.1, T2.5  ·  prompt: `prompts/T4.2.md`
  - ✔ A booking works end to end; a forced race shows the friendly conflict message.
- [x] **T4.3** _(reception queue = the `/app` Today lanes, `/app/queue` redirects there; TV board `/app/queue/board` done 2026-12-11)_ Reception queue and TV queue board  ·  needs: T4.2, T2.6  ·  prompt: `prompts/T4.3.md`
  - ✔ With two browser windows, an action in one shows up in the other within 1s.
  - ✔ /ui-check passes for both routes.
- [x] **T4.4** Doctor consultation screen  ·  needs: T4.3, T2.7  ·  prompt: `prompts/T4.4.md`
  - ✔ A full consultation completes and creates an invoice; keyboard-only completion is possible.
- [x] **T4.5** Billing screens  ·  needs: T4.4, T2.9  ·  prompt: `prompts/T4.5.md`
  - ✔ Partial then full payment updates status badges live.
- [ ] ✂ **T4.6** Beds ward map, admit and discharge  ·  needs: T4.5, T2.8  ·  prompt: `prompts/T4.6.md`
  - ✔ Admit → discharge → invoice works end to end.
- [ ] ✂ **T4.7** Settings: departments, doctors, schedules, staff, clinic  ·  needs: T3.3, T2.3  ·  prompt: `prompts/T4.7.md`
  - ✔ A new doctor with a schedule immediately shows slots in the booking flow.
  - Partly done 2026-12-12 (not ticked): Doctors page has Add doctor + Edit schedule (owner/admin); the "new doctor shows slots" criterion was shown. Still to build: departments, leaves, clinic profile and staff-role tabs.
- [ ] ✂ **T4.8** Patient portal ⭐  ·  needs: T4.5  ·  prompt: `prompts/T4.8.md`
  - ✔ A patient sees only their own data (try another patient's invoice id → 404).

## Phase 5: Analytics dashboard (Days 19–21)

- [ ] **T5.1** _(built 2026-12-07: dashboard on real data, 3 figures match SQL; /ui-check and design-critic not run)_ Owner analytics dashboard  ·  needs: T2.10, T3.2  ·  prompt: `prompts/T5.1.md`
  - ✔ Numbers match a direct SQL query on 3 spot checks (paste them).
  - ✔ /ui-check /app/dashboard passes.
- [ ] ✂ **T5.2** Drill-downs and CSV export  ·  needs: T5.1  ·  prompt: `prompts/T5.2.md`
  - ✔ The drill-down count equals the cell/bar value.

## Phase 6: DBMS showcase ("Under the hood") (Days 21–22)

- [ ] **T6.1** _(built 2026-12-07: all sections incl. live data; design-critic not run)_ /dbms "Under the hood" page: static sections  ·  needs: T5.1, T1.12  ·  prompt: `prompts/T6.1.md`
  - ✔ An examiner could follow the page without the report.
- [x] **T6.2** Live DBMS demos  ·  needs: T6.1  ·  prompt: `prompts/T6.2.md`
  - ✔ Each demo works 3 times in a row and leaves the database unchanged (verify the counts).

## Phase 7: Ask OPDesk (AI) and reminders (Days 23–25)

- [ ] **T7.1** _(done in mock mode with 30+ guard tests; live mode written but never run, needs ANTHROPIC_API_KEY; security-reviewer and red-teamer not run)_ Ask OPDesk backend (NL → SQL, guarded)  ·  needs: T1.9, T2.2  ·  prompt: `prompts/T7.1.md`
  - ✔ 10 question tests in mock mode; 10 injection attempts rejected (see red-teamer); in live mode (if the key exists) 6 suggested questions give correct answers checked against SQL.
- [ ] **T7.2** _(page built at /app/ask; design-critic not run)_ Ask OPDesk UI  ·  needs: T7.1, T3.2  ·  prompt: `prompts/T7.2.md`
  - ✔ /ui-check /app/ask passes; the SQL shown matches what ran.
- [ ] ✂ **T7.3** Appointment reminders ⭐  ·  needs: T2.5  ·  prompt: `prompts/T7.3.md`
  - ✔ In mock mode, the notifications for tomorrow's appointments move from queued to sent.
- [ ] ✂ **T7.4** Red-team the AI and tenant isolation  ·  needs: T7.1, T2.11  ·  prompt: `prompts/T7.4.md`
  - ✔ docs/SECURITY.md has the results table with all items passing, or listed as known limitations with reasons.

## Phase 8: Polish, security, deploy, report (Days 25–28)

- [ ] **T8.1** Landing page  ·  needs: T5.1  ·  prompt: `prompts/T8.1.md`
  - ✔ /ui-check / passes; the design-critic slop test is clean.
- [ ] **T8.2** Polish pass: states, responsiveness, accessibility  ·  needs: T4.7, T5.2, T7.2  ·  prompt: `prompts/T8.2.md`
  - ✔ A table of routes × checks in PROGRESS.md, all ticked.
- [ ] ✂ **T8.3** Security review and threat model  ·  needs: T7.4  ·  prompt: `prompts/T8.3.md`
  - ✔ No open high-severity findings; backup and restore tested on the test DB.
- [ ] ✂ **T8.4** Deploy (Neon + Render + Vercel)  ·  needs: T8.3  ·  prompt: `prompts/T8.4.md`
  - ✔ The live URL works: login as the demo owner, book, queue, consult, bill, dashboard, ask.
- [x] **T8.5** College report and viva kit  ·  needs: T8.2  ·  prompt: `prompts/T8.5.md`
  - ✔ The report has no "Planned" items left for built features; every screenshot is current.
- [ ] **T8.6** _(written 2026-12-11: README, docs/DEMO-SCRIPT.md, resume bullets; open: live link, waits for deploy T8.4; GitHub rendering not checked until pushed)_ README, demo video script, resume bullets  ·  needs: T8.4, T8.5  ·  prompt: `prompts/T8.6.md`
  - ✔ The README renders well on GitHub; links work.

## Proposed (needs user approval)

- [x] **P-1** NUL character in API text → 500 (found in T2.4, confirmed by the T2.5 red team: `reason` with `\u0000` and `GET /patients?q=ab%00cd`). Fixed in T2.5: SQLSTATE 22021 / 22P05 → 400 `invalid` in `app/lib/errors.ts` + unit cases; both requests re-tried → 400.
- [ ] **P-2** Check-in only on the visit day (found in T2.5): `set_appointment_status` lets reception move a `booked` appointment for a future date to `checked_in` (tried on dev: a 2026-12-10 visit checked in on 2026-12-05), which would put it in today's queue logic (red team F2: also `in_consultation` days early). Fix: a new migration that replaces the function with a rule "checked_in / in_consultation only when visit_date = today in the clinic timezone" (`not_today:` → 409), contract line, test.
- [ ] **P-3** No way back from a wrong "call" (T2.5 red team F3): `in_consultation` can only go to `completed` (billable). Options: allow `in_consultation → cancelled`, or an "undo call" back to `checked_in`. Contract first, then a migration replacing `set_appointment_status`. Dev DB: appointment 43470 (2026-12-10) was left `in_consultation` by the red team; it goes away on the next re-seed.
- [ ] **P-4** Booking limits (T2.5 red team F4, F5): one patient may hold overlapping appointments with different doctors, a patient login may book any number of online slots, and slots can be booked in year 9999. Options: a per-patient exclusion constraint on live slots, a cap on future live bookings for the patient role (e.g. 3) and/or a rate limit on `POST /appointments` for patients, and a booking horizon (e.g. 90 days) in `book_appointment` with a new error code.
- [ ] **P-5** Logout does not revoke the JWT (T2.5 red team F6, from T2.2): a copied token works for 7 days after logout. Option: `users.tokens_valid_after` checked in `requireAuth` (it already re-reads the user row), bumped on logout; note it in docs/THREAT-MODEL.md.
- [ ] **P-6** A deactivated doctor can still be booked (T2.5 red team F7, code review): `book_appointment` never checks `users.is_active`. Fix in a new migration (404 or a business code), with a test.
- [ ] **P-7** Completing a visit through `POST /appointments/:id/status` skips the invoice (found in T2.7): the state machine allows `in_consultation → completed`, but only `POST /consultations/:id/complete` issues the OPD invoice, so a status-only completion leaves a completed visit with no bill. The UI no longer offers that button. Options: refuse `completed` on the status route (then use the consultation route only, tests in appointments.test.ts that walk to `completed` through it change), or make `set_appointment_status('completed')` call `generate_opd_invoice`. Needs a contract change.
- [ ] **P-8** No route creates a draft invoice (found in T2.9): `POST /invoices/:id/items` and `/issue` only apply to drafts, and drafts are created by nothing in the API (OPD invoices are issued at once, admission invoices at discharge). Options: `POST /invoices {patientId}` for walk-in billing (procedures, lab-only), or drop the draft routes. Needs a contract decision.
- [x] **P-9** Doctor saw buttons the API refuses (found by the user 2026-12-11): on Today and Appointments a doctor saw Check in / Call next / View record on other doctors' visits; the API answers 404 by design (contract: a doctor acts on and reads only its own visits), shown as "Appointment not found" / "Consultation not found". Fixed in the frontend: `canActOn()` hides those actions, the doctor's own lane comes first, Appointments opens filtered to the doctor, and a direct link to another doctor's visit explains why it cannot open.

- [x] **U-1** New logo: the token-ticket mark (D-012) in LogoMark/Wordmark, the login seal, the TV board header, the PDF invoice header and `app/icon.svg` (default favicon.ico removed). Done 2026-12-11 before the review at the user's request.
- [ ] **U-2** Layout foundation (after the review): one side-column width (`--aside-w` 320px), a spacing scale, shared `PageHeader` (default + record), `SplitLayout`, `Section`, `FilterBar`, `AlertStrip`.
- [ ] **U-3** Sidebar: group nav into Front desk / Insights / Setup; "Book a visit" becomes one button under the clinic name instead of a nav item plus page buttons.
- [ ] **U-4** Declutter Today, Dashboard, Book a visit, Patient profile, Invoice, Appointments, Billing list (Consult: shared header/layout only).
- [ ] **U-5** Retake docs/assets/screens, ui-check every changed route, design-critic.

## Post-review: from demo to sellable product (planned 2026-12-07, after the 13 Dec review)
Rule: free-tier services only until a clinic pays. Do these in order; each is a normal task with its own contract, tests and `/checkpoint`.
- [ ] **S-1 Security and trust** (blocks any real clinic): P-5 session revocation on logout; P-6 inactive doctors not bookable; P-4 booking limits and horizon; password reset and email verification (none exist today); account lockout and a shared rate-limit store (limits are in-memory); T8.3 security review and T7.4 red-team of the AI path; remove the DEMO_MODE routes from production builds.
- [ ] **S-2 Self-serve setup in the UI:** settings screens for clinic details, departments, doctors, schedules and leaves (the API exists, T4.7); first-run onboarding checklist; CSV import of existing patients.
- [ ] **S-3 Complete the clinical and money flows:** beds, admission and discharge screens plus the T2.8 endpoint (T4.6); P-8 walk-in invoices; P-7 one completion path; GST-ready invoice fields; refunds and voids; day-end cash summary.
- [ ] **S-4 Patient side:** patient portal for bookings and invoices (T4.8); reminders over WhatsApp or SMS with a mock-to-real switch (T7.3).
- [ ] **S-5 Deploy and operate for free:** Neon (database), Render (API), Vercel (web) with secrets set in each dashboard (T8.4); a keep-awake ping (Render's free tier sleeps); nightly `pg_dump` backup and a tested restore; error monitoring and structured logs; CI that runs `scripts/check`.
- [ ] **S-6 Compliance and legal (India):** DPDP Act basics: consent text at registration, privacy policy, terms of service, data-retention and delete/export-my-data routes, an audit-log screen; written data-processing note for the AI feature.
- [ ] **S-7 Product and business:** plans and limits on `clinics.plan`, a payment gateway for subscriptions, Hindi and one regional language, a short demo video and pricing page, support email and a status page.
- [ ] **S-8 AI upgrade (free provider):** implement D-010 (Gemini), then run the T7.1 live-mode checks (6 suggested questions against SQL).
