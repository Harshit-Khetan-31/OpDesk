-- appointments/list: the day list (or one appointment) with patient and doctor names.
-- Params: $1 date or null (= today on the clinic's wall clock), $2 doctor id or null, $3 statuses text[] or
-- null (all), $4 appointment id or null (then $1 is ignored: used to return one row after a change).
-- DBMS concepts: 4-table inner join (appointments ⋈ patients ⋈ users ⋈ doctors), scalar subquery for
-- "today" in the clinic timezone (`now() at time zone clinics.timezone`), optional filters written as
-- ($n is null or …), `= any($3::appointment_status[])` for a multi-value filter. RLS limits every table
-- to the session's clinic; appointments_clinic_date_status_idx (clinic_id, visit_date, status) serves it.
select a.id::text,
       a.patient_id::text,
       p.full_name   as patient_name,
       p.mrn,
       a.doctor_id::text,
       du.full_name  as doctor_name,
       d.room_label,
       a.slot_start,
       a.slot_end,
       a.visit_date,
       a.token_no,
       a.status,
       a.source,
       a.reason,
       a.checked_in_at,
       a.called_at,
       a.completed_at,
       a.cancelled_at
  from appointments a
  join patients p on p.id = a.patient_id
  join users du   on du.id = a.doctor_id
  join doctors d  on d.user_id = a.doctor_id
 where case when $4::bigint is not null
            then a.id = $4
            else a.visit_date = coalesce($1::date,
                   (select (now() at time zone c.timezone)::date from clinics c where c.id = app_clinic_id()))
        end
   and ($2::bigint is null or a.doctor_id = $2)
   and ($3::text[] is null or a.status = any ($3::appointment_status[]))
 order by du.full_name, a.token_no;
