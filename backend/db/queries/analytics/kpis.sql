-- analytics/kpis: the headline numbers of the dashboard, for the period and the previous period, in one round trip.
-- Params: $1 from, $2 to, $3 prev_from, $4 prev_to (dates, inclusive, clinic timezone; prev_to = from - 1),
--         $5 doctor id or null, $6 department id or null.
-- DBMS concepts:
--   * VIEW REUSE: revenue is read from v_daily_revenue (006_views.sql), which already sums payments per day
--     in the clinic timezone and never counts an invoice with three payments three times; bed occupancy is read
--     from v_bed_occupancy. Both views are security_invoker, so Row-Level Security limits them to this clinic.
--   * FILTER aggregates: one pass over the rows computes the current AND the previous period
--     (count(*) FILTER (WHERE is_current AND status = 'completed'), ...), instead of running the query twice.
--   * CTEs: one named step per figure, joined at the end (each CTE returns exactly one row, so the cross joins
--     cannot multiply rows).
--   * NULLIF: a rate with nothing to divide is NULL, not a division error and not a fake 0.
-- Revenue and beds ignore the doctor / department filter on purpose (payments are not tied to a doctor and
-- occupancy is "now"). A doctor or department of another clinic matches no rows (RLS), so visits are 0.
with rev as (
  select coalesce(sum(r.collected) filter (where r.day between $1::date and $2::date), 0)::numeric(12,2) as revenue,
         coalesce(sum(r.collected) filter (where r.day between $3::date and $4::date), 0)::numeric(12,2) as revenue_prev
    from v_daily_revenue r
   where r.day between $3::date and $2::date
),
scoped as (
  -- visits of both periods; is_current splits them (the previous period ends the day before `from`)
  select a.status, a.checked_in_at, a.called_at, (a.visit_date >= $1::date) as is_current
    from appointments a
    join doctors d on d.user_id = a.doctor_id
   where a.visit_date between $3::date and $2::date
     and ($5::bigint is null or a.doctor_id = $5::bigint)
     and ($6::bigint is null or d.department_id = $6::bigint)
),
cnt as (
  select count(*) filter (where is_current and status = 'completed')      as visits,
         count(*) filter (where not is_current and status = 'completed')  as visits_prev,
         count(*) filter (where is_current and status = 'no_show')        as no_shows,
         count(*) filter (where not is_current and status = 'no_show')    as no_shows_prev,
         -- minutes between check-in and being called, averaged over the visits that were called
         round(avg(extract(epoch from (called_at - checked_in_at)) / 60)
                 filter (where is_current and called_at is not null and checked_in_at is not null)) as avg_wait
    from scoped
),
beds as (
  select round(100.0 * sum(b.occupied) / nullif(sum(b.beds), 0), 1) as occupancy
    from v_bed_occupancy b
)
select rev.revenue::text                                                                as revenue,
       rev.revenue_prev::text                                                           as revenue_prev,
       cnt.visits::int                                                                  as visits,
       cnt.visits_prev::int                                                             as visits_prev,
       round(100.0 * cnt.no_shows      / nullif(cnt.no_shows + cnt.visits, 0), 1)::float8           as no_show_rate,
       round(100.0 * cnt.no_shows_prev / nullif(cnt.no_shows_prev + cnt.visits_prev, 0), 1)::float8 as no_show_rate_prev,
       cnt.avg_wait::int                                                                as avg_wait_minutes,
       beds.occupancy::float8                                                           as bed_occupancy
  from rev
 cross join cnt
 cross join beds;
