-- beds/discharge: discharge a patient and bill the stay, in one call.
-- Params: $1 admission id.
-- DBMS concepts: stored procedure discharge_patient() (005): FOR UPDATE lock on the admission, stamps
-- discharged_at, inserts an invoice and one bed line (days × ward rate), issues it; the whole thing is
-- atomic with the surrounding transaction (any failure rolls all of it back). Raises P0001 not_found /
-- already_discharged. The bed line amount is a generated column; the invoice total comes from triggers (004).
select d.id::text as invoice_id, d.invoice_no, d.total::text
  from discharge_patient($1) d;
