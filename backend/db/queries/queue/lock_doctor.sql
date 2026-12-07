-- queue/lock_doctor: take the doctor's row lock for the rest of the transaction (no row = not in this clinic).
-- Params: $1 doctor id.
-- DBMS concepts: SELECT … FOR UPDATE as a mutex. book_appointment (005) locks the same row, so call-next and
-- bookings for one doctor also queue up behind each other instead of interleaving.
select d.user_id::text
  from doctors d
  join users u on u.id = d.user_id
 where d.user_id = $1 and u.is_active
   for update of d;
