-- doctors/create_user: step 1 of creating a doctor (ISA: the user row first, then the doctors row, in one
-- transaction). Params: $1 clinic id, $2 full name, $3 email, $4 phone or null, $5 bcrypt hash.
insert into users (clinic_id, full_name, email, phone, role, password_hash)
values ($1, $2, $3, $4, 'doctor', $5)
returning id::text;
