-- lab/set_result: store one test's result. Params: $1 order id, $2 test id, $3 result text, $4 abnormal flag.
-- Returns a row when that test belongs to the order.
update lab_order_items
   set result_value = $3, is_abnormal = $4
 where lab_order_id = $1 and lab_test_id = $2
returning lab_test_id::text;
