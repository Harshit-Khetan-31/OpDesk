-- consultations/gate_by_appointment: who owns this visit and is it open? Locks the appointment row.
-- Params: $1 appointment id. No row = not in this clinic (RLS).
-- DBMS concepts: SELECT … FOR UPDATE on the appointment as the serialization point: every consultation write and
-- the "complete" step queue up on this row, so a prescription edit can never slip in after the visit completed.
select a.id::text as appointment_id, a.doctor_id::text, a.patient_id::text, a.status::text
  from appointments a
 where a.id = $1
   for update;
