-- patients/allergies_delete: remove a patient's allergy list before it is replaced (same transaction).
-- Params: $1 patient id.
delete from patient_allergies where patient_id = $1;
