-- beds/admit: open an admission.
-- Params: $1 clinic id, $2 patient id, $3 bed id, $4 admitting doctor (user) id, $5 reason or null.
-- DBMS concepts: composite same-clinic foreign keys (patient, bed, doctor of another clinic → 23503),
-- partial unique indexes on open admissions (bed already taken → 23505 admissions_bed_active_uniq,
-- patient already in a bed → 23505 admissions_patient_active_uniq). The database, not the app, decides races.
insert into admissions (clinic_id, patient_id, bed_id, admitting_doctor_id, reason)
values ($1, $2, $3, $4, $5)
returning id::text;
