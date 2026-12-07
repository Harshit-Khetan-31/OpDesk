-- queue/next_waiting: the next checked-in patient of this doctor today, locked.
-- Params: $1 doctor id. Returns at most one id.
--
-- Why FOR UPDATE SKIP LOCKED: the doctor row is already locked (queue/lock_doctor), so two call-next requests
-- never run this at the same time. SKIP LOCKED protects against a different writer: another desk cancelling or
-- marking no-show the front-of-queue visit in that very moment holds a row lock on it. A plain FOR UPDATE would
-- make call-next wait for that transaction and then find a row that is no longer checked in; SKIP LOCKED simply
-- passes over the busy row and calls the next patient in token order.
select a.id::text
  from appointments a
 where a.doctor_id = $1
   and a.visit_date = (select (now() at time zone c.timezone)::date from clinics c where c.id = app_clinic_id())
   and a.status = 'checked_in'
 order by a.token_no
 limit 1
   for update skip locked;
