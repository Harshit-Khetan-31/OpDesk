-- invoices/clinic: the clinic block of the PDF (RLS limits `clinics` to the session's clinic).
select name, city, state, phone, gstin from clinics where id = app_clinic_id();
