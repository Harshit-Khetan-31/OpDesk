-- auth/session_user: re-check the signed-in user on every authenticated request.
-- Params: $1 user id. Runs inside withTenant (the JWT's clinic), so RLS also guarantees the user belongs to it.
-- The role comes from here, not from the JWT, so a role change or deactivation applies immediately.
-- DBMS concepts: primary-key lookup under Row-Level Security.
select role, is_active
  from users
 where id = $1;
