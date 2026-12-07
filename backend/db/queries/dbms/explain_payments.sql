-- dbms/explain_payments: money collected in a date range (served by payments_clinic_paid_at_idx).
-- Params: $1 from timestamptz, $2 to timestamptz.
select sum(amount) from payments where paid_at >= $1 and paid_at < $2
