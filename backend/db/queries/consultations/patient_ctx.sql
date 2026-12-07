-- consultations/patient_ctx: the patient header shown beside a consultation, with allergies.
-- Params: $1 patient id. DBMS concepts: correlated json_agg for the multivalued attribute (patient_allergies).
select p.id::text, p.full_name, p.mrn, p.date_of_birth, p.gender::text, p.blood_group::text,
       coalesce((select json_agg(json_build_object('allergen', a.allergen, 'severity', a.severity::text, 'notes', a.notes)
                                 order by a.allergen)
                   from patient_allergies a where a.patient_id = p.id), '[]'::json) as allergies
  from patients p
 where p.id = $1;
