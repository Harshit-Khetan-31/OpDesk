-- consultations/diagnoses_insert: insert the whole diagnosis list in one statement.
-- Params: $1 clinic, $2 consultation, $3 codes text[], $4 is_primary boolean[] (parallel arrays).
-- DBMS concepts: multi-row INSERT from unnest() of parallel arrays; the partial unique index
-- consultation_diagnoses_one_primary_uniq (002) guarantees at most one primary per consultation.
insert into consultation_diagnoses (clinic_id, consultation_id, icd_code, is_primary)
select $1, $2, d.code, d.is_primary
  from unnest($3::text[], $4::boolean[]) as d (code, is_primary);
