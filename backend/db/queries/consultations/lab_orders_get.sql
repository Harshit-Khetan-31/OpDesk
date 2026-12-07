-- consultations/lab_orders_get: a consultation's lab orders with their tests, results and prices.
-- Params: $1 consultation id. DBMS concepts: correlated json_agg over a join to lab_tests.
select lo.id::text, lo.status::text, lo.ordered_at,
       coalesce((
         select json_agg(json_build_object(
                  'labTestId',    i.lab_test_id::text,
                  'code',         t.code,
                  'name',         t.name,
                  'priceAtOrder', i.price_at_order::text,
                  'resultValue',  i.result_value,
                  'isAbnormal',   i.is_abnormal) order by t.code)
           from lab_order_items i
           join lab_tests t on t.id = i.lab_test_id
          where i.lab_order_id = lo.id), '[]'::json) as items
  from lab_orders lo
 where lo.consultation_id = $1
 order by lo.id;
