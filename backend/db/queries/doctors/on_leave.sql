-- doctors/on_leave: is the doctor on leave on $2? Params: $1 doctor id, $2 date.
select exists (select 1 from doctor_leaves where doctor_id = $1 and leave_date = $2::date) as on_leave;
