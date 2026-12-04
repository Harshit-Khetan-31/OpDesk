-- auth/me: the signed-in user and their clinic.
-- Params: $1 user id. Runs inside withTenant; RLS on both tables limits rows to the session's clinic.
-- DBMS concepts: inner join on a foreign key (users.clinic_id → clinics.id).
select u.id::text  as user_id,
       u.full_name,
       u.email,
       u.role,
       c.id::text  as clinic_id,
       c.name      as clinic_name,
       c.slug,
       c.timezone
  from users u
  join clinics c on c.id = u.clinic_id
 where u.id = $1;
