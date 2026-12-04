-- doctors/create_doctor: step 2, the specialised row sharing the user's primary key.
-- Params: $1 user id, $2 clinic id, $3 department id, $4 medical reg no, $5 qualification, $6 fee,
-- $7 slot minutes, $8 room label or null, $9 experience years or null.
-- doctors_department_fk (composite, same clinic) → 23503 → 404; doctors_clinic_reg_uniq → 23505 → 409.
insert into doctors (user_id, clinic_id, department_id, medical_reg_no, qualification, consultation_fee,
                     slot_minutes, room_label, experience_years)
values ($1, $2, $3, $4, $5, $6, $7, $8, $9);
