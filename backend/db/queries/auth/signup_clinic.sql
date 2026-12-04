-- auth/signup_clinic: create a clinic, its counters and its owner user in one transaction.
-- Params: $1 name, $2 slug, $3 city, $4 state, $5 phone (null ok), $6 owner full name, $7 owner email,
--         $8 bcrypt password hash.
-- Runs WITHOUT tenant context: signup_clinic() (005) is SECURITY DEFINER because the RLS policy on clinics
-- (id = app.clinic_id) cannot admit a clinic whose id does not exist yet. Raises 'slug_taken: …' (409).
-- DBMS concepts: stored function, transaction atomicity, SECURITY DEFINER with a pinned search_path.
select clinic_id::text as clinic_id, user_id::text as user_id
  from signup_clinic($1, $2, $3, $4, $5, $6, $7, $8);
