-- patients/list: the clinic's patients newest first (search box empty), one keyset page.
-- Params: $1 after-id or null (first page), $2 rows to fetch (the API asks for limit + 1 to know if more exist).
-- DBMS concepts: keyset pagination (`id < last id` instead of OFFSET, so page N costs the same as page 1 and
-- new registrations never shift the pages), RLS supplies `clinic_id = app_clinic_id()`; the unique index
-- patients_clinic_id_uniq (clinic_id, id) serves the filter and the order.
select p.id::text,
       p.mrn,
       p.full_name,
       p.gender,
       p.date_of_birth,
       p.phone,
       p.city,
       null::text   as match,
       null::text   as score
  from patients p
 where ($1::bigint is null or p.id < $1)
 order by p.id desc
 limit $2;
