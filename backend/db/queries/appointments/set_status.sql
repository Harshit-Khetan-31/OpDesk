-- appointments/set_status: move an appointment through the state machine set_appointment_status() (005).
-- Params: $1 appointment id, $2 new status.
-- DBMS concepts: function with SELECT … FOR UPDATE (two receptionists clicking at once are applied one after
-- the other; the second sees the new status and may get invalid_transition), CASE-based state machine.
select (s).id::text as id
  from (select set_appointment_status($1::bigint, $2::appointment_status) as s) x;
