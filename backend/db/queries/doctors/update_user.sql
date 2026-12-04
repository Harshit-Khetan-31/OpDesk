-- doctors/update_user: the user-side fields of a doctor; null keeps the value.
-- Params: $1 doctor user id, $2 full name, $3 phone, $4 is_active. Returns the id if the doctor exists.
update users u
   set full_name = coalesce($2, u.full_name),
       phone     = coalesce($3, u.phone),
       is_active = coalesce($4::boolean, u.is_active)
 where u.id = $1
   and u.role = 'doctor'
returning u.id::text;
