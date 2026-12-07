-- consultations/upsert: create the consultation for an appointment, or replace its fields.
-- Params: $1 clinic, $2 appointment, $3 chief complaint, $4 notes, $5 bp systolic, $6 bp diastolic, $7 pulse,
-- $8 temperature °C, $9 weight kg, $10 SpO2, $11 follow-up date.
-- DBMS concepts: INSERT … ON CONFLICT (appointment_id) DO UPDATE (upsert on the 1:0..1 unique key). The vitals
-- CHECK constraints (002) are the last line of defence behind the API's own validation.
insert into consultations (clinic_id, appointment_id, chief_complaint, notes, bp_systolic, bp_diastolic, pulse,
                           temperature_c, weight_kg, spo2, follow_up_date)
values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::date)
on conflict (appointment_id) do update
   set chief_complaint = excluded.chief_complaint,
       notes           = excluded.notes,
       bp_systolic     = excluded.bp_systolic,
       bp_diastolic    = excluded.bp_diastolic,
       pulse           = excluded.pulse,
       temperature_c   = excluded.temperature_c,
       weight_kg       = excluded.weight_kg,
       spo2            = excluded.spo2,
       follow_up_date  = excluded.follow_up_date
returning id::text;
