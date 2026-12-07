-- dbms/rls_counts: what this connection can see right now. Run under different app.clinic_id settings, the same
-- text gives different answers because Row-Level Security adds `clinic_id = app_clinic_id()` to every query.
select (select count(*) from patients)::int as patients, (select count(*) from appointments)::int as appointments;
