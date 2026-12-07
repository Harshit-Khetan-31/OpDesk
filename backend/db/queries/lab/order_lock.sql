-- lab/order_lock: lock one lab order for a result entry (no row = not in this clinic).
-- Params: $1 order id. DBMS concepts: SELECT … FOR UPDATE, so two technicians entering the last two results
-- together cannot both think the order is still open.
select status::text from lab_orders where id = $1 for update;
