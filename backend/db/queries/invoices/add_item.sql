-- invoices/add_item: append a line numbered after the current last one.
-- Params: $1 invoice id, $2 item type, $3 description, $4 quantity, $5 unit price.
-- The triggers keep the invoice honest: invoice_items_lock (004) refuses a non-draft invoice, invoice_recalc
-- re-sums the subtotal, invoices_total recomputes the total. The caller holds the invoice lock (invoices/lock),
-- so two concurrent additions cannot pick the same line number.
insert into invoice_items (invoice_id, line_no, clinic_id, item_type, description, quantity, unit_price)
select i.id,
       coalesce((select max(ii.line_no) from invoice_items ii where ii.invoice_id = i.id), 0) + 1,
       i.clinic_id, $2::invoice_item_type, $3, $4::numeric, $5::numeric
  from invoices i
 where i.id = $1;
