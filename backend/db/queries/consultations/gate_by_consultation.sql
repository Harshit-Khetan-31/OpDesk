-- consultations/gate_by_consultation: the same gate, entered through a consultation id.
-- Params: $1 consultation id. Locks the appointment row (not the consultation).
select a.id::text as appointment_id, a.doctor_id::text, a.patient_id::text, a.status::text, c.id::text as consultation_id
  from consultations c
  join appointments a on a.id = c.appointment_id
 where c.id = $1
   for update of a;
