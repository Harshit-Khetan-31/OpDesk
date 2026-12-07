-- appointments/book: book one slot through the stored function book_appointment() (005).
-- Params: $1 patient id, $2 doctor id, $3 slot start (timestamptz), $4 source, $5 reason or null.
-- DBMS concepts: PL/pgSQL function call inside the request transaction. The function locks the doctor row
-- FOR UPDATE (serializes token numbers), checks schedule / leave / alignment, and the exclusion
-- constraint appointments_no_overlap_excl lets exactly one of several racing inserts win (23P01 → 409).
select (b).id::text as id
  from (select book_appointment($1::bigint, $2::bigint, $3::timestamptz, $4::booking_source, $5) as b) x;
