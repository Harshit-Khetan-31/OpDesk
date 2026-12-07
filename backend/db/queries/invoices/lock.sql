-- invoices/lock: lock one invoice for a change and report its status and line count (no row = not in this clinic).
-- Params: $1 invoice id. DBMS concepts: SELECT … FOR UPDATE; payment_apply (004) takes the same lock, so adding
-- a line, issuing and paying are all serialized per invoice.
select i.status::text, (select count(*) from invoice_items ii where ii.invoice_id = i.id)::int as item_count
  from invoices i
 where i.id = $1
   for update;
