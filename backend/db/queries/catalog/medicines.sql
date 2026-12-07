-- catalog/medicines: search medicines by brand or generic name.
-- Params: $1 search text (empty = first 20 by brand). The service escapes LIKE wildcards before the call.
select id::text, generic_name, brand_name, form::text, strength
  from medicines
 where $1 = '' or brand_name ilike '%' || $1 || '%' or generic_name ilike '%' || $1 || '%'
 order by (brand_name ilike $1 || '%') desc, brand_name, strength
 limit 20;
