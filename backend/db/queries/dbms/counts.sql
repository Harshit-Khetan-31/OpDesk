-- dbms/counts: the numbers the rollback demo compares before and after.
select (select count(*) from admissions where discharged_at is null)::int as open_admissions,
       (select count(*) from invoices)::int as invoices;
