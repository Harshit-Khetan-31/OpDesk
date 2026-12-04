-- patients/lock: the current row, locked for a read-modify-write update (PATCH).
-- Params: $1 patient id.
-- DBMS concepts: SELECT … FOR UPDATE (row lock held to COMMIT, so two concurrent edits are applied one
-- after the other instead of the second silently overwriting the first).
select p.full_name, p.gender, p.date_of_birth, p.phone, p.email, p.address_line, p.city, p.pincode,
       p.blood_group, p.emergency_contact_name, p.emergency_contact_phone
  from patients p
 where p.id = $1
   for update;
