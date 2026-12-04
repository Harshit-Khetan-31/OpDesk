-- auth/find_user: the login lookup by clinic slug + email.
-- Params: $1 clinic slug, $2 email (compared lower-cased inside the function).
-- Runs WITHOUT tenant context: before login nobody knows the clinic id, so RLS would hide every user from
-- opdesk_app. auth_find_user() (005) is SECURITY DEFINER and returns only the five columns login needs.
-- (T2.2's prompt calls this function auth_lookup; it was built in T1.8 as auth_find_user.)
-- DBMS concepts: SECURITY DEFINER function, join, least privilege (narrow result).
select user_id::text as user_id, clinic_id::text as clinic_id, role, password_hash, is_active
  from auth_find_user($1, $2);
