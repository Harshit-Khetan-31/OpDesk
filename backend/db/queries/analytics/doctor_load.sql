-- analytics/doctor_load: one row per doctor for the period: visits booked / completed / missed, average
-- consultation length and average wait.
-- Params: $1 from, $2 to (dates, inclusive, on appointments.visit_date), $3 doctor id or null, $4 department id or null.
-- DBMS concepts:
--   * VIEW REUSE: v_doctor_load (006_views.sql) is per doctor per DAY; the counts are summed over the days with
--     GROUP BY (a count is safe to add up).
--   * AVERAGES ARE NOT ADDED UP: an average of the daily averages would be wrong (a day with 1 visit would weigh as
--     much as a day with 30). The exact averages are therefore taken straight from the appointments in a second
--     CTE, aggregated per doctor BEFORE the join, so the join is 1:1 and no row is multiplied.
--   * Optional filters written as ($n IS NULL OR column = $n); the department filter joins `doctors`.
--   * Ordering with a tie-break (completed DESC, name, id) so the result order is deterministic.
-- Another clinic's doctor / department id matches nothing (RLS), so the result is empty.
with load as (
  select l.doctor_id, l.doctor_name, l.department,
         sum(l.booked)::int    as booked,
         sum(l.completed)::int as completed,
         sum(l.no_shows)::int  as no_shows
    from v_doctor_load l
    join doctors d on d.user_id = l.doctor_id
   where l.visit_date between $1::date and $2::date
     and ($3::bigint is null or l.doctor_id = $3::bigint)
     and ($4::bigint is null or d.department_id = $4::bigint)
   group by l.doctor_id, l.doctor_name, l.department
),
times as (
  select a.doctor_id,
         round(avg(extract(epoch from (a.completed_at - a.called_at)) / 60)    filter (where a.status = 'completed'), 1) as avg_consult_minutes,
         round(avg(extract(epoch from (a.called_at - a.checked_in_at)) / 60)   filter (where a.called_at is not null), 1) as avg_wait_minutes
    from appointments a
   where a.visit_date between $1::date and $2::date
     and ($3::bigint is null or a.doctor_id = $3::bigint)
   group by a.doctor_id
)
select load.doctor_id::text as doctor_id, load.doctor_name as name, load.department,
       load.booked, load.completed, load.no_shows,
       t.avg_consult_minutes::float8 as avg_consult_minutes,
       t.avg_wait_minutes::float8    as avg_wait_minutes
  from load
  left join times t on t.doctor_id = load.doctor_id
 order by load.completed desc, load.doctor_name, load.doctor_id;
