-- beds/get_admission: one admission with patient, bed, ward and doctor.
-- Params: $1 admission id. DBMS concepts: four-way inner join over composite same-clinic keys.
select a.id::text, a.admitted_at, a.reason,
       p.id::text as patient_id, p.full_name as patient_name, p.mrn,
       b.id::text as bed_id, b.bed_code, w.name as ward_name,
       u.id::text as doctor_id, u.full_name as doctor_name,
       greatest(1, ceil(extract(epoch from (coalesce(a.discharged_at, now()) - a.admitted_at)) / 86400.0)::int) as days_so_far
  from admissions a
  join patients p on p.id = a.patient_id
  join beds b     on b.id = a.bed_id
  join wards w    on w.id = b.ward_id
  join users u    on u.id = a.admitting_doctor_id
 where a.id = $1;
