-- staff/get: one staff user by id (patients excluded). Params: $1 user id. RLS limits it to the clinic.
select id::text, full_name, email, phone, role, is_active, last_login_at, created_at
  from users
 where id = $1
   and role <> 'patient';
