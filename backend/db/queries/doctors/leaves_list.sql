-- doctors/leaves_list: a doctor's leave days from today (clinic timezone) onward.
-- Params: $1 doctor id.
select l.id::text, l.leave_date, l.reason
  from doctor_leaves l
  join clinics c on c.id = l.clinic_id
 where l.doctor_id = $1
   and l.leave_date >= (now() at time zone c.timezone)::date
 order by l.leave_date;
