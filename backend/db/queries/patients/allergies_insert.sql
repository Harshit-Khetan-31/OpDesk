-- patients/allergies_insert: insert a whole allergy list in one statement.
-- Params: $1 clinic id, $2 patient id, $3 allergens text[], $4 severities text[], $5 notes text[].
-- DBMS concepts: multi-row INSERT from unnest() of parallel arrays (one round trip, one statement);
-- the composite FK (clinic_id, patient_id) keeps the rows in the patient's clinic.
insert into patient_allergies (clinic_id, patient_id, allergen, severity, notes)
select $1, $2, a.allergen, a.severity::allergy_severity, a.notes
  from unnest($3::text[], $4::text[], $5::text[]) as a (allergen, severity, notes);
