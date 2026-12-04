-- staff/create: add an admin or receptionist. Params: $1 clinic id (from the session), $2 full name,
-- $3 email (lower-case), $4 phone or null, $5 role, $6 bcrypt hash.
-- users_clinic_email_uniq → 23505 (409); the RLS WITH CHECK guarantees $1 is the session's clinic.
insert into users (clinic_id, full_name, email, phone, role, password_hash)
values ($1, $2, $3, $4, $5, $6)
returning id::text, full_name, email, phone, role, is_active, last_login_at, created_at;
