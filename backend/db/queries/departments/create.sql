-- departments/create. Params: $1 clinic id, $2 name, $3 description or null.
-- departments_clinic_name_uniq → 23505 (409).
insert into departments (clinic_id, name, description)
values ($1, $2, $3)
returning id::text, name, description, 0 as doctor_count;
