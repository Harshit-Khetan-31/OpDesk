-- queue/today: one row per active doctor with today's queue, built from correlated subqueries.
-- Params: $1 doctor id or null (all active doctors of the clinic).
-- "Today" is the date on the clinic's wall clock (clinics.timezone), not the server's.
-- DBMS concepts: CTE for the clinic-local date, correlated scalar subqueries (now serving = lowest token in
-- consultation), correlated json_agg with ORDER BY (the waiting list in token order), conditional counts with
-- FILTER, avg() of a timestamp difference (EXTRACT(EPOCH …)), optional filter ($1 is null or …).
-- RLS limits every table to the session's clinic; appointments_token_uniq (doctor_id, visit_date, token_no)
-- serves each correlated lookup.
with t as (
  select (now() at time zone c.timezone)::date as day
    from clinics c
   where c.id = app_clinic_id()
)
select d.user_id::text                       as doctor_id,
       u.full_name                           as name,
       d.room_label                          as room,
       (select json_build_object(
                 'appointmentId', a.id::text,
                 'tokenNo',       a.token_no,
                 'patientName',   p.full_name,
                 'since',         a.called_at)
          from appointments a
          join patients p on p.id = a.patient_id
         where a.doctor_id = d.user_id and a.visit_date = t.day and a.status = 'in_consultation'
         order by a.token_no
         limit 1)                            as now_serving,
       coalesce((select json_agg(json_build_object(
                           'appointmentId', a.id::text,
                           'tokenNo',       a.token_no,
                           'patientName',   p.full_name,
                           'checkedInAt',   a.checked_in_at)
                         order by a.token_no)
                   from appointments a
                   join patients p on p.id = a.patient_id
                  where a.doctor_id = d.user_id and a.visit_date = t.day and a.status = 'checked_in'),
                '[]'::json)                  as waiting,
       (select count(*) filter (where a.status = 'booked')
          from appointments a
         where a.doctor_id = d.user_id and a.visit_date = t.day)::int    as booked_count,
       (select count(*) filter (where a.status = 'completed')
          from appointments a
         where a.doctor_id = d.user_id and a.visit_date = t.day)::int    as completed_count,
       (select round(avg(extract(epoch from (a.called_at - a.checked_in_at)) / 60))
          from appointments a
         where a.doctor_id = d.user_id and a.visit_date = t.day
           and a.called_at is not null and a.checked_in_at is not null)::int as avg_wait_minutes
  from doctors d
  join users u on u.id = d.user_id
  cross join t
 where u.is_active
   and ($1::bigint is null or d.user_id = $1)
 order by u.full_name;
