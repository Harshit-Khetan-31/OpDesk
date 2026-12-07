-- consultations/complete_invoice: issue the OPD invoice for the visit (consultation fee + the lab tests ordered).
-- Params: $1 appointment id. Runs generate_opd_invoice() (005) in the caller's transaction, so the status change
-- to completed and the invoice are all-or-nothing.
select (x.inv).id::text as id, (x.inv).invoice_no, (x.inv).total::text as total
  from (select generate_opd_invoice($1::bigint) as inv) x;
