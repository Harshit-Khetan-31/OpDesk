-- consultations/get: the consultation of one appointment (no row = not written yet).
-- Params: $1 appointment id. Vitals come back as numbers (float8), never strings; money is not involved here.
select c.id::text, c.appointment_id::text, c.chief_complaint, c.notes,
       c.bp_systolic, c.bp_diastolic, c.pulse,
       c.temperature_c::float8 as temperature_c, c.weight_kg::float8 as weight_kg, c.spo2,
       c.follow_up_date
  from consultations c
 where c.appointment_id = $1;
