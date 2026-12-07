-- appointments/own_patient: the patient record linked to a patient login (patients.user_id, 1:1).
-- Params: $1 user id.
select id::text from patients where user_id = $1;
