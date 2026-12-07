-- invoices/items: the lines of an invoice in order. Params: $1 invoice id.
-- amount is the generated column quantity × unit_price (rounded in SQL).
select line_no, item_type::text, description, quantity::text, unit_price::text, amount::text
  from invoice_items
 where invoice_id = $1
 order by line_no;
