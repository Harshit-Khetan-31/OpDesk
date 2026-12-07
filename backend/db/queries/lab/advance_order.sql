-- lab/advance_order: move the order forward after a result: sample_collected while tests are pending,
-- resulted (with resulted_at) once every test has a result. Params: $1 order id.
-- DBMS concepts: NOT EXISTS as "all rows satisfy", CASE in an UPDATE; lab_orders_times_chk keeps the times ordered.
update lab_orders lo
   set status       = case when not exists (select 1 from lab_order_items i where i.lab_order_id = lo.id and i.result_value is null)
                           then 'resulted'::lab_order_status else 'sample_collected'::lab_order_status end,
       collected_at = coalesce(lo.collected_at, now()),
       resulted_at  = case when not exists (select 1 from lab_order_items i where i.lab_order_id = lo.id and i.result_value is null)
                           then now() else null end
 where lo.id = $1 and lo.status <> 'cancelled'
returning lo.status::text;
