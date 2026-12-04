-- doctors/slots: the bookable slots of one doctor on one date.
-- Params: $1 doctor id, $2 date (YYYY-MM-DD, the clinic's local date).
-- How: take the schedule blocks for that weekday, cut each block into slot_minutes steps with
-- generate_series on the clinic's wall clock, convert each step to a timestamptz in the clinic's timezone,
-- then mark a slot unavailable if it already started or overlaps a live appointment of this doctor.
-- The overlap test (tstzrange && tstzrange) is the same one the exclusion constraint
-- appointments_no_overlap_excl enforces, and its GiST index answers it.
-- DBMS concepts: generate_series (set-returning function), LATERAL, range types and the && operator,
-- correlated NOT EXISTS subquery, time-zone conversion with AT TIME ZONE.
with doc as (
  select d.user_id, make_interval(mins => d.slot_minutes) as step, c.timezone as tz
    from doctors d
    join clinics c on c.id = d.clinic_id
   where d.user_id = $1
),
steps as (
  select g.local_start, g.local_start + doc.step as local_end, doc.tz
    from doc
    join doctor_schedules s
      on s.doctor_id = doc.user_id
     and s.weekday = extract(dow from $2::date)
    cross join lateral generate_series($2::date + s.start_time,
                                       $2::date + s.end_time - doc.step,
                                       doc.step) as g(local_start)
)
select (st.local_start at time zone st.tz) as slot_start,
       (st.local_end   at time zone st.tz) as slot_end,
       (st.local_start at time zone st.tz) > now()
       and not exists (
         select 1
           from appointments a
          where a.doctor_id = $1
            and a.status not in ('cancelled', 'no_show')
            and tstzrange(a.slot_start, a.slot_end, '[)')
                && tstzrange(st.local_start at time zone st.tz, st.local_end at time zone st.tz, '[)')
       ) as available
  from steps st
 order by st.local_start;
