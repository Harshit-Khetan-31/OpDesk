-- beds/lock_bed: the bed an admission is about to use, locked so it cannot be deactivated meanwhile.
-- Params: $1 bed id. Returns no row when the bed is not in this clinic (RLS).
-- DBMS concepts: SELECT ... FOR UPDATE row lock (pessimistic locking inside the admit transaction).
select b.id::text, b.is_active
  from beds b
 where b.id = $1
   for update;
