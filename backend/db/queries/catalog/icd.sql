-- catalog/icd: search the ICD-10 catalog by code or title.
-- Params: $1 search text (empty = first 20 by code). LIKE wildcards typed by the user are matched literally.
-- DBMS concepts: ILIKE with an escaped pattern on a small global table (179 rows: a scan is cheaper than an index).
select code, title
  from icd_codes
 where $1 = '' or code ilike '%' || $1 || '%' or title ilike '%' || $1 || '%'
 order by (upper(code) = upper($1)) desc, (title ilike $1 || '%') desc, code
 limit 20;
