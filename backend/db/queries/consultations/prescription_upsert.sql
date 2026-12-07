-- consultations/prescription_upsert: create or update the single prescription of a consultation.
-- Params: $1 clinic, $2 consultation, $3 advice. DBMS concepts: upsert on the 1:0..1 unique key.
insert into prescriptions (clinic_id, consultation_id, advice)
values ($1, $2, $3)
on conflict (consultation_id) do update set advice = excluded.advice
returning id::text;
