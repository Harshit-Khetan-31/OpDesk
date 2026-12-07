-- invoices/get: one invoice with its patient and paid / due amounts (money as text).
-- Params: $1 invoice id. DBMS concepts: scalar subquery sum, numeric arithmetic in SQL (never in JS).
select i.id::text, i.invoice_no, i.status::text, i.appointment_id::text, i.admission_id::text,
       p.id::text as patient_id, p.full_name as patient_name, p.mrn,
       i.subtotal::text, i.discount::text, i.tax::text, i.total::text,
       (select coalesce(sum(pm.amount), 0)::numeric(12,2) from payments pm where pm.invoice_id = i.id)::text as amount_paid,
       (i.total - (select coalesce(sum(pm.amount), 0) from payments pm where pm.invoice_id = i.id))::numeric(12,2)::text as amount_due,
       i.issued_at, i.created_at, i.notes
  from invoices i
  join patients p on p.id = i.patient_id
 where i.id = $1;
