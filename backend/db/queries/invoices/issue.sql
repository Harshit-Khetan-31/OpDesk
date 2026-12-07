-- invoices/issue: draft → issued, stamping the issue time. Params: $1 invoice id.
-- invoices_issued_chk (003) requires issued_at for every non-draft status.
update invoices set status = 'issued', issued_at = now() where id = $1 and status = 'draft';
