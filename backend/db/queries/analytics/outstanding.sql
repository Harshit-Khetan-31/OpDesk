-- analytics/outstanding: invoices that are issued or partly paid with money still due, oldest first, at most 100.
-- Params: none (as of now; the period and filters do not apply).
-- DBMS concepts:
--   * VIEW REUSE: v_outstanding_invoices (006_views.sql) already joins patients and computes "due" with a LATERAL
--     sum of the payments, and keeps only invoices where total > paid.
--   * JOIN to `clinics` to count the days in the clinic's timezone: today's date there minus the issue date
--     there. (The view's own days_outstanding uses the database session's current_date, which can be a day
--     off around midnight when the server runs in another timezone.)
--   * ORDER BY ... LIMIT with the id as tie-break, so paging and the CSV are stable.
select v.invoice_id::text as invoice_id, v.invoice_no, v.patient_name, v.mrn, v.status::text as status,
       v.due::text as due,
       ((now() at time zone c.timezone)::date - (v.issued_at at time zone c.timezone)::date) as days_overdue
  from v_outstanding_invoices v
  join clinics c on c.id = v.clinic_id
 order by v.issued_at, v.invoice_id
 limit 100;
