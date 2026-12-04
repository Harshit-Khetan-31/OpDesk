-- patients/exists: is this patient in the session's clinic? (RLS hides other clinics, so "no row" = 404.)
-- Params: $1 patient id.
select 1 from patients where id = $1;
