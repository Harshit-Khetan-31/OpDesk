-- doctors/schedule_insert: step 2, all new blocks in one statement from three parallel arrays.
-- Params: $1 clinic id, $2 doctor id, $3 smallint[] weekdays, $4 time[] starts, $5 time[] ends.
-- doctor_schedules_no_overlap_excl (EXCLUDE USING gist on a timerange) → 23P01 → 409 if blocks overlap.
-- DBMS concepts: multi-row INSERT … SELECT from unnest(), exclusion constraint.
insert into doctor_schedules (clinic_id, doctor_id, weekday, start_time, end_time)
select $1, $2, b.weekday, b.start_time, b.end_time
  from unnest($3::smallint[], $4::time[], $5::time[]) as b(weekday, start_time, end_time)
returning weekday, to_char(start_time, 'HH24:MI') as start_time, to_char(end_time, 'HH24:MI') as end_time;
