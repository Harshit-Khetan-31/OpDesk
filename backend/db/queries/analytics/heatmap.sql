-- analytics/heatmap: no-show rate for every weekday x hour cell that had visits.
-- Params: $1 from, $2 to (dates, inclusive, on appointments.visit_date), $3 doctor id or null, $4 department id or null.
-- DBMS concepts:
--   * GROUP BY on computed columns: the weekday (ISO: 1 = Monday ... 7 = Sunday) and the hour are taken from
--     slot_start converted to the CLINIC's timezone with AT TIME ZONE. A slot at 00:30 IST is 19:00 UTC of the
--     day before, so grouping in UTC would put it on the wrong weekday and hour.
--   * FILTER aggregate: count(*) FILTER (WHERE status = 'no_show') next to count(*) in the same pass.
--   * Only visits whose outcome is known (completed or no_show) are counted, the same rule as v_no_show_by_slot
--     (006_views.sql). That view has no date column, so it cannot answer "for this period"; this query applies
--     the same definition to the base table with the date range and the doctor / department filters.
--   * Optional filters ($n IS NULL OR ...), join to `clinics` for the timezone and to `doctors` for the department.
select extract(isodow from a.slot_start at time zone c.timezone)::int as weekday,
       extract(hour   from a.slot_start at time zone c.timezone)::int as hour,
       count(*)::int                                                  as total,
       (count(*) filter (where a.status = 'no_show'))::int            as no_shows,
       round(100.0 * count(*) filter (where a.status = 'no_show') / count(*), 1)::float8 as rate
  from appointments a
  join clinics c on c.id = a.clinic_id
  join doctors d on d.user_id = a.doctor_id
 where a.status in ('completed', 'no_show')
   and a.visit_date between $1::date and $2::date
   and ($3::bigint is null or a.doctor_id = $3::bigint)
   and ($4::bigint is null or d.department_id = $4::bigint)
 group by 1, 2
 order by 1, 2;
