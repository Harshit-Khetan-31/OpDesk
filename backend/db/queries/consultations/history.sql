-- consultations/history: the patient's last 3 completed visits before this one.
-- Params: $1 patient id, $2 appointment id to leave out.
-- DBMS concepts: LEFT JOIN from appointments to the consultation, scalar subquery for the primary diagnosis,
-- ORDER BY … LIMIT 3. appointments_patient_idx (clinic_id, patient_id) finds the patient's visits.
select a.id::text as appointment_id, a.visit_date, du.full_name as doctor_name, c.chief_complaint,
       (select cd.icd_code || ' ' || i.title
          from consultation_diagnoses cd join icd_codes i on i.code = cd.icd_code
         where cd.consultation_id = c.id and cd.is_primary) as diagnosis
  from appointments a
  join users du on du.id = a.doctor_id
  left join consultations c on c.appointment_id = a.id
 where a.patient_id = $1 and a.id <> $2 and a.status = 'completed'
 order by a.visit_date desc, a.token_no desc
 limit 3;
