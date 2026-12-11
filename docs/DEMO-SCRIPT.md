# OPDesk demo script and presentation run-sheet

Three parts: (A) a 2-minute demo video script, (B) the 10–12 minute live run-sheet for the college presentation, with a pre-flight checklist and a fallback list, and (C) three resume bullets.

Every login below is a fake seeded account. Clinic short name for all of them: **`sanjeevani-pune`**. Password for all of them: **`Demo@1234`** (public on purpose, see [backend/db/seeds/README.md](../backend/db/seeds/README.md)).

| Who | Email | Used for |
|---|---|---|
| Reception (window A) | `reception1@sanjeevani.demo` | Today queue, booking, check-in, call next, billing |
| Reception (window B, private window) | `reception2@sanjeevani.demo` | the TV board |
| Doctor | `doctor1@sanjeevani.demo` (General Medicine) | consultation |
| Owner | `owner@sanjeevani.demo` | dashboard, Ask OPDesk, `/dbms` live demos (owner only) |

---

## Read this first: the day of the week matters

Seeded doctors work **Monday to Saturday** only: 10:00–13:00 every day, and about 70 % of them also 17:00–20:00 on Monday to Friday (`backend/app/scripts/seed.ts`). The seed books "today" only for slots that are still in the future when the seed runs.

- **Saturday 12 Dec 2026:** morning session only (10:00–13:00). Re-seed **before 10:00** so the whole morning is booked. (Already done once: the dev DB was re-seeded on Fri 11 Dec at about 14:50 and Sanjeevani has **46 booked visits for Sat 10:00–13:00**, checked through the API. Re-seeding again before 10:00 is optional; it only clears whatever you click during practice.) After 13:00 the morning visits are still in the Today lanes as "booked" and can still be checked in and called, but "Book a visit" will have no free slot today: book for Monday 14 Dec instead.
- **Sunday 13 Dec 2026:** no doctor has a Sunday schedule, so **Today is empty and nothing can be booked for today**. The queue part of the demo will not work as written. Options, best first:
  1. Present the queue part from a Saturday recording (record the 2-minute video on Saturday morning) and do the rest live.
  2. Give one doctor a Sunday session through the API, then book live. This is **not rehearsed**; try it on Saturday first. There is no settings screen for schedules yet (T4.7), so it is done with curl. Note that `PUT /doctors/:id/schedule` **replaces** the doctor's whole weekly schedule (until the next re-seed):
     ```bash
     # Git Bash; API on port 4000. Log in as the owner and keep the cookie.
     curl -s -c jar.txt -H "Content-Type: application/json" \
       -d '{"clinicSlug":"sanjeevani-pune","email":"owner@sanjeevani.demo","password":"Demo@1234"}' \
       http://localhost:4000/api/v1/auth/login
     # Find doctor1's id (the "id" next to "email":"doctor1@sanjeevani.demo").
     curl -s -b jar.txt http://localhost:4000/api/v1/doctors
     # Give that doctor Sunday 10:00-13:00 and 17:00-20:00 (weekday 0 = Sunday).
     curl -s -b jar.txt -X PUT -H "Content-Type: application/json" \
       -d '{"blocks":[{"weekday":0,"startTime":"10:00","endTime":"13:00"},{"weekday":0,"startTime":"17:00","endTime":"20:00"}]}' \
       http://localhost:4000/api/v1/doctors/<ID>/schedule
     ```
     Then book 3–4 visits for that doctor today in "Book a visit" before the session starts, so the lane has people in it.
  3. Show the screenshots in `docs/assets/screens/` (02-today, 09-queue-board) and explain the flow.

---

## A. Demo video script (2 minutes)

Record on a weekday or a Saturday morning, after a fresh re-seed. Browser at 1440 px wide. Two windows side by side for 0:20–0:55.

| Time | On screen | Voice-over |
|---|---|---|
| 0:00–0:10 | Landing page `/` | "OPDesk runs the OPD of a small clinic: booking, a live token queue, consultations, billing and analytics, on PostgreSQL." |
| 0:10–0:20 | Sign in as `reception1`. Today screen, one lane per doctor. | "This is the front desk. Each doctor has a lane with today's tokens." |
| 0:20–0:40 | Click **TV board** (opens a new tab; drag it next to window A). Click **Check in** on a booked token, then **Call next**. The board changes. | "Checking in and calling the next patient updates the waiting-room TV within a second. The update comes from a database trigger through LISTEN/NOTIFY." |
| 0:40–0:55 | **Book a visit**: pick a patient by typing a misspelt name, pick a doctor and a free slot, confirm. | "Search tolerates spelling mistakes. The database itself refuses a double booking, even when twenty requests arrive at once." |
| 0:55–1:15 | Sign in as `doctor1`. **Open consultation**: complaint, a diagnosis, one medicine 1-0-1 for 5 days. **Complete consultation**. The card shows the invoice number and total. | "The doctor writes the visit. Completing it issues the bill in the same transaction." |
| 1:15–1:30 | Back as reception: **Billing**, open the invoice, **Record payment** for part, then the rest. **Open PDF**. | "Part payments, a paid status set by a trigger, and a printable invoice." |
| 1:30–1:45 | Sign in as `owner`. **Dashboard**, then **Ask OPDesk** → click "What is the no-show rate for each weekday?" | "The owner sees revenue and no-shows from SQL views, and can ask questions. The generated SQL runs on a read-only role that cannot see names or phone numbers." |
| 1:45–2:00 | Type `/dbms` in the address bar. Scroll past the ER diagram; run **20 parallel bookings**. Result: 1 accepted, 19 rejected. | "Every database idea in OPDesk is on this page, with live demos. Twenty bookings for one slot: one wins, nineteen are refused." |

---

## B. Live presentation run-sheet (10–12 minutes)

### Pre-flight checklist (the morning of the presentation)

Do these in order. Tick each one.

1. [ ] **PostgreSQL is running.** PowerShell: `Get-Service postgresql-x64-17` shows `Running`. If not: `Start-Service postgresql-x64-17` (admin PowerShell).
2. [ ] **`DEMO_MODE=true`** in `secrets/.env` (the `/dbms` live demos return `403 "Demos are turned off"` otherwise). You set this yourself; nobody else edits `secrets/`. Alternative without editing the file: set it in the shell before starting the backend (step 5); a shell variable wins over the file.
3. [ ] **Re-seed so today has a live queue** (about 90 s for the seed). From the repo root:
   ```powershell
   cd backend
   npm run db:reset
   npm run db:migrate
   npm run db:seed
   ```
   `db:reset` on the dev database is allowed only when `NODE_ENV=development`. If it refuses, run `$env:NODE_ENV="development"` in the same PowerShell window first. The seed prints the number of patients and appointments for each clinic; Sanjeevani should show 2,600 patients.
4. [ ] **Start the frontend first** (so you know its port): `cd frontend` then `npm run dev`. Read the port it prints. On this laptop port 3000 is often taken by another project, so Next.js moves to **3001** (PROGRESS "Known issues").
5. [ ] **Start the backend** on port 4000 in a second PowerShell window. If the frontend is on 3001, the backend must allow that origin, or every request fails with a CORS error:
   ```powershell
   cd backend
   $env:CORS_ORIGIN="http://localhost:3001"   # only if the frontend is on 3001
   $env:DEMO_MODE="true"                       # only if you did not set it in secrets/.env
   npm run dev
   ```
6. [ ] **Health check:** open http://localhost:4000/health. Expect `{"ok":true,"db":"up",...}`.
7. [ ] **Find doctor1's name.** Sign in as `doctor1@sanjeevani.demo`; the signed-in name is shown in the app menu. Note it, and check on Today that this doctor's lane has booked tokens. Sign out. (Lanes show names, not "doctor1".) If doctor1 has no tokens today, pick another General Medicine doctor (`doctor2`, `doctor3`) and use that login in step 6 of the run-sheet.
8. [ ] **Open the windows you need:**
   - Window A (normal browser): http://localhost:3000 (or 3001), signed out.
   - Window B (a private/incognito window, so its login is separate): sign in as `reception2@sanjeevani.demo`, open `/app/queue/board`, press the full-screen button. Put it on the projector side.
9. [ ] Close other OPDesk tabs. The API allows 10 live streams per user.
10. [ ] Have `docs/VIVA.md` open in an editor for questions, and `docs/assets/screens/` ready as a last resort.

### Run-sheet

Times are cumulative. Say the bold sentence; the rest is what to click.

| # | Time | Window / login | Click, in order | Say |
|---|---|---|---|---|
| 1 | 0:00–0:45 | A, signed out | Landing page `/`. Scroll once. | **"OPDesk runs the OPD of a small Indian clinic. It is a DBMS project, so the rules live in PostgreSQL, not only in the code."** Three seeded clinics, about 43,000 visits over 12 months, all fake data. |
| 2 | 0:45–1:30 | A → `reception1` | **Sign in**: clinic short name `sanjeevani-pune`, email, `Demo@1234`. Lands on **Today**. Point at the **Live** badge and the doctor lanes. | **"Each clinic sees only its own rows. That is enforced by Row-Level Security in the database."** |
| 3 | 1:30–2:15 | A + B | In doctor1's lane: **Check in** the first booked token. Then **Call next**. Point at window B. | **"The TV board changed on its own. A trigger on appointments sends a NOTIFY on commit; the API forwards it over Server-Sent Events."** Measured: under one second (739 ms check-in, 841 ms call-next). |
| 4 | 2:15–3:15 | A | **Book a visit**. Type a misspelt name such as `ananya kulkrni` *(only if that patient exists in the fresh seed; otherwise type part of any name, e.g. `deshp`)*. Pick doctor1, a free slot, confirm. Show the new token in the lane. | **"Name search uses a trigram index. Double booking is stopped by an exclusion constraint; we will race it later."** |
| 5 | 3:15–3:30 | A | **Check in** the new visit. (Do not call it; doctor1 is already busy with the called token.) | The board's "next" list grows. |
| 6 | 3:30–5:00 | A → sign out → `doctor1` | On Today, find doctor1's lane (the name you noted). **Open consultation** on the token "In consultation". Fill complaint, a vital or two, search an ICD code (e.g. "fever") and set it primary, add a medicine with dose 1-0-1 for 5 days, optionally one lab test. **Save**, then **Complete consultation**. Read out the invoice number and total. | **"Completing the visit and issuing the bill are one transaction: either both happen or neither."** |
| 7 | 5:00–6:15 | A → sign out → `reception1` | **Billing** → open the newest invoice. **Record payment** for part of it → status **Partially paid**. Try more than the remaining amount → the overpayment message. Record the rest → **Paid**. **Open PDF**. | **"Totals and status are set by triggers. Money is numeric(12,2) in SQL and a string in JSON, never a float."** |
| 8 | 6:15–7:15 | A → sign out → `owner` | **Dashboard**: revenue, collections, no-show rate, peak hours, doctor load. Change the date filter once. | **"Every chart reads a SQL view: aggregation with GROUP BY, window functions for ranking, and a materialized view for the monthly numbers."** |
| 9 | 7:15–8:15 | A, owner | **Ask OPDesk** → click "What is the no-show rate for each weekday?". Show the SQL under the answer. Then type `drop table patients` → refused. | **"The SQL runs as a read-only role that can see only seven ai_ views with no names or phones, with a 3-second timeout. For today it runs in mock mode with prepared SQL; live mode needs an API key."** |
| 10 | 8:15–11:30 | A, owner | Type `/dbms` in the address bar (there is no menu link). (a) **ER diagram**: zoom on `appointments`. (b) **Normalization**: register → 1NF → 2NF → 3NF/BCNF, lossless join 10 = 10. (c) **Live demos**: **20 parallel bookings** → 1 accepted, 19 `slot_taken`; **Rollback** → counts identical before and after; **EXPLAIN** "day-list" → the plan with and without index scans; **RLS** → own clinic vs a missing clinic vs no clinic (about 2,600 / 0 / 0 patients). | **"Twenty requests for one slot, one winner. The exclusion constraint `appointments_no_overlap_excl` decides it, not our code."** |
| 11 | 11:30–12:00 | — | Stop. Take questions. | **"What is not done: deployment, the ward-map screen, the patient portal, and seven rule gaps we listed ourselves."** (See `docs/VIVA.md`, "Honest limitations".) |

If you are short of time, cut step 5 and step 8's filter change first, then the PDF in step 7.

Notes:
- The concurrency demo leaves one cancelled "DBMS demo" appointment per run (the winning booking has to commit, then it is cancelled). That is expected.
- Demos run one at a time; a second click while one is running returns `409` "Another demo is still running".

### If something breaks

| Symptom | Likely cause | What to do |
|---|---|---|
| Every page shows an error, or the browser console says CORS | Frontend on 3001, backend allows 3000 | Restart the backend with `$env:CORS_ORIGIN="http://localhost:3001"` (pre-flight step 5). |
| `/health` does not answer or says the DB is down | PostgreSQL service stopped | `Start-Service postgresql-x64-17`, then restart the backend. |
| Login says "Wrong clinic, email or password." | Typo in the short name or email, or caps lock | Clinic short name is `sanjeevani-pune`; password `Demo@1234`. |
| Login answers "Too many attempts. Try again in a minute." (429) | 5 failed logins in a minute for that email | Wait 60 seconds or use the other reception login. |
| Today is empty | Sunday, or re-seeded after the session ended | See "Read this first". Use the screenshots, or book visits for a day that has a session. |
| "Call next" says nobody is waiting | No token is checked in yet | Click **Check in** first. |
| "Call next" says someone is already being seen | The doctor already has a token "In consultation" | Complete that consultation first (as the doctor). |
| The board does not change | Live stream dropped (the board falls back to a refresh every 30 s) | Reload window B. |
| `/dbms` demos say "Demos are turned off" | `DEMO_MODE` is not `true` on the server | Set it (pre-flight step 2 or 5) and restart the backend. |
| `/dbms` demos are not shown at all | Not signed in as the owner | Sign in as `owner@sanjeevani.demo`. |
| Ask OPDesk gives no answer for a typed question | Mock mode only knows six prepared questions | Click one of the suggested questions. |
| `npm run db:reset` refuses | `NODE_ENV` is not `development` | `$env:NODE_ENV="development"` in that window, then retry. |
| The seed fails half-way | The database was not empty or not migrated | Run `db:reset`, `db:migrate`, `db:seed` again in that order. |
| Anything else, and no time | — | Show `docs/assets/screens/*.png` and `docs/VIVA.md`, and explain the flow from the screenshots. |

---

## C. Resume bullets

Each number comes from a real run recorded in `plan/PROGRESS.md` or `docs/RESULTS.md`.

- Designed and built OPDesk, a multi-tenant clinic management system on PostgreSQL 17 (28 tables, 8 migrations), with Row-Level Security forced on 26 tables so each clinic's data is isolated by the database; backed by 618 automated backend tests.
- Made appointment booking race-safe with a GiST exclusion constraint and a row-locking PL/pgSQL function: 20 parallel requests for one slot produce exactly 1 booking and 19 clean rejections; live queue updates reach a waiting-room screen in under 1 s through LISTEN/NOTIFY and Server-Sent Events.
- Measured and tuned queries with EXPLAIN ANALYZE on a 43,000-visit seed: a partial index cut the outstanding-invoices query from 173–249 ms to 1.4–4.6 ms, and a SECURITY DEFINER search function let a trigram index work under RLS (268 → 62 buffers).
