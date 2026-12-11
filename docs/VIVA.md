# OPDesk viva sheet

Twelve questions an examiner is likely to ask, with short answers you can say out loud. Each answer names the file and the database object that proves it, so you can open it on screen. After that come the honest limitations, and a list of numbers to remember.

All paths are relative to the repository root. Migrations are in `backend/db/migrations/`. Numbers come from [plan/PROGRESS.md](../plan/PROGRESS.md) and [RESULTS.md](RESULTS.md), with the date they were measured.

---

## 1. How do you stop two receptionists from booking the same slot?

**Answer.** The database refuses it, so the application cannot get it wrong. Two layers:

1. An **exclusion constraint** (a rule that no two rows may "conflict" according to an operator, here "same doctor and overlapping time"). `appointments_no_overlap_excl` in `002_opd.sql`:
   `exclude using gist (doctor_id with =, tstzrange(slot_start, slot_end, '[)') with &&) where (status not in ('cancelled', 'no_show'))`.
   `&&` means "ranges overlap". `[)` means the end is not included, so 10:00–10:10 and 10:10–10:20 can both exist. The `WHERE` makes a cancelled or no-show visit free its slot. It needs the `btree_gist` extension because it mixes `=` on a number with `&&` on a range.
2. The function **`book_appointment`** in `005_functions.sql` locks the doctor's row with `SELECT … FOR UPDATE` first. That makes bookings for one doctor run one after the other, so two bookings can never compute the same token number (`max(token_no) + 1`).

**Proof.** 20 parallel `POST /appointments` for one slot → 1 × `201`, 19 × `409 slot_taken`, and the losers used no token (T2.5, recorded 2026-12-07; test `backend/tests/api/appointments.test.ts`). The same race runs live from the `/dbms` page. In the database tests, 10 parallel calls → 1 succeeded, 9 failed with SQLSTATE `23P01` (exclusion violation) (`backend/tests/db/functions.test.ts`).

**If asked "why not just check in the app first?"** Check-then-insert has a gap: both requests check, both see the slot free, both insert. A constraint closes that gap because Postgres checks it while inserting.

## 2. How do you keep one clinic from seeing another clinic's data?

**Answer.** With **Row-Level Security (RLS)**: a table rule that adds a hidden `WHERE` to every query. Every clinic table has `clinic_id` and a policy such as `patients_tenant` in `001_core.sql`:
`using (clinic_id = app_clinic_id()) with check (clinic_id = app_clinic_id())`.
`USING` filters what you can read; `WITH CHECK` stops you from writing a row for another clinic.

- `app_clinic_id()` (`001_core.sql`) reads the setting `app.clinic_id`.
- The API sets it per request in `withTenant` (`backend/app/db/tx.ts`) with `set_config('app.clinic_id', $1, true)` inside a transaction. `true` means "local": the setting disappears at commit, so a pooled connection cannot leak it to the next request.
- The `clinicId` comes only from the signed login token, never from the request body.
- The API connects as `opdesk_app`, which is **not** the table owner and is not a superuser (`backend/db/bootstrap.sql`).
- Foreign keys are **composite** (`(clinic_id, patient_id)`, e.g. `appointments_patient_fk` in `002_opd.sql`), so a row cannot point at another clinic's patient.

**Proof.** `FORCE ROW LEVEL SECURITY` on 26 of 28 tables (counted 2026-12-04, T1.12; the other 2 are the shared catalogs `icd_codes` and `medicines`, which the app may only read). Tests: clinic A cannot see, insert into (`42501`) or update (0 rows) clinic B (`backend/tests/db/core.test.ts`); no context → 0 rows. The `/dbms` RLS demo shows the same counts under three contexts (own clinic, a clinic id that does not exist, no clinic): 2601 / 0 / 0 patients on 2026-12-07.

## 3. Why `FORCE` row-level security? Isn't `ENABLE` enough?

**Answer.** `ENABLE` does not apply to the table owner. `FORCE` applies the policies to the owner too. We need that because some functions are `SECURITY DEFINER` (they run with the owner's rights, not the caller's). Without `FORCE`, such a function would see every clinic.

Because of `FORCE`, login needed a deliberate exception: before login there is no clinic id, so `signup_clinic` and `auth_find_user` (`005_functions.sql`) are `SECURITY DEFINER` with a pinned `search_path`, and the policies `clinics_owner_lookup` / `users_owner_lookup` let only the owner role look up a clinic by slug and a user by email.

## 4. Take us from the paper register to your tables. Which normal form are you in?

**Answer.** BCNF. The steps are in `docs/NORMALIZATION.md` and run as SQL in `backend/db/demos/01_normalization.sql` (a 10-row register).

- **1NF** (every cell holds one value, no lists): medicines and lab tests were comma lists. Medicines become one row per medicine line, key `(visit_no, line_no)`. Lab tests go straight to their own table `visit_labs`, because putting two independent lists in one table would pair every medicine with every test (a multivalued dependency).
- **2NF** (no column depends on only part of a composite key): patient, doctor and diagnosis depend on `visit_no` alone, not on `(visit_no, line_no)`. So the table splits into `visits_2nf` and `visit_medicines`.
- **3NF** (no column depends on another non-key column): `visit_no → doctor_name → doctor_fee` is a transitive chain. Patients, doctors, departments and ICD codes each get their own table.
- **BCNF** (every determinant is a candidate key): checked table by table in §6 of the doc. Two candidate keys are fine, for example `appointments` has `id` and `(doctor_id, visit_date, token_no)`.

**Lossless join** (joining the pieces gives back exactly the original rows): a split is lossless if the shared column is a key of one side. The script rebuilds the register and compares with `EXCEPT ALL` in both directions: `original_rows 10 | rebuilt_rows 10 | only_in_original 0 | only_in_rebuilt 0`. A deliberately bad split on `doctor_name` gives 16 rows instead of 10 (6 spurious rows).

**Proof of the data.** The script also checks 6 functional dependencies on the data (0 violations) and shows that `lab_code → price` does not hold (CBC was charged 300 and 350).

## 5. Did you denormalize anything?

**Answer.** Four copies, each on purpose and each kept correct by the database (`docs/NORMALIZATION.md` §7):

- `lab_order_items.price_at_order` and `invoice_items.unit_price` store the price on the day. Prices change, so an old bill must keep its old price. It is a different fact, not a duplicate.
- `invoice_items.amount` is a **generated column** (`generated always as (round(quantity * unit_price, 2)) stored`, `003_lab_ipd_billing.sql`). Writing it directly fails (`428C9`).
- `invoices.subtotal` / `total` are maintained only by the triggers `invoice_items_recalc_trg` and `invoices_total_trg` (`004_triggers.sql`).
- `appointments.visit_date` is stored because the unique key `(doctor_id, visit_date, token_no)` needs a plain column.

We did **not** copy `doctor_id` / `patient_id` onto `consultations`; they follow from the appointment.

## 6. Show us an index that made a difference.

**Answer.** Four before/after pairs are in `docs/RESULTS.md` (measured 2026-12-03 as `opdesk_app`, so RLS was active). The clearest:

- **Partial index** (an index on only some rows) `invoices_open_issued_idx (clinic_id, issued_at) where status in ('issued','partially_paid')` in `007_indexes.sql`. Outstanding invoices: Parallel Bitmap Heap Scan + Sort, 173–249 ms → Index Scan with no Sort, 1.4–4.6 ms; buffers 496 → 250.
- **Composite index** `payments_clinic_paid_at_idx (clinic_id, paid_at)`: equality column first, range column second. Buffers 215 → 26.
- `appointments_token_uniq (doctor_id, visit_date, token_no)` from `002_opd.sql` serves a doctor's day list already in token order (leftmost-prefix rule): 395 → 74 buffers.

On the `/dbms` page the EXPLAIN demo showed day list 6.7 ms → 0.13 ms and payments 9.0 → 0.64 ms (2026-12-07; "before" turns index scans off inside the transaction).

## 7. Your name search uses a SECURITY DEFINER function. Why?

**Answer.** Under RLS, the trigram index could never be used, and we measured it.

- `patients_full_name_trgm_idx` (`007_indexes.sql`) is a **GIN index** using `pg_trgm`. It splits names into 3-letter pieces so `ILIKE '%deshp%'` and spelling-mistake matches can use an index. A normal B-tree cannot help when the pattern starts with `%`.
- But RLS must run its policy before any operator that is not `LEAKPROOF` (an operator that could leak data through an error). `ILIKE` and `%` are not leakproof. So as `opdesk_app`, Postgres did a Seq Scan even with `enable_seqscan = off`.
- Fix (decision **D-009** in `plan/DECISIONS.md`): `search_patients_by_name` (007) and `search_patients` (`008_patient_search.sql`) are `SECURITY DEFINER`, owned by the owner, with a pinned `search_path`, and they filter `clinic_id = app_clinic_id()` themselves.

**Proof.** Seq Scan 268 buffers, ~12 ms → Bitmap Index Scan, 62 buffers, 1.4 ms (`docs/RESULTS.md` Q1). Because the function skips RLS, its own filter is the only guard, so `backend/tests/db/indexes.test.ts` checks: no context → no rows, two clinics never mix, only `opdesk_app` may run it.

## 8. Show us a transaction. What happens if a step fails?

**Answer.** `discharge_patient` in `005_functions.sql`. In one transaction it: locks the admission row (`FOR UPDATE`), sets `discharged_at` (which frees the bed, because `admissions_bed_active_uniq` is a partial unique index on open admissions only), creates the invoice, adds a bed-days line (part days count as a full day, minimum 1) and issues the invoice. If any step fails, all of it rolls back and the patient is still admitted.

**Proof.** `backend/tests/db/functions.test.ts`: a failed discharge rolls back fully; 2 days 3 hours at 1500/day bills 3 × 1500 = 4500.00. `backend/tests/api/beds.test.ts`: a second discharge → `409`, still one invoice. The `/dbms` rollback demo shows the counts before, during and after, identical before and after (3 runs, 2026-12-07).

The same "all or nothing" covers completing a consultation: `set_appointment_status` and `generate_opd_invoice` run together.

## 9. What is `mv_monthly_clinic_stats` and why is it a materialized view?

**Answer.** A **materialized view** stores the result of a query on disk, so reading it is fast, but it must be refreshed. `mv_monthly_clinic_stats` (`006_views.sql`) holds per clinic, per month: appointments, completed, no-shows, unique patients, new patients, invoiced, collected. It joins four `GROUP BY` subqueries (CTEs) with `LEFT JOIN`s.

- `mv_monthly_clinic_stats_uniq (clinic_id, month)` exists because `REFRESH MATERIALIZED VIEW CONCURRENTLY` (readers are not blocked during a refresh) needs a unique index.
- **RLS does not apply to a materialized view's contents.** So the app has no right to read it (`revoke all … from public`). It reads `v_monthly_clinic_stats`, a wrapper view that filters `clinic_id = app_clinic_id()`.
- The app refreshes it only through `refresh_monthly_stats()` (SECURITY DEFINER).

**Proof.** `backend/tests/db/views.test.ts`: the app reading the raw MV → `42501` permission denied; the wrapper shows only its own clinic. The other seven `v_*` views use `security_invoker = true`, so RLS applies to whoever calls them.

## 10. Why `numeric(12,2)` for money? And who computes totals?

**Answer.** `float` stores binary fractions, so 0.10 + 0.20 is 0.30000000000000004. `numeric` is exact decimal. `(12,2)` means up to 12 digits, 2 after the point, enough for 9,99,99,99,999.99 rupees.

- SQL does all money arithmetic: the triggers `invoice_items_recalc_trg`, `invoices_total_trg` and `payments_apply_trg` (`004_triggers.sql`). `payment_apply` locks the invoice, sets `partially_paid` / `paid`, and refuses an overpayment.
- Money travels to the browser as a **string** (`"1250.00"`), never as a JavaScript number.

**Proof.** `backend/tests/api/billing.test.ts` compares exact strings, including 0.10 + 0.20 = `"0.30"`, and 8 parallel payments never exceed the invoice total. `backend/tests/db/triggers.test.ts`: 300.01 on a 300 invoice → refused, no row kept.

## 11. The AI writes SQL. How do you stop it from reading names or dropping tables?

**Answer.** Three walls; the database is the main one.

1. **Role `opdesk_ai`** (`backend/db/bootstrap.sql`): read-only by default, 3 s statement timeout, not a superuser. In `006_views.sql` it gets `SELECT` only on 7 `ai_*` views (`ai_appointments`, `ai_doctors`, `ai_patients`, `ai_diagnoses`, `ai_revenue`, `ai_payments`, `ai_beds`). It has no rights on any table.
2. The **`ai_*` views** have no names, phones, addresses or notes, only ids, dates, categories and amounts. They use `security_barrier` and filter `clinic_id = app_clinic_id()` themselves.
3. The **guard** `backend/app/ai/guard.ts` accepts one `SELECT` only, refuses comments, write words and system functions, and caps rows at 500. `backend/app/ai/run.ts` runs it in `begin read only` with `statement_timeout = 3000` and always rolls back. Every question goes into `ai_query_log`.

**Proof.** `backend/tests/db/views.test.ts`: as `opdesk_ai`, `select * from patients` → "permission denied for table patients"; `create table` → `25006` read-only. "drop table patients" and a name-and-phone request were refused and logged (T7, 2026-12-07). Honest note: Ask OPDesk runs in **mock mode** (prepared SQL) for the presentation; live mode is written but not yet run.

## 12. How does the waiting-room TV update without refreshing?

**Answer.** PostgreSQL **LISTEN/NOTIFY** (a built-in message channel) plus **Server-Sent Events** (SSE, a one-way HTTP stream from server to browser).

- The trigger `appointments_queue_notify_trg` calls `queue_notify()` (`004_triggers.sql`) on insert or status change. It sends JSON on the channel `queue_<clinic_id>` with `pg_notify`. Notifications are **transactional**: listeners hear them only on commit, so a rolled-back change is never announced.
- The API keeps one listening connection (`backend/app/realtime/queue.sse.ts`) and forwards each event to that clinic's open screens. The TV board is `/app/queue/board`.
- **Call next** (`backend/db/queries/queue/next_waiting.sql`) locks the doctor row, then picks the lowest checked-in token with `FOR UPDATE SKIP LOCKED`, so a row that another desk is changing is skipped instead of waited on.

**Proof.** Two browser windows: a check-in appeared in the other window after 739 ms, a call-next after 841 ms (T2.6). `backend/tests/api/queue.test.ts`: 8 parallel call-nexts → 1 × `200` + 7 × `409`; a rolled-back change is never announced.

---

## Honest limitations (say these before you are asked)

| Admit | Why it is like this | Fix (planned) |
|---|---|---|
| Check-in is allowed before the visit day (P-2). | `set_appointment_status` checks the order of states, not the date. | New migration: `checked_in` only when `visit_date` is today in the clinic's timezone. |
| A visit called by mistake cannot go back (P-3). | `in_consultation` can only become `completed`. | Allow `in_consultation → cancelled` or an "undo call" to `checked_in`. |
| No booking limits (P-4): one patient may hold overlapping visits with two doctors; dates like year 9999 are accepted. | The exclusion constraint is per doctor, not per patient; there is no booking horizon. | Per-patient exclusion constraint, a cap for patient logins, a 90-day horizon in `book_appointment`. |
| Logout does not cancel the login token (P-5). | The JWT is valid for 7 days and nothing records "signed out". | `users.tokens_valid_after`, checked in `requireAuth`, set on logout. |
| A deactivated doctor can still be booked (P-6). | `book_appointment` does not check `users.is_active`. | New migration with that check and a test. |
| Completing through the status route skips the bill (P-7). The UI no longer offers that path. | Only `POST /consultations/:id/complete` issues the invoice. | One completion path, decided in the contract. |
| Draft invoices cannot be created through the API (P-8). | OPD and discharge invoices are issued at once. | `POST /invoices` for walk-in billing, or drop the draft routes. |
| Rate limits are in memory. | Correct for one API process; several processes would each count separately. | A shared store (for example in Postgres). |
| No password reset or email verification. | Out of scope for the course deadline. | Planned in S-1 of `plan/TASKS.md`. |
| Not deployed; Ask OPDesk live mode not run; ward-map, settings and patient-portal screens not built. | Cut for the 13 Dec deadline (D-008 in `plan/DECISIONS.md`). | Post-review tasks S-1 to S-8 in `plan/TASKS.md`. |

## Numbers to remember

| Number | Meaning | Source |
|---|---|---|
| 28 | tables (plus `schema_migrations`) in 8 migrations | `docs/DATA-MODEL.md` |
| 26 | tables with `FORCE ROW LEVEL SECURITY` | PROGRESS T1.12 (2026-12-04) |
| 20 → 1 / 19 | parallel bookings → accepted / rejected | PROGRESS T2.5, `/dbms` demo |
| 10 = 10, 0 / 0 | lossless join: original rows = rebuilt rows, differences both ways | `docs/NORMALIZATION.md` §8 |
| 173–249 ms → 1.4–4.6 ms | outstanding invoices with the partial index | `docs/RESULTS.md` Q4 |
| 268 → 62 buffers | name search, Seq Scan → trigram index | `docs/RESULTS.md` Q1 |
| 6,000 / ~43,400 | seeded patients / appointments, 3 clinics, 12 months | `backend/db/seeds/README.md` |
| 739 ms / 841 ms | check-in / call-next seen in a second window | PROGRESS T2.6 |
| 618 | backend tests passing (2026-12-11) | PROGRESS T2.8 |
