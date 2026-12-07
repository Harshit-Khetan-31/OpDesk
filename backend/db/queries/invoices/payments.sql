-- invoices/payments: payments of an invoice, oldest first, with who received them. Params: $1 invoice id.
select pm.id::text, pm.amount::text, pm.method::text, pm.reference, pm.paid_at, u.full_name as received_by
  from payments pm
  join users u on u.id = pm.received_by
 where pm.invoice_id = $1
 order by pm.paid_at, pm.id;
