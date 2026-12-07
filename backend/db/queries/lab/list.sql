-- lab/list: the lab worklist (or one order) with patient, doctor and tests.
-- Params: $1 status or null (all), $2 order id or null (the worklist). Newest first, at most 100.
-- DBMS concepts: 4-table join (lab_orders ⋈ consultations ⋈ appointments ⋈ patients) + users for the doctor,
-- correlated json_agg for the tests, optional filters. lab_orders_clinic_status_idx (clinic_id, status) serves it.
select lo.id::text, lo.status::text, lo.ordered_at,
       a.id::text as appointment_id, p.id::text as patient_id, p.full_name as patient_name, p.mrn,
       du.full_name as doctor_name,
       coalesce((
         select json_agg(json_build_object(
                  'labTestId',      i.lab_test_id::text,
                  'code',           t.code,
                  'name',           t.name,
                  'priceAtOrder',   i.price_at_order::text,
                  'resultValue',    i.result_value,
                  'isAbnormal',     i.is_abnormal,
                  'unit',           t.unit,
                  'referenceRange', t.reference_range) order by t.code)
           from lab_order_items i
           join lab_tests t on t.id = i.lab_test_id
          where i.lab_order_id = lo.id), '[]'::json) as items
  from lab_orders lo
  join consultations c on c.id = lo.consultation_id
  join appointments a  on a.id = c.appointment_id
  join patients p      on p.id = a.patient_id
  join users du        on du.id = a.doctor_id
 where ($1::text is null or lo.status = $1::lab_order_status)
   and ($2::bigint is null or lo.id = $2)
 order by lo.ordered_at desc, lo.id desc
 limit 100;
