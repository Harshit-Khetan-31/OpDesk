-- consultations/prescription_items_insert: write all lines at once, numbered 1..n in the order sent.
-- Params: $1 clinic, $2 prescription, $3 medicine ids bigint[], $4 dose text[], $5 frequency text[],
-- $6 duration days int[], $7 timing text[], $8 instructions text[].
-- DBMS concepts: weak entity (key = prescription + line_no); unnest(...) WITH ORDINALITY gives the line number
-- without a sequence or a counter; frequency / duration / timing CHECK constraints (002) back the API rules.
insert into prescription_items (prescription_id, line_no, clinic_id, medicine_id, dose, frequency, duration_days, timing, instructions)
select $2, t.n::smallint, $1, t.medicine_id, t.dose, t.frequency, t.duration_days::smallint, t.timing, t.instructions
  from unnest($3::bigint[], $4::text[], $5::text[], $6::int[], $7::text[], $8::text[])
       with ordinality as t (medicine_id, dose, frequency, duration_days, timing, instructions, n);
