-- doctors/leave_create. Params: $1 clinic id, $2 doctor id, $3 date, $4 reason or null.
-- doctor_leaves_doctor_date_uniq → 23505 → 409.
insert into doctor_leaves (clinic_id, doctor_id, leave_date, reason)
values ($1, $2, $3, $4)
returning id::text, leave_date, reason;
