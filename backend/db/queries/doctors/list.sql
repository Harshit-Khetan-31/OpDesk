-- doctors/list: doctors with their user row, department and weekly schedule.
-- Params: $1 department id or null (all departments), $2 doctor id or null (all doctors).
-- DBMS concepts: ISA join (doctors.user_id = users.id), 3-table inner join, correlated subquery building a
-- JSON array per doctor (json_agg ordered), optional filters written as ($n is null or col = $n).
select u.id::text,
       u.full_name,
       u.email,
       u.phone,
       u.is_active,
       d.department_id::text,
       dep.name                     as department_name,
       d.medical_reg_no,
       d.qualification,
       d.consultation_fee,
       d.slot_minutes,
       d.room_label,
       d.experience_years,
       coalesce((
         select json_agg(json_build_object(
                  'weekday',   s.weekday,
                  'startTime', to_char(s.start_time, 'HH24:MI'),
                  'endTime',   to_char(s.end_time, 'HH24:MI'))
                order by s.weekday, s.start_time)
           from doctor_schedules s
          where s.doctor_id = d.user_id
       ), '[]'::json)               as schedule
  from doctors d
  join users u         on u.id = d.user_id
  join departments dep on dep.id = d.department_id
 where ($1::bigint is null or d.department_id = $1)
   and ($2::bigint is null or d.user_id = $2)
 order by u.full_name;
