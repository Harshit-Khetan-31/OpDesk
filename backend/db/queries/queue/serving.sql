-- queue/serving: is this doctor already seeing someone today? (run after queue/lock_doctor)
-- Params: $1 doctor id.
select a.id::text
  from appointments a
 where a.doctor_id = $1
   and a.visit_date = (select (now() at time zone c.timezone)::date from clinics c where c.id = app_clinic_id())
   and a.status = 'in_consultation'
 limit 1;
