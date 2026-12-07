-- appointments/doctor_of: which doctor an appointment belongs to (no row = not in this clinic).
-- Params: $1 appointment id.
select doctor_id::text from appointments where id = $1;
