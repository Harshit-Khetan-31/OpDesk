-- beds/billed_days: the number of bed-days on a discharge invoice (its single 'bed' line).
-- Params: $1 invoice id. Run as a separate statement after beds/discharge, because a statement's snapshot
-- does not see rows inserted by a function it calls.
select ii.quantity::int as days
  from invoice_items ii
 where ii.invoice_id = $1 and ii.item_type = 'bed';
