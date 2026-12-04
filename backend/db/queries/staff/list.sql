-- staff/list: every user of the clinic except patients, newest first.
-- Params: none (the clinic comes from RLS: withTenant sets app.clinic_id).
-- DBMS concepts: selection with NOT IN on an enum, ORDER BY.
select id::text, full_name, email, phone, role, is_active, last_login_at, created_at
  from users
 where role <> 'patient'
 order by created_at desc, id desc;
