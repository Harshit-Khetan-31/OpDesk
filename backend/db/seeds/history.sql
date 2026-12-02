-- history.sql: generates one clinic's past year of OPD activity in a few set-based statements.
-- Run by app/scripts/seed.ts as opdesk_owner, inside a transaction where app.clinic_id = this clinic,
-- after setseed() (so the same seed gives the same data) and with user triggers on the bulk tables disabled
-- (bulk history does not need an audit row per insert; totals and numbers are computed here instead).
-- The owner can read every clinic's rows (006 owner_read policies), so EVERY query filters by s.clinic_id.
--
-- Inputs (temp tables made by seed.ts): seed_profile (per department: patient pool, ICD codes, medicine ids,
-- complaints, consult minutes, demand factor), seed_holidays (clinic closed days).
--
-- Realism knobs: Monday and post-holiday peaks, 10:00–12:30 and 17:00–19:30 peaks, monsoon and winter
-- seasons, ~11 % no-shows (more for online bookings and the first hour), ~3.5 % cancellations,
-- 30 % of visits with lab tests, a mid-year lab price rise, UPI-heavy payments, ~8 % part-paid invoices.

create temp table s on commit drop as
select app_clinic_id()                                   as clinic_id,
       c.timezone                                        as tz,
       (current_date - 365)                              as start_day,
       now()                                             as now_ts,
       (current_date - 180)                              as price_change_day
  from clinics c where c.id = app_clinic_id();

-- -------------------------------------------------------------------------------------------
-- 1. Candidate slots: every aligned slot of every schedule session on every working day, kept with a
--    probability that follows the weekday, the hour, the season and the department.
-- -------------------------------------------------------------------------------------------
create temp table s_slots on commit drop as
with docs as (
  select d.user_id as doctor_id, d.slot_minutes, dp.name as dept, sp.demand
    from doctors d
    join departments dp on dp.id = d.department_id
    join seed_profile sp on sp.dept = dp.name
    join s on d.clinic_id = s.clinic_id
),
days as (
  select g::date as day from s, generate_series(s.start_day, current_date, interval '1 day') g
),
slots as (
  select doc.doctor_id, doc.dept, doc.slot_minutes, doc.demand, dy.day,
         gs as local_ts
    from docs doc
    join doctor_schedules ds on ds.doctor_id = doc.doctor_id
    join days dy on extract(dow from dy.day) = ds.weekday
    cross join lateral generate_series(dy.day + ds.start_time,
                                       dy.day + ds.end_time - make_interval(mins => doc.slot_minutes),
                                       make_interval(mins => doc.slot_minutes)) gs
   where not exists (select 1 from seed_holidays h where h.day = dy.day)
     and not exists (select 1 from doctor_leaves l where l.doctor_id = doc.doctor_id and l.leave_date = dy.day)
)
select sl.*, (sl.local_ts at time zone s.tz) as slot_start
  from slots sl, s
 where (sl.local_ts at time zone s.tz) < s.now_ts
   and random() < least(0.9,
         0.21 * sl.slot_minutes / 15.0 * sl.demand
         * case extract(isodow from sl.day) when 1 then 1.35 when 6 then 1.15 else 1.0 end
         * case when sl.local_ts::time >= '10:00' and sl.local_ts::time < '12:30' then 1.3
                when sl.local_ts::time >= '17:00' and sl.local_ts::time < '19:30' then 1.3 else 0.65 end
         * case when extract(month from sl.day) in (7, 8, 9) then 1.25
                when extract(month from sl.day) in (12, 1)   then 1.15
                when extract(month from sl.day) in (4, 5)    then 0.85 else 1.0 end
         * case when exists (select 1 from seed_holidays h where h.day = sl.day - 1) then 1.5 else 1.0 end);

-- -------------------------------------------------------------------------------------------
-- 2. Patient pools (shuffled id arrays): children for paediatrics, women 16–50 for gynaecology, adults, all.
-- -------------------------------------------------------------------------------------------
create temp table s_pool on commit drop as
select pool, array_agg(id order by random()) as ids
  from (
    select p.id, unnest(array_remove(array[
             'all',
             case when age(p.date_of_birth) < interval '14 years' then 'child' end,
             case when age(p.date_of_birth) >= interval '16 years' then 'adult' end,
             case when p.gender = 'female' and age(p.date_of_birth) between interval '16 years' and interval '50 years' then 'woman' end
           ], null)) as pool
      from patients p join s on p.clinic_id = s.clinic_id
  ) x
 group by pool;

create temp table s_staff on commit drop as
select array_agg(u.id order by u.id) as desk_ids
  from users u join s on u.clinic_id = s.clinic_id
 where u.role in ('receptionist', 'admin');

-- -------------------------------------------------------------------------------------------
-- 3. Appointments with source, outcome and queue timestamps.
-- -------------------------------------------------------------------------------------------
create temp table s_appt on commit drop as
with picked as (
  select sl.*,
         -- The pool's order stands for registration order: ~35 % of patients are already registered when the
         -- year starts and the rest join evenly over the year, so a slot only picks from those registered by
         -- then (skewed towards long-standing, frequent patients).
         pl.ids[1 + floor(power(random(), 1.6)
                * greatest(1, floor(array_length(pl.ids, 1) * (0.35 + 0.65 * (sl.day - s.start_day) / 365.0))))::int] as patient_id,
         random() as r_source, random() as r_outcome, random() as r_wait, random() as r_len
    from s_slots sl
    cross join s
    join seed_profile sp on sp.dept = sl.dept
    join s_pool pl on pl.pool = sp.pool
)
select pk.*,
       case when pk.r_source < 0.45 then 'walk_in' when pk.r_source < 0.80 then 'phone' else 'online' end::booking_source as source
  from picked pk;

alter table s_appt add column status appointment_status;
update s_appt a set status = case
    when a.slot_start > (select now_ts from s) - interval '30 minutes' then 'checked_in'   -- today, still waiting
    when a.source <> 'walk_in' and a.r_outcome < 0.035 then 'cancelled'
    when a.r_outcome < 0.035 + case a.source when 'walk_in' then 0.03 when 'phone' then 0.10 else 0.18 end
                             + case when a.local_ts::time < '11:00' then 0.04 else 0 end then 'no_show'
    else 'completed' end::appointment_status;

insert into appointments (clinic_id, patient_id, doctor_id, slot_start, slot_end, visit_date, token_no, status, source,
                          booked_by, checked_in_at, called_at, completed_at, cancelled_at, created_at, updated_at)
select s.clinic_id, a.patient_id, a.doctor_id, a.slot_start,
       a.slot_start + make_interval(mins => a.slot_minutes),
       a.day,
       row_number() over (partition by a.doctor_id, a.day order by a.slot_start),
       a.status, a.source,
       case when a.source = 'online' then null
            else st.desk_ids[1 + floor(random() * array_length(st.desk_ids, 1))::int] end,
       case when a.status in ('completed', 'checked_in')
            then a.slot_start - make_interval(mins => 2 + floor(a.r_wait * 18)::int) end,
       case when a.status = 'completed'
            then a.slot_start + make_interval(mins => floor(a.r_wait * 25 * case extract(isodow from a.day) when 1 then 1.5 else 1 end)::int) end,
       case when a.status = 'completed'
            then a.slot_start + make_interval(mins => floor(a.r_wait * 25 * case extract(isodow from a.day) when 1 then 1.5 else 1 end)::int)
                              + make_interval(mins => sp.consult_min + floor(a.r_len * (sp.consult_max - sp.consult_min + 1))::int) end,
       case when a.status = 'cancelled' then a.slot_start - make_interval(hours => 1 + floor(a.r_len * 40)::int) end,
       a.slot_start - case a.source when 'walk_in' then interval '10 minutes'
                                    when 'phone' then make_interval(days => 1 + floor(a.r_len * 4)::int)
                                    else make_interval(days => 1 + floor(a.r_len * 9)::int) end,
       a.slot_start
  from s_appt a
  join seed_profile sp on sp.dept = a.dept
  cross join s cross join s_staff st;

-- Today: the patient checked in longest ago with each doctor is now with the doctor.
update appointments a set status = 'in_consultation', called_at = greatest(a.checked_in_at, (select now_ts from s) - interval '4 minutes')
  from (select distinct on (a2.doctor_id) a2.id
          from appointments a2 join s on a2.clinic_id = s.clinic_id
         where a2.status = 'checked_in' and a2.visit_date = current_date
         order by a2.doctor_id, a2.token_no) first_waiting
 where a.id = first_waiting.id;

-- -------------------------------------------------------------------------------------------
-- 4. Consultations, diagnoses and prescriptions for completed visits.
-- -------------------------------------------------------------------------------------------
create temp table s_visit on commit drop as
select a.id as appointment_id, a.visit_date, a.completed_at, a.called_at, a.doctor_id, a.patient_id, dp.name as dept,
       extract(year from age(a.visit_date, p.date_of_birth))::int as age_years, random() as r1, random() as r2, random() as r3
  from appointments a
  join s on a.clinic_id = s.clinic_id
  join doctors d      on d.user_id = a.doctor_id
  join departments dp on dp.id = d.department_id
  join patients p     on p.id = a.patient_id
 where a.status = 'completed';

insert into consultations (clinic_id, appointment_id, chief_complaint, bp_systolic, bp_diastolic, pulse, temperature_c,
                           weight_kg, spo2, follow_up_date, created_at, updated_at)
select s.clinic_id, v.appointment_id,
       sp.complaints[1 + floor(v.r1 * array_length(sp.complaints, 1))::int],
       case when v.age_years >= 14 then 100 + floor(v.r2 * 30)::int + least(v.age_years, 80) / 3 end,
       case when v.age_years >= 14 then 62 + floor(v.r3 * 22)::int end,
       64 + floor(v.r1 * 32)::int + case when v.age_years < 10 then 20 else 0 end,
       round((36.5 + v.r2 * case when v.dept in ('General Medicine', 'Paediatrics') then 2.4 else 0.8 end)::numeric, 1),
       round(case when v.age_years < 14 then 6 + v.age_years * 2.6 + v.r3 * 4
                  else 48 + v.r3 * 40 end::numeric, 1),
       94 + floor(v.r3 * 6)::int,
       case when v.r1 < 0.2 then v.visit_date + (array[7, 14, 30])[1 + floor(v.r2 * 3)::int] end,
       v.called_at, v.completed_at
  from s_visit v
  join seed_profile sp on sp.dept = v.dept
  cross join s;

-- Primary diagnosis (in the monsoon, general medicine and paediatrics see more fevers and infections).
insert into consultation_diagnoses (clinic_id, consultation_id, icd_code, is_primary, created_at)
select s.clinic_id, c.id,
       case when extract(month from v.visit_date) in (7, 8, 9) and array_length(sp.icd_seasonal, 1) > 0 and v.r2 < 0.45
            then sp.icd_seasonal[1 + floor(v.r3 * array_length(sp.icd_seasonal, 1))::int]
            else sp.icd_common[1 + floor(power(v.r3, 1.3) * array_length(sp.icd_common, 1))::int] end,
       true, c.created_at
  from consultations c
  join s on c.clinic_id = s.clinic_id
  join s_visit v on v.appointment_id = c.appointment_id
  join seed_profile sp on sp.dept = v.dept;

-- A secondary diagnosis on about a quarter of visits.
insert into consultation_diagnoses (clinic_id, consultation_id, icd_code, is_primary, created_at)
select x.clinic_id, x.consultation_id, x.code, false, x.created_at
  from (
    select s.clinic_id, c.id as consultation_id, c.created_at,
           sp.icd_common[1 + floor(random() * array_length(sp.icd_common, 1))::int] as code, v.r1
      from consultations c
      join s on c.clinic_id = s.clinic_id
      join s_visit v on v.appointment_id = c.appointment_id
      join seed_profile sp on sp.dept = v.dept
  ) x
 where x.r1 > 0.75
   and not exists (select 1 from consultation_diagnoses cd where cd.consultation_id = x.consultation_id and cd.icd_code = x.code);

insert into prescriptions (clinic_id, consultation_id, advice, created_at, updated_at)
select s.clinic_id, c.id,
       (array['Plenty of fluids and rest.', 'Review if symptoms persist beyond 3 days.', 'Avoid oily and spicy food.',
              'Continue regular exercise; review with reports.', 'Complete the full course of medicines.', null])[1 + floor(random() * 6)::int],
       c.updated_at, c.updated_at
  from consultations c join s on c.clinic_id = s.clinic_id
 where random() < 0.92;

insert into prescription_items (prescription_id, line_no, clinic_id, medicine_id, dose, frequency, duration_days, timing, created_at)
select pr.id, n.line_no, s.clinic_id,
       sp.med_ids[1 + floor(random() * array_length(sp.med_ids, 1))::int],
       '1 unit',
       (array['1-0-1', '1-0-0', '0-0-1', '1-1-1', '1-0-1', '0-1-0'])[1 + floor(random() * 6)::int],
       (array[3, 5, 5, 7, 7, 10, 14, 30])[1 + floor(random() * 8)::int],
       (array['after_food', 'after_food', 'before_food', 'any'])[1 + floor(random() * 4)::int],
       pr.created_at
  from prescriptions pr
  join s on pr.clinic_id = s.clinic_id
  join consultations c on c.id = pr.consultation_id
  join s_visit v on v.appointment_id = c.appointment_id
  join seed_profile sp on sp.dept = v.dept
  cross join lateral generate_series(1, 1 + floor(random() * 4)::int + (pr.id * 0)::int) as n(line_no);

-- Show the dose in the unit the medicine form uses.
update prescription_items pi set dose = case m.form when 'syrup' then '5 ml' when 'drops' then '2 drops'
                                                    when 'ointment' then 'Apply thin layer' when 'inhaler' then '2 puffs'
                                                    when 'injection' then 'As directed' when 'capsule' then '1 cap'
                                                    when 'other' then 'As directed' else '1 tab' end
  from medicines m, s
 where m.id = pi.medicine_id and pi.clinic_id = s.clinic_id;

-- -------------------------------------------------------------------------------------------
-- 5. Lab orders on ~30 % of visits. Prices rose ~10 % half-way through the year: older orders keep the
--    old price in price_at_order (the historical-price rule, NORMALIZATION.md §7).
-- -------------------------------------------------------------------------------------------
create temp table s_lab on commit drop as
select array_agg(lt.id order by lt.id) as ids from lab_tests lt join s on lt.clinic_id = s.clinic_id;

insert into lab_orders (clinic_id, consultation_id, status, ordered_at, collected_at, resulted_at, created_at, updated_at)
select s.clinic_id, c.id, 'resulted', v.completed_at - interval '2 minutes',
       v.completed_at + make_interval(mins => 10 + floor(v.r2 * 30)::int),
       v.completed_at + make_interval(hours => 4 + floor(v.r3 * 20)::int),
       v.completed_at, v.completed_at
  from consultations c
  join s on c.clinic_id = s.clinic_id
  join s_visit v on v.appointment_id = c.appointment_id
 where v.r2 < 0.30;

insert into lab_order_items (lab_order_id, lab_test_id, clinic_id, price_at_order, result_value, is_abnormal, created_at)
select lo.id, lt.id, s.clinic_id,
       case when lo.ordered_at::date < s.price_change_day then round(lt.price * 0.9 / 10) * 10 else lt.price end,
       case when ab then 'Outside reference range' else 'Within reference range' end,
       ab, lo.ordered_at
  from lab_orders lo
  join s on lo.clinic_id = s.clinic_id
  cross join s_lab sl
  cross join lateral (
    select distinct sl.ids[1 + floor(power(random(), 1.8) * array_length(sl.ids, 1))::int] as test_id
      from generate_series(1, 1 + floor(random() * 3)::int) where lo.id is not null
  ) pick
  join lab_tests lt on lt.id = pick.test_id
  cross join lateral (select random() + (lo.id * 0) < 0.18 as ab) r;

-- -------------------------------------------------------------------------------------------
-- 6. Admissions: a few stays per ward over the year, and some patients in bed right now.
-- -------------------------------------------------------------------------------------------
create temp table s_adm on commit drop as
with beds_c as (
  select b.id as bed_id, row_number() over (order by b.id) as bed_no
    from beds b join s on b.clinic_id = s.clinic_id where b.is_active
),
stays as (
  -- up to 2 past stays per bed, months apart, 1–6 days long
  select bc.bed_id, bc.bed_no, k,
         (s.start_day + 20 + floor(random() * 300)::int + (k - 1) * 0)::date as start_day,
         1 + floor(random() * 6)::int as los
    from beds_c bc cross join s cross join generate_series(1, 2) k
   where random() < 0.75
)
select st.bed_id, st.bed_no, st.k,
       (st.start_day + time '11:00') at time zone s.tz as admitted_at,
       ((st.start_day + st.los) + time '10:00') at time zone s.tz as discharged_at
  from stays st cross join s;

-- Keep only non-overlapping stays per bed (drop the later one of an overlapping pair).
delete from s_adm x using s_adm y
 where x.bed_id = y.bed_id and x.k = 2 and y.k = 1
   and tstzrange(x.admitted_at, x.discharged_at) && tstzrange(y.admitted_at, y.discharged_at);

-- Current in-patients on the first three beds (admitted 0–3 days ago).
insert into s_adm (bed_id, bed_no, k, admitted_at, discharged_at)
select bed_id, bed_no, 3, s.now_ts - make_interval(hours => 6 + floor(random() * 72)::int), null
  from (select b.id as bed_id, row_number() over (order by b.id) as bed_no
          from beds b join s on b.clinic_id = s.clinic_id) b, s
 where b.bed_no <= 3;
delete from s_adm where discharged_at > (select now_ts from s);

insert into admissions (clinic_id, patient_id, bed_id, admitting_doctor_id, admitted_at, discharged_at, reason, created_at, updated_at)
select s.clinic_id,
       pool.ids[x.rn],                       -- the shuffled adult pool, one distinct patient per stay
       x.bed_id,
       docs.ids[1 + floor(random() * array_length(docs.ids, 1))::int],
       x.admitted_at, x.discharged_at,
       (array['Observation for high fever', 'Dehydration, IV fluids', 'Post-procedure observation', 'Uncontrolled blood sugar', 'Acute gastroenteritis'])[1 + floor(random() * 5)::int],
       x.admitted_at, coalesce(x.discharged_at, x.admitted_at)
  from (select a.*, row_number() over (order by a.admitted_at, a.bed_id) as rn from s_adm a) x
  cross join s
  cross join (select ids from s_pool where pool = 'adult') pool
  cross join (select array_agg(d.user_id order by d.user_id) as ids
                from doctors d join departments dp on dp.id = d.department_id join s on d.clinic_id = s.clinic_id
               where dp.name in ('General Medicine', 'Orthopaedics', 'Gynaecology')) docs;

-- -------------------------------------------------------------------------------------------
-- 7. Invoices: one per completed visit (fee + lab tests) and one per finished stay (bed-days × rate).
--    Numbers are placeholders first and renumbered in issue order at the end, so they stay gap-free.
-- -------------------------------------------------------------------------------------------
insert into invoices (clinic_id, invoice_no, patient_id, appointment_id, status, issued_at, created_at, updated_at)
select s.clinic_id, 'INV-0000-' || lpad(row_number() over (order by v.completed_at)::text, 6, '0'),
       v.patient_id, v.appointment_id, 'issued', v.completed_at + interval '2 minutes', v.completed_at, v.completed_at
  from s_visit v cross join s;

insert into invoices (clinic_id, invoice_no, patient_id, admission_id, status, issued_at, created_at, updated_at)
select s.clinic_id, 'INV-0001-' || lpad(row_number() over (order by ad.discharged_at)::text, 6, '0'),
       ad.patient_id, ad.id, 'issued', ad.discharged_at, ad.discharged_at, ad.discharged_at
  from admissions ad join s on ad.clinic_id = s.clinic_id
 where ad.discharged_at is not null;

insert into invoice_items (invoice_id, line_no, clinic_id, item_type, description, quantity, unit_price, created_at)
select i.id, 1, s.clinic_id, 'consultation', 'OPD consultation', 1, d.consultation_fee, i.issued_at
  from invoices i
  join s on i.clinic_id = s.clinic_id
  join appointments a on a.id = i.appointment_id
  join doctors d on d.user_id = a.doctor_id;

insert into invoice_items (invoice_id, line_no, clinic_id, item_type, description, quantity, unit_price, created_at)
select i.id, 1 + row_number() over (partition by i.id order by lt.code), s.clinic_id, 'lab',
       lt.name || ' (' || lt.code || ')', 1, loi.price_at_order, i.issued_at
  from invoices i
  join s on i.clinic_id = s.clinic_id
  join consultations c on c.appointment_id = i.appointment_id
  join lab_orders lo on lo.consultation_id = c.id
  join lab_order_items loi on loi.lab_order_id = lo.id
  join lab_tests lt on lt.id = loi.lab_test_id;

insert into invoice_items (invoice_id, line_no, clinic_id, item_type, description, quantity, unit_price, created_at)
select i.id, 1, s.clinic_id, 'bed',
       w.name || ' bed ' || b.bed_code || ', ' || days.n || case when days.n = 1 then ' day' else ' days' end,
       days.n, w.daily_rate, i.issued_at
  from invoices i
  join s on i.clinic_id = s.clinic_id
  join admissions ad on ad.id = i.admission_id
  join beds b on b.id = ad.bed_id
  join wards w on w.id = b.ward_id
  cross join lateral (select greatest(1, ceil(extract(epoch from (ad.discharged_at - ad.admitted_at)) / 86400.0)::int) as n) days;

update invoices i set subtotal = t.sum, total = t.sum
  from (select ii.invoice_id, sum(ii.amount) as sum from invoice_items ii join s on ii.clinic_id = s.clinic_id group by ii.invoice_id) t
 where i.id = t.invoice_id;

-- -------------------------------------------------------------------------------------------
-- 8. Payments: ~3 % unpaid, ~8 % part-paid, the rest paid (15 % of those in two parts). UPI-heavy.
-- -------------------------------------------------------------------------------------------
create temp table s_pay on commit drop as
select i.id as invoice_id, i.total, i.issued_at, random() as r, random() as r2
  from invoices i join s on i.clinic_id = s.clinic_id;

insert into payments (clinic_id, invoice_id, amount, method, reference, paid_at, received_by, created_at)
select s.clinic_id, p.invoice_id, part.amount,
       m.method, case when m.method = 'upi' then 'UPI' || lpad(floor(random() * 1e9)::text, 9, '0') end,
       p.issued_at + make_interval(mins => 1 + floor(p.r2 * 10)::int) + part.later,
       st.desk_ids[1 + floor(random() * array_length(st.desk_ids, 1))::int],
       p.issued_at
  from s_pay p
  cross join s cross join s_staff st
  cross join lateral (
    select * from (values
      -- fully paid in one go
      (case when p.r >= 0.11 and p.r2 >= 0.15 then p.total end, interval '0'),
      -- fully paid in two parts (half now, the rest a few days later)
      (case when p.r >= 0.11 and p.r2 < 0.15 then round(p.total / 2, 0) end, interval '0'),
      (case when p.r >= 0.11 and p.r2 < 0.15 then p.total - round(p.total / 2, 0) end, interval '3 days'),
      -- part-paid: 30–80 % so far
      (case when p.r >= 0.03 and p.r < 0.11 then round(p.total * (0.3 + p.r2 * 0.5)::numeric, 0) end, interval '0')
    ) v(amount, later)
    where v.amount is not null and v.amount > 0
  ) part
  cross join lateral (
    select (case when q < 0.55 then 'upi' when q < 0.85 then 'cash' when q < 0.97 then 'card' else 'insurance' end)::payment_method as method
      from (select random() + (p.invoice_id * 0) as q) z
  ) m
 where p.issued_at + make_interval(mins => 1 + floor(p.r2 * 10)::int) + part.later < s.now_ts;

update invoices i set status = case when pd.paid >= i.total then 'paid' else 'partially_paid' end::invoice_status
  from (select pm.invoice_id, sum(pm.amount) as paid
          from payments pm join s on pm.clinic_id = s.clinic_id group by pm.invoice_id) pd
 where pd.invoice_id = i.id;   -- invoices with no payment stay 'issued'

-- -------------------------------------------------------------------------------------------
-- 9. Final invoice numbers in issue order (gap-free), and the counter that continues from them.
-- -------------------------------------------------------------------------------------------
update invoices i
   set invoice_no = 'INV-' || to_char(i.issued_at at time zone s.tz, 'YYYY') || '-' || lpad(n.rn::text, 6, '0')
  from s, (select i2.id, row_number() over (order by i2.issued_at, i2.id) as rn
             from invoices i2 join s on i2.clinic_id = s.clinic_id) n
 where i.id = n.id and i.clinic_id = s.clinic_id;

insert into clinic_counters as cc (clinic_id, counter_name, last_value)
select s.clinic_id, 'invoice', (select count(*) from invoices i where i.clinic_id = s.clinic_id) from s
on conflict (clinic_id, counter_name) do update set last_value = excluded.last_value;

-- -------------------------------------------------------------------------------------------
-- 10. Registration dates: a patient registered just before their first visit (or some time in the year).
-- -------------------------------------------------------------------------------------------
update patients p
   set created_at = fv.first_visit - interval '15 minutes',
       updated_at = fv.first_visit
  from (select a.patient_id, min(a.slot_start) as first_visit
          from appointments a join s on a.clinic_id = s.clinic_id group by a.patient_id) fv
 where fv.patient_id = p.id;

update patients p
   set created_at = s.start_day + make_interval(days => floor(random() * 360)::int) + time '11:00'
  from s
 where p.clinic_id = s.clinic_id
   and not exists (select 1 from appointments a where a.patient_id = p.id);
