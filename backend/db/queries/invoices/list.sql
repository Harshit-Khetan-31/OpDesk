-- invoices/list: one keyset page of invoices, newest first, with what is paid and still due.
-- Params: $1 status or null, $2 from date or null, $3 to date or null (inclusive, clinic timezone, on the issue
-- date or the creation date of a draft), $4 after-id or null, $5 rows to fetch (limit + 1).
-- DBMS concepts: LATERAL correlated sum (amount paid per invoice, computed by the database, never by the
-- browser), join to patients and clinics (for the timezone), optional filters ($n is null or …), keyset
-- pagination on the primary key (`id < $4`), served by invoices_clinic_status_idx / the primary key.
select i.id::text, i.invoice_no, i.status::text,
       p.id::text as patient_id, p.full_name as patient_name, p.mrn,
       i.total::text, paid.amount::text as amount_paid, (i.total - paid.amount)::numeric(12,2)::text as amount_due,
       i.issued_at, i.created_at
  from invoices i
  join patients p on p.id = i.patient_id
  join clinics c  on c.id = i.clinic_id
  cross join lateral (select coalesce(sum(pm.amount), 0)::numeric(12,2) as amount from payments pm where pm.invoice_id = i.id) paid
 where ($1::text is null or i.status = $1::invoice_status)
   and ($2::date is null or (coalesce(i.issued_at, i.created_at) at time zone c.timezone)::date >= $2)
   and ($3::date is null or (coalesce(i.issued_at, i.created_at) at time zone c.timezone)::date <= $3)
   and ($4::bigint is null or i.id < $4)
 order by i.id desc
 limit $5;
