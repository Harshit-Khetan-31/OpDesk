-- dbms/admission_open: one open admission of this clinic (used by the rollback demo). RLS limits the rows.
select id::text from admissions where discharged_at is null order by id limit 1;
