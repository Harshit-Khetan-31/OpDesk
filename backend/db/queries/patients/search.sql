-- patients/search: one keyset page of the search box (MRN → phone → name → similar name).
-- Params: $1 query text, $2 rows to fetch (limit + 1), $3 after-score or null, $4 after-id or null.
-- DBMS concepts: set-returning SECURITY DEFINER function search_patients() (008: staged search, trigram
-- similarity, keyset on (score, id)) joined back to `patients` under RLS for the columns, so the function
-- itself only ever returns ids and scores. score::text keeps the exact real value for the cursor.
select p.id::text,
       p.mrn,
       p.full_name,
       p.gender,
       p.date_of_birth,
       p.phone,
       p.city,
       s.match,
       s.score::text as score
  from search_patients($1, $2, $3::real, $4::bigint) s
  join patients p on p.id = s.id
 order by s.score desc, s.id desc;
