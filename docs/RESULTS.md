# Results and measurements

Real numbers only, each with the date and the command used.

## Seed data size
_(T1.10: row counts per table)_

## Index experiments (EXPLAIN ANALYZE before/after)

**Date:** 2026-12-03 (T1.11). **Where:** dev database `opdesk` with the T1.10 seed (3 clinics; 6,000 patients,
43,435 appointments, 37,092 invoices, 40,886 payments), PostgreSQL 17.12, Windows 11, all pages already in
shared buffers (`shared hit` only). Tables were `analyze`d before each round.
**Who:** every query runs as **`opdesk_app` with `app.clinic_id = 1`**, the way the API runs it, so the
Row-Level Security filter `clinic_id = app_clinic_id()` is part of every plan.
**Commands:**
- After: `powershell -ExecutionPolicy Bypass -File backend/db/psql.ps1 -App -f backend/db/demos/03_explain.sql`
- Before: the same statements, run before `007_indexes.sql` was applied. For Q2 the index already existed
  (it is the unique key from 002), so "before" was measured as the owner in a transaction that dropped the
  owner's read-all policy (so the owner sees what `opdesk_app` sees) and the four appointment indexes that
  could serve the query, then `rollback`.
- Each side was run 3 times. Times on this laptop vary by 2-3× between runs, so all three are listed;
  **buffers** (8 kB pages touched) do not vary and are the fairer comparison. The plan excerpts below
  come from one of those runs (before) and from a fourth run of `03_explain.sql` (after).

Index changes are in `backend/db/migrations/007_indexes.sql`; the queries are in `backend/db/demos/03_explain.sql`.

### Summary

| # | Query | Before: scan node | After: scan node | Buffers before → after | Execution time before → after (3 runs) |
|---|---|---|---|---|---|
| Q1 | Patient search `ilike '%deshp%'` | Seq Scan on patients | Bitmap Index Scan on `patients_full_name_trgm_idx` (inside `search_patients_by_name`) | 268 → 62 | 15.6 / 10.1 / 12.3 ms → 1.4 ms (cached plan; 17.3 ms on a connection's first call) |
| Q2 | Doctor 6's day list, token order | Bitmap Index Scan on `appointments_patient_idx` (clinic only) + Filter + Sort | Index Scan using `appointments_token_uniq` | 395 → 74 | 30.9 / 10.7 / 7.0 ms → 1.0 / 1.3 / 0.54 ms |
| Q3 | Collections per day, 1–30 Nov | Index Scan on `payments_clinic_idx` + Filter (14,191 rows thrown away) | Bitmap Index Scan on `payments_clinic_paid_at_idx` | 215 → 26 | 19.9 / 10.9 / 16.1 ms → 5.7 / 5.4 / 12.5 ms |
| Q4 | Outstanding invoices, oldest 50 | Parallel Bitmap Heap Scan + Sort + Gather Merge | Index Scan using `invoices_open_issued_idx` (no Sort) | 496 → 250 | 184.8 / 173.1 / 248.7 ms → 1.4 / 4.6 / 1.8 ms |

### Q1. Patient search by part of a name (GIN + pg_trgm, and what RLS does to it)

```sql
select id, mrn, full_name, phone from patients where full_name ilike '%deshp%' order by full_name limit 20;
```

Before (no trigram index):
```
Limit  (actual time=12.182..12.190 rows=20 loops=1)
  Buffers: shared hit=268
  ->  Sort  Sort Key: full_name
        ->  Seq Scan on patients  (actual time=0.146..11.897 rows=36 loops=1)
              Filter: ((clinic_id = (NULLIF(current_setting('app.clinic_id', true), ''))::bigint) AND (full_name ~~* '%deshp%'))
              Rows Removed by Filter: 5964
Execution Time: 12.256 ms
```

After creating `patients_full_name_trgm_idx`, **the same query as `opdesk_app` still does a Seq Scan**
(12.2 ms, 268 buffers). With `enable_seqscan = off` the planner picks the clinic_id index and filters by
name; it never uses the trigram index. The reason: RLS makes the policy a *security qual* that must run
before any user condition whose operator is not `LEAKPROOF` (otherwise such an operator could reveal rows of
another clinic through an error message). `~~*` (ILIKE, `texticlike`) and `%` (`similarity_op`) are not
leakproof (checked in `pg_proc.proleakproof`), so they cannot become an index condition that runs first.

So 007 adds `search_patients_by_name(term, limit)`, a `SECURITY DEFINER` function owned by `opdesk_owner`.
For the owner the SELECT policies combine to `true` (`*_owner_read`, 006), so no security qual blocks the
index, and the function filters `clinic_id = app_clinic_id()` itself (no context → no rows; tested in
`tests/db/indexes.test.ts`). Its body, explained as the owner with `app.clinic_id = 1`:
```
Limit  (actual time=0.704..0.710 rows=20 loops=1)
  Buffers: shared hit=61
  ->  Sort  Sort Key: (similarity(full_name, 'deshp')) DESC, full_name
        ->  Bitmap Heap Scan on patients p  (actual time=0.133..0.602 rows=36 loops=1)
              Recheck Cond: (full_name ~~* '%deshp%')
              Filter: (clinic_id = (NULLIF(current_setting('app.clinic_id', true), ''))::bigint)
              Rows Removed by Filter: 33
              ->  Bitmap Index Scan on patients_full_name_trgm_idx  (actual time=0.081..0.082 rows=69 loops=1)
                    Index Cond: (full_name ~~* '%deshp%')
Execution Time: 0.778 ms
```
Called by `opdesk_app` the plan shows only `Function Scan on search_patients_by_name`: 17.3 ms on the first
call in a new connection (the body is planned then), **1.4 ms and 62 buffers** on the next call. The API
uses a connection pool, so users see the second number.

*Explanation.* A B-tree cannot help with `'%deshp%'` because the pattern has no fixed beginning. pg_trgm
splits each name into 3-letter pieces (`"  d"`, `" de"`, `"des"`, `"esh"`, …) and the GIN index maps each
piece to the rows that contain it, so Postgres intersects a few short lists (69 candidate rows across all
clinics) instead of reading all 6,000 names. The index is not per clinic, so 33 of the 69 rows are other
clinics' and are dropped by the explicit filter. A trial version that also matched spelling mistakes
(`or full_name % term`) took 14 ms, because a 5-letter fragment shares trigrams with ~500 names that all
had to be rechecked, so it was left out.

### Q2. A doctor's day list (composite B-tree; already in place since 002)

```sql
select a.token_no, a.slot_start, a.status, p.mrn, p.full_name
  from appointments a join patients p on p.id = a.patient_id
 where a.doctor_id = 6 and a.visit_date = date '2026-12-03' order by a.token_no;
```

Before (the four appointment indexes that could serve it dropped inside a rolled-back transaction):
```
Sort  (actual time=6.912..6.915 rows=22 loops=1)
  Sort Key: a.token_no
  Buffers: shared hit=395
  ->  Nested Loop
        ->  Bitmap Heap Scan on appointments a  (actual time=5.505..5.719 rows=22 loops=1)
              Recheck Cond: (clinic_id = (NULLIF(current_setting('app.clinic_id', true), ''))::bigint)
              Filter: ((doctor_id = 6) AND (visit_date = '2026-12-03'::date))
              Rows Removed by Filter: 16381
              ->  Bitmap Index Scan on appointments_patient_idx  (rows=16403)
                    Index Cond: (clinic_id = …)
        ->  Index Scan using patients_pkey on patients p  (loops=22)
Execution Time: 6.994 ms
```

After (the schema as it is; this excerpt is from the third "before" round, in which this index already existed):
```
Nested Loop  (actual time=0.130..0.385 rows=22 loops=1)
  Buffers: shared hit=74
  ->  Index Scan using appointments_token_uniq on appointments a  (actual time=0.103..0.153 rows=22 loops=1)
        Index Cond: ((doctor_id = 6) AND (visit_date = '2026-12-03'::date))
        Filter: (clinic_id = (NULLIF(current_setting('app.clinic_id', true), ''))::bigint)
  ->  Index Scan using patients_pkey on patients p  (loops=22)
        Index Cond: (id = a.patient_id)
Execution Time: 0.543 ms
```

*Explanation.* 007 adds nothing here: the unique constraint `appointments_token_uniq (doctor_id, visit_date,
token_no)` from 002 already creates the right B-tree. Its first two columns match the two equality conditions
and its third column is the `ORDER BY`, so Postgres jumps straight to doctor 6's 22 entries for that day and
reads them already in token order: no Sort node and 74 buffers instead of 395. Without it, the best the
planner could do was take all 16,403 appointments of clinic 1 and throw away 16,381. This is the
leftmost-prefix rule: a composite index helps when the query fixes its leading columns.

### Q3. Collections per day for a date range (composite B-tree: equality column, then range column)

```sql
select (paid_at at time zone 'Asia/Kolkata')::date as day, count(*) as payments, sum(amount) as collected
  from payments
 where paid_at >= timestamptz '2026-11-01 00:00+05:30' and paid_at < timestamptz '2026-12-01 00:00+05:30'
 group by 1 order by 1;
```

Before (`payments_clinic_idx (clinic_id)` only):
```
GroupAggregate  (actual time=15.419..15.983 rows=30 loops=1)
  Buffers: shared hit=215
  ->  Sort  Sort Key: (((paid_at AT TIME ZONE 'Asia/Kolkata'))::date)
        ->  Index Scan using payments_clinic_idx on payments  (actual time=12.845..14.785 rows=1166 loops=1)
              Index Cond: (clinic_id = (NULLIF(current_setting('app.clinic_id', true), ''))::bigint)
              Filter: ((paid_at >= '2026-11-01 00:00:00+05:30') AND (paid_at < '2026-12-01 00:00:00+05:30'))
              Rows Removed by Filter: 14191
Execution Time: 16.138 ms
```

After (`payments_clinic_paid_at_idx (clinic_id, paid_at)`; `payments_clinic_idx` dropped):
```
GroupAggregate  (actual time=7.167..7.793 rows=30 loops=1)
  Buffers: shared hit=26
  ->  Sort
        ->  Bitmap Heap Scan on payments  (actual time=4.892..6.499 rows=1166 loops=1)
              Recheck Cond: ((clinic_id = …) AND (paid_at >= '2026-11-01 00:00:00+05:30') AND (paid_at < '2026-12-01 00:00:00+05:30'))
              Heap Blocks: exact=17
              ->  Bitmap Index Scan on payments_clinic_paid_at_idx  (actual time=0.388..0.388 rows=1166 loops=1)
                    Index Cond: ((clinic_id = …) AND (paid_at >= …) AND (paid_at < …))
Execution Time: 8.091 ms
```

*Explanation.* Before, the index found all 15,357 payments of clinic 1 and Postgres read each row to test
the date, keeping 1,166. With `(clinic_id, paid_at)` both conditions become one index range (equality column
first, range column second; the other order would not work as well, because a range on the first column
stops the second from narrowing the search), and the heap visit touches only 17 pages: 215 → 26 buffers.
The old single-column index is dropped in the same migration because `clinic_id` is the leading column of
the new one, so the RLS filter can still use it; that is one index fewer to maintain on every payment insert.
Time falls less than buffers here because the remaining cost is the time-zone conversion, Sort and
GroupAggregate over the 1,166 rows, which no index removes.

### Q4. Outstanding invoices, oldest first (partial index)

```sql
select invoice_no, status, total, paid, due, issued_at, days_outstanding
  from v_outstanding_invoices order by issued_at limit 50;
```

Before (`invoices_clinic_status_idx (clinic_id, status)`):
```
Limit  (actual time=235.332..248.099 rows=50 loops=1)
  Buffers: shared hit=496
  ->  Nested Loop … ->  Gather Merge  (actual time=235.057..246.882 rows=50 loops=1)  Workers Launched: 1
        ->  Sort  Sort Key: i.issued_at  (actual time=8.954..8.962 rows=25 loops=2)
              ->  Parallel Bitmap Heap Scan on invoices i  (actual time=1.600..7.848 rows=808 loops=2)
                    Recheck Cond: (clinic_id = …)
                    Filter: (status = ANY ('{issued,partially_paid}'))
                    Rows Removed by Filter: 6170
                    ->  Bitmap Index Scan on invoices_clinic_status_idx  (rows=13956 loops=1)
  (then per invoice: Index Scan using payments_invoice_idx; Index Only Scan using patients_clinic_id_uniq)
Execution Time: 248.744 ms
```

After (`invoices_open_issued_idx (clinic_id, issued_at) where status in ('issued','partially_paid')`):
```
Limit  (actual time=0.296..2.350 rows=50 loops=1)
  Buffers: shared hit=250
  ->  Nested Loop
        ->  Index Scan using invoices_open_issued_idx on invoices i  (actual time=0.075..0.168 rows=50 loops=1)
              Index Cond: (clinic_id = (NULLIF(current_setting('app.clinic_id', true), ''))::bigint)
        ->  Subquery Scan on paid → Index Scan using payments_invoice_idx on payments pm  (loops=50)
        ->  Index Only Scan using patients_clinic_id_uniq on patients p  (loops=50)
Execution Time: 2.542 ms
```

*Explanation.* Only 1,617 of clinic 1's 13,956 invoices are still open. Before, Postgres fetched all 13,956,
filtered them down, sorted the 1,616 survivors by date and only then took 50; the plan was costly enough
that it started a parallel worker, and on this machine starting that worker accounted for most of the
~150-250 ms (the Sort itself took 9 ms). The partial index stores only open invoices, already ordered by
`issued_at` within each clinic, so the Limit reads the first 50 index entries and stops: no Sort node, no
worker, 1.4-4.6 ms. Its `WHERE` copies the view's `status in ('issued', 'partially_paid')` exactly; a
partial index is only used when the planner can prove the query's condition implies the index's. It is
also small, and paid invoices (the large majority) never enter it.

### Q5. Patient search API (T2.4): typo fallback, phone lookup, profile summary
Measured 2026-12-04 on the seeded dev DB (clinic 1, 2,600 patients; 6,000 in all), `explain (analyze, costs off, timing off)`.

- **Typo fallback** `full_name % 'ananya kulkrni'` (stage d of `search_patients()`, 008). Inside the SECURITY DEFINER function (runs as `opdesk_owner`): `Bitmap Index Scan on patients_full_name_trgm_idx`, Index Cond `full_name % 'ananya kulkrni'`, 9 candidates, 8 removed by recheck, 1 row. The same query as `opdesk_app` (RLS): `Seq Scan`, "Rows Removed by Filter: 6000". Same lesson as Q1 (D-009). `search_patients('ananya kulkrni')` as opdesk_app: 16 ms on the first call of the session, 3.7 ms warm; `search_patients('sharma')` (substring stage, 19 rows) 3.7 ms.
- **Exact phone** as `opdesk_app`: `Index Scan using patients_clinic_phone_idx`, Index Cond `(clinic_id = app.clinic_id) AND (phone = '…')`, 0.09 ms. Text equality is leakproof, so this one works under RLS without a definer function.
- **Profile summary** (`GET /patients/817`, 34 visits, 35 invoices). Reading `v_patient_visit_summary` with `patient_id = 817`: the view's payments derived table is grouped before the join, so the filter is not pushed into it: `HashAggregate` over a `Bitmap Heap Scan on payments` (15,357 rows), 26.1 ms. `backend/db/queries/patients/get.sql` with LATERAL correlated aggregates: `Index Scan using appointments_patient_idx` (36 rows), `invoices_patient_idx` (35), `payments_invoice_idx` per invoice, **1.2 ms**. Same numbers as the view (34 visits, 38,100.00 billed, 1,247.00 outstanding).
- **Timeline** (`backend/db/queries/patients/timeline.sql`, UNION ALL of 5 branches, 114 entries for patient 817, top 26): every branch starts from `appointments_patient_idx` / `invoices_patient_idx`, top-N heapsort, 7.6 ms.

## Concurrency
_(T1.8 / T6.2: N parallel bookings → successes/rejections)_

## Tests
_(test counts per suite at the end of each phase)_
