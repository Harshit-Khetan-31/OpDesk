-- doctors/update_doctor: the doctor-side fields; null keeps the value.
-- Params: $1 user id, $2 department id, $3 qualification, $4 fee, $5 slot minutes, $6 room label,
-- $7 experience years.
update doctors
   set department_id    = coalesce($2::bigint, department_id),
       qualification    = coalesce($3, qualification),
       consultation_fee = coalesce($4::numeric, consultation_fee),
       slot_minutes     = coalesce($5::smallint, slot_minutes),
       room_label       = coalesce($6, room_label),
       experience_years = coalesce($7::smallint, experience_years)
 where user_id = $1
returning user_id::text;
