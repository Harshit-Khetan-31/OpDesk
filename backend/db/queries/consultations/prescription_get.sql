-- consultations/prescription_get: the prescription of a consultation with its lines and medicine names.
-- Params: $1 consultation id (no row = none written).
-- DBMS concepts: correlated json_agg ordered by line_no over a join to the global medicines catalog.
select p.id::text, p.advice,
       coalesce((
         select json_agg(json_build_object(
                  'lineNo',       pi.line_no,
                  'medicineId',   pi.medicine_id::text,
                  'medicine',     m.brand_name || ' (' || m.generic_name || ' ' || m.strength || ')',
                  'dose',         pi.dose,
                  'frequency',    pi.frequency,
                  'durationDays', pi.duration_days,
                  'timing',       pi.timing,
                  'instructions', pi.instructions) order by pi.line_no)
           from prescription_items pi
           join medicines m on m.id = pi.medicine_id
          where pi.prescription_id = p.id), '[]'::json) as items
  from prescriptions p
 where p.consultation_id = $1;
