-- beds/ward_map: every active bed of the clinic with its ward and, if occupied, the open admission.
-- Params: none (RLS limits rows to app.clinic_id).
-- DBMS concepts: LEFT JOIN on a filtered relation (open admissions only, so free beds keep a row with NULLs),
-- partial unique index admissions_bed_active_uniq guarantees at most one match per bed, inner joins for
-- the occupant's patient and doctor names, date arithmetic in SQL for the days a discharge would bill.
select w.id::text            as ward_id,
       w.name                as ward_name,
       w.ward_type::text     as ward_type,
       w.daily_rate::text    as daily_rate,
       b.id::text            as bed_id,
       b.bed_code,
       a.id::text            as admission_id,
       a.admitted_at,
       a.reason,
       p.id::text            as patient_id,
       p.full_name           as patient_name,
       p.mrn,
       u.id::text            as doctor_id,
       u.full_name           as doctor_name,
       case when a.id is null then null
            else greatest(1, ceil(extract(epoch from (now() - a.admitted_at)) / 86400.0)::int) end as days_so_far
  from wards w
  left join beds b       on b.ward_id = w.id and b.is_active
  left join admissions a on a.bed_id = b.id and a.discharged_at is null
  left join patients p   on p.id = a.patient_id
  left join users u      on u.id = a.admitting_doctor_id
 order by w.name, b.bed_code;
