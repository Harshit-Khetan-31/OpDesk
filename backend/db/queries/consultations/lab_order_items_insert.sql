-- consultations/lab_order_items_insert: add tests to an order, copying today's catalog price.
-- Params: $1 clinic, $2 order, $3 test ids bigint[]. Returns the ids that were added (inactive or unknown tests
-- are simply absent, and the service compares counts).
-- DBMS concepts: INSERT … SELECT; price_at_order is a historical fact copied at order time (NORMALIZATION §7),
-- so a later change of lab_tests.price never changes an existing bill.
insert into lab_order_items (lab_order_id, lab_test_id, clinic_id, price_at_order)
select $2, lt.id, $1, lt.price
  from lab_tests lt
 where lt.id = any ($3::bigint[]) and lt.is_active
returning lab_test_id::text;
