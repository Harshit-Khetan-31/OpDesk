-- doctors/exists: is $1 a doctor of this clinic (RLS)? Also returns slot length and the clinic timezone.
select d.user_id::text, d.slot_minutes, c.timezone
  from doctors d
  join clinics c on c.id = d.clinic_id
 where d.user_id = $1;
