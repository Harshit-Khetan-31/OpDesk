-- invoices/pay: record a payment. Params: $1 clinic, $2 invoice, $3 amount, $4 method, $5 reference, $6 received by.
-- DBMS concepts: the AFTER INSERT trigger payment_apply (004) locks the invoice, rejects an overpayment with
-- `overpayment:` (rolling this INSERT back) and moves the status to partially_paid / paid.
insert into payments (clinic_id, invoice_id, amount, method, reference, received_by)
values ($1, $2, $3::numeric, $4::payment_method, $5, $6);
