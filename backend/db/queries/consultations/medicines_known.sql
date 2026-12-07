-- consultations/medicines_known: which of these medicine ids exist? (global catalog)
-- Params: $1 ids bigint[].
select id::text from medicines where id = any ($1::bigint[]);
