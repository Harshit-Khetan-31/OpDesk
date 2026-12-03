-- 03_explain.sql: the four queries behind the index experiments in docs/RESULTS.md ("Index experiments").
-- DBMS concepts: EXPLAIN (ANALYZE, BUFFERS), Seq Scan vs Index Scan vs Bitmap Index/Heap Scan, GIN + pg_trgm,
-- composite and partial B-tree indexes, how Row-Level Security changes which indexes the planner may use.
--
-- Run it as the app role on the dev database (seeded), so RLS applies exactly as it does for the API:
--   powershell -ExecutionPolicy Bypass -File backend/db/psql.ps1 -App -f backend/db/demos/03_explain.sql
-- Read-only: it only runs SELECTs. Parameter values below match the seed (clinic 1, doctor 6, Nov 2026);
-- the /dbms page (T6.x) will run the same statements with values from the request.

-- Tenant context, as withTenant() sets it for a request from clinic 1.
select set_config('app.clinic_id', '1', false);

\echo '=== Q1a  Patient search, plain ILIKE (what a normal query does under RLS)'
explain (analyze, buffers)
select id, mrn, full_name, phone
  from patients
 where full_name ilike '%deshp%'
 order by full_name
 limit 20;

-- EXPLAIN shows only "Function Scan" here: the body runs as the owner and is planned inside the function.
-- The first call in a new connection also pays for planning that body; the API reuses pooled connections,
-- so the second call is the one a user feels. The inner plan is in docs/RESULTS.md (Q1).
\echo '=== Q1b  Patient search through search_patients_by_name() (007), first call in this connection'
explain (analyze, buffers)
select * from search_patients_by_name('deshp', 20);
\echo '=== Q1b  same call again (plan cached)'
explain (analyze, buffers)
select * from search_patients_by_name('deshp', 20);

\echo '=== Q2  A doctor''s day list (token order)'
explain (analyze, buffers)
select a.token_no, a.slot_start, a.status, p.mrn, p.full_name
  from appointments a
  join patients p on p.id = a.patient_id
 where a.doctor_id = 6
   and a.visit_date = date '2026-12-03'
 order by a.token_no;

\echo '=== Q3  Revenue (collections) per day for a date range'
explain (analyze, buffers)
select (paid_at at time zone 'Asia/Kolkata')::date as day,
       count(*)    as payments,
       sum(amount) as collected
  from payments
 where paid_at >= timestamptz '2026-11-01 00:00+05:30'
   and paid_at <  timestamptz '2026-12-01 00:00+05:30'
 group by 1
 order by 1;

\echo '=== Q4  Outstanding invoices, oldest first'
explain (analyze, buffers)
select invoice_no, status, total, paid, due, issued_at, days_outstanding
  from v_outstanding_invoices
 order by issued_at
 limit 50;
