-- patients/create: register a patient. The MRN is left null so the BEFORE INSERT trigger
-- patients_assign_mrn (001) fills it from next_mrn(): a locked per-clinic counter, gap-free.
-- Params: $1 clinic id, $2 full name, $3 gender, $4 date of birth, $5 phone, $6 email, $7 address line,
-- $8 city, $9 pincode, $10 blood group, $11 emergency contact name, $12 emergency contact phone.
-- DBMS concepts: INSERT … RETURNING, trigger-generated key, CHECK constraints as the last line of defence.
insert into patients (clinic_id, full_name, gender, date_of_birth, phone, email, address_line, city, pincode,
                      blood_group, emergency_contact_name, emergency_contact_phone)
values ($1, $2, $3::gender, $4::date, $5, $6, $7, $8, $9, $10::blood_group, $11, $12)
returning id::text, mrn;
