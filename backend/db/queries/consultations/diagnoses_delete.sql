-- consultations/diagnoses_delete: clear a consultation's diagnoses before they are replaced (same transaction).
-- Params: $1 consultation id.
delete from consultation_diagnoses where consultation_id = $1;
