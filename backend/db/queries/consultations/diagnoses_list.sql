-- consultations/diagnoses_list: a consultation's diagnoses with their ICD titles, primary first.
-- Params: $1 consultation id. DBMS concepts: inner join to the global ICD catalog.
select cd.icd_code, i.title, cd.is_primary
  from consultation_diagnoses cd
  join icd_codes i on i.code = cd.icd_code
 where cd.consultation_id = $1
 order by cd.is_primary desc, cd.icd_code;
