-- consultations/icd_known: which of these ICD codes exist? (global catalog)
-- Params: $1 codes text[].
select code from icd_codes where code = any ($1::text[]);
