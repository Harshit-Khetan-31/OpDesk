-- staff/update: change role and/or active flag; null keeps the current value.
-- Params: $1 user id, $2 role or null, $3 is_active or null.
-- DBMS concepts: UPDATE with COALESCE for partial updates.
update users
   set role      = coalesce($2::user_role, role),
       is_active = coalesce($3::boolean, is_active)
 where id = $1
   and role <> 'patient'
returning id::text, full_name, email, phone, role, is_active, last_login_at, created_at;
