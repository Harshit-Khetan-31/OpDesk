-- patients/update: write the merged row (the service applies the PATCH to the locked row from patients/lock).
-- Params: $1 patient id, $2 full name, $3 gender, $4 date of birth, $5 phone, $6 email, $7 address line,
-- $8 city, $9 pincode, $10 blood group, $11 emergency contact name, $12 emergency contact phone.
-- DBMS concepts: UPDATE (the set_updated_at and audit_row_change triggers fire; mrn is never written).
update patients
   set full_name               = $2,
       gender                  = $3::gender,
       date_of_birth           = $4::date,
       phone                   = $5,
       email                   = $6,
       address_line            = $7,
       city                    = $8,
       pincode                 = $9,
       blood_group             = $10::blood_group,
       emergency_contact_name  = $11,
       emergency_contact_phone = $12
 where id = $1;
