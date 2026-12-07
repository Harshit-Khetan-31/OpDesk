-- analytics/revenue_trend: one row per day of the period and of the previous period, money invoiced and collected.
-- Params: $1 from, $2 to, $3 prev_from, $4 prev_to (dates, inclusive, clinic timezone).
-- DBMS concepts:
--   * generate_series ZERO-FILL: the calendar is generated first (every day of both periods) and the view is
--     LEFT JOINed to it, so a day without invoices or payments still appears, as 0.00. Without the generated
--     calendar those days would be missing and a chart could not line the two periods up by position.
--   * VIEW REUSE: v_daily_revenue (006_views.sql) holds one row per clinic per day: `invoiced` by issue date,
--     `collected` by payment date, both in the clinic timezone (a FULL OUTER JOIN inside the view keeps days that
--     only have payments or only have invoices).
--   * UNION ALL of two generated calendars, tagged with a series name; the service splits them into
--     `points` and `previous`.
-- Integer series (0 .. days-1) added to the start date avoids time-zone surprises that a timestamp series has.
with calendar as (
  select 'current'::text as series, $1::date + n as day from generate_series(0, $2::date - $1::date) as n
  union all
  select 'previous'::text,          $3::date + n        from generate_series(0, $4::date - $3::date) as n
)
select cal.series,
       cal.day,
       coalesce(r.invoiced, 0)::numeric(12,2)::text  as invoiced,
       coalesce(r.collected, 0)::numeric(12,2)::text as collected
  from calendar cal
  left join v_daily_revenue r on r.day = cal.day
 order by (cal.series = 'previous'), cal.day;   -- false sorts first: the current series, then the previous one
