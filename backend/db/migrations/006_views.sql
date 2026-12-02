-- 006_views.sql: reporting views for the dashboard, a materialized view for monthly KPIs, and the
-- privacy-safe ai_* views for "Ask OPDesk".
-- DBMS concepts: views, security_invoker vs definer-rights views, security_barrier, aggregation with
-- GROUP BY / FILTER / HAVING, window functions (rank), LEFT/FULL OUTER joins, correlated and LATERAL
-- subqueries, aggregating before joining (no row multiplication), a materialized view with a unique index
-- and REFRESH … CONCURRENTLY, GRANT/REVOKE per role.

-- =============================================================================================
-- 0. Owner read access.
--    FORCE RLS binds the owner too. The owner must still be able to read every clinic's rows to build the
--    materialized view (refresh runs as the owner, with no app.clinic_id) and to take backups with pg_dump.
--    These policies are SELECT-only and apply TO opdesk_owner alone; writes by the owner still need the
--    tenant context, and opdesk_app / opdesk_ai are unaffected.
-- =============================================================================================
do $$
declare
  t text;
begin
  foreach t in array array['clinic_counters', 'departments', 'doctors', 'doctor_schedules', 'doctor_leaves',
                           'patients', 'patient_allergies', 'appointments', 'consultations', 'consultation_diagnoses',
                           'prescriptions', 'prescription_items', 'lab_tests', 'lab_orders', 'lab_order_items',
                           'wards', 'beds', 'admissions', 'invoices', 'invoice_items', 'payments', 'notifications',
                           'audit_log', 'ai_query_log']
  loop
    execute format('create policy %I on %I for select to opdesk_owner using (true)', t || '_owner_read', t);
  end loop;
end
$$;

-- opdesk_ai may connect to whichever database this migration runs in (bootstrap only granted it on opdesk).
do $$ begin execute format('grant connect on database %I to opdesk_ai', current_database()); end $$;

-- =============================================================================================
-- 1. Dashboard views (v_*). All are security_invoker: they run with the caller's rights, so the base
--    tables' RLS policies filter them to the caller's clinic automatically.
-- =============================================================================================

-- Per clinic per day: invoiced (by issue date), collected (by payment date), and what is still due on the
-- invoices issued that day. Payments are summed per invoice BEFORE joining, so an invoice with three
-- payments is not counted three times.
create view v_daily_revenue with (security_invoker = true) as
with paid_per_invoice as (
  select invoice_id, sum(amount) as paid from payments group by invoice_id
),
invoiced as (
  select i.clinic_id,
         (i.issued_at at time zone c.timezone)::date as day,
         count(*)                                    as invoices,
         sum(i.total)                                as invoiced,
         sum(i.total - coalesce(p.paid, 0))          as outstanding
    from invoices i
    join clinics c on c.id = i.clinic_id
    left join paid_per_invoice p on p.invoice_id = i.id
   where i.status in ('issued', 'partially_paid', 'paid')
   group by i.clinic_id, (i.issued_at at time zone c.timezone)::date
),
collected as (
  select p.clinic_id,
         (p.paid_at at time zone c.timezone)::date as day,
         count(*)      as payments,
         sum(p.amount) as collected
    from payments p
    join clinics c on c.id = p.clinic_id
   group by p.clinic_id, (p.paid_at at time zone c.timezone)::date
)
select coalesce(i.clinic_id, c.clinic_id)  as clinic_id,
       coalesce(i.day, c.day)              as day,
       coalesce(i.invoices, 0)             as invoices,
       coalesce(i.invoiced, 0)::numeric(12,2)    as invoiced,
       coalesce(c.payments, 0)             as payments,
       coalesce(c.collected, 0)::numeric(12,2)   as collected,
       coalesce(i.outstanding, 0)::numeric(12,2) as outstanding
  from invoiced i
  full outer join collected c on c.clinic_id = i.clinic_id and c.day = i.day;

-- Per doctor per day: how many were booked, seen, missed, and how long a consultation took on average.
create view v_doctor_load with (security_invoker = true) as
select a.clinic_id,
       a.doctor_id,
       u.full_name                                                  as doctor_name,
       dp.name                                                      as department,
       a.visit_date,
       count(*) filter (where a.status <> 'cancelled')              as booked,
       count(*) filter (where a.status = 'completed')               as completed,
       count(*) filter (where a.status = 'no_show')                 as no_shows,
       count(*) filter (where a.status = 'cancelled')               as cancelled,
       round(avg(extract(epoch from (a.completed_at - a.called_at)) / 60)
               filter (where a.status = 'completed'), 1)            as avg_consult_minutes,
       round(avg(extract(epoch from (a.called_at - a.checked_in_at)) / 60)
               filter (where a.called_at is not null), 1)           as avg_wait_minutes
  from appointments a
  join doctors d      on d.user_id = a.doctor_id
  join users u        on u.id = d.user_id
  join departments dp on dp.id = d.department_id
 group by a.clinic_id, a.doctor_id, u.full_name, dp.name, a.visit_date;

-- No-show rate by weekday × hour of the slot (clinic local time), over visits whose outcome is known.
create view v_no_show_by_slot with (security_invoker = true) as
select a.clinic_id,
       extract(isodow from a.slot_start at time zone c.timezone)::int as iso_weekday,   -- 1 = Monday
       extract(hour   from a.slot_start at time zone c.timezone)::int as hour,
       count(*)                                                      as visits,
       count(*) filter (where a.status = 'no_show')                  as no_shows,
       round(100.0 * count(*) filter (where a.status = 'no_show') / count(*), 1) as no_show_pct
  from appointments a
  join clinics c on c.id = a.clinic_id
 where a.status in ('completed', 'no_show')
 group by a.clinic_id, iso_weekday, hour;

-- Diagnosis counts per month with their rank inside the month (window function).
create view v_top_diagnoses with (security_invoker = true) as
with counts as (
  select cd.clinic_id,
         date_trunc('month', a.visit_date)::date as month,
         cd.icd_code,
         count(*) as cases
    from consultation_diagnoses cd
    join consultations co on co.id = cd.consultation_id
    join appointments a   on a.id = co.appointment_id
   group by cd.clinic_id, date_trunc('month', a.visit_date), cd.icd_code
)
select c.clinic_id, c.month, c.icd_code, ic.title, ic.chapter, c.cases,
       rank() over (partition by c.clinic_id, c.month order by c.cases desc) as rank_in_month
  from counts c
  join icd_codes ic on ic.code = c.icd_code;

-- Beds per ward and how many are occupied now. Open admissions are counted per bed first.
create view v_bed_occupancy with (security_invoker = true) as
select w.clinic_id, w.id as ward_id, w.name as ward, w.ward_type, w.daily_rate,
       count(b.id)                                   as beds,
       count(oa.bed_id)                              as occupied,
       count(b.id) - count(oa.bed_id)                as free,
       case when count(b.id) = 0 then 0
            else round(100.0 * count(oa.bed_id) / count(b.id), 1) end as occupancy_pct
  from wards w
  left join beds b on b.ward_id = w.id and b.is_active
  left join (select distinct bed_id from admissions where discharged_at is null) oa on oa.bed_id = b.id
 group by w.clinic_id, w.id, w.name, w.ward_type, w.daily_rate;

-- Invoices that still have money due. "paid" is a correlated scalar subquery per invoice.
create view v_outstanding_invoices with (security_invoker = true) as
select i.clinic_id, i.id as invoice_id, i.invoice_no, i.status, i.patient_id, p.full_name as patient_name, p.mrn,
       i.total,
       paid.amount                                   as paid,
       (i.total - paid.amount)::numeric(12,2)        as due,
       i.issued_at,
       (current_date - (i.issued_at at time zone c.timezone)::date) as days_outstanding
  from invoices i
  join patients p on p.id = i.patient_id
  join clinics c  on c.id = i.clinic_id
  cross join lateral (
    select coalesce(sum(pm.amount), 0)::numeric(12,2) as amount from payments pm where pm.invoice_id = i.id
  ) paid
 where i.status in ('issued', 'partially_paid')
   and i.total > paid.amount;

-- Per patient: completed visits, last visit, what has been billed and what is still owed.
-- Visits and money are aggregated separately and then joined (both are one-to-many from patients).
create view v_patient_visit_summary with (security_invoker = true) as
select p.clinic_id, p.id as patient_id, p.mrn, p.full_name,
       coalesce(v.visits, 0)                         as visits,
       v.last_visit,
       coalesce(b.billed, 0)::numeric(12,2)          as lifetime_billed,
       coalesce(b.billed - b.paid, 0)::numeric(12,2) as outstanding
  from patients p
  left join (
    select patient_id, count(*) as visits, max(visit_date) as last_visit
      from appointments where status = 'completed' group by patient_id
  ) v on v.patient_id = p.id
  left join (
    select i.patient_id, sum(i.total) as billed, sum(coalesce(pp.paid, 0)) as paid
      from invoices i
      left join (select invoice_id, sum(amount) as paid from payments group by invoice_id) pp on pp.invoice_id = i.id
     where i.status <> 'void' and i.status <> 'draft'
     group by i.patient_id
  ) b on b.patient_id = p.id;

-- =============================================================================================
-- 2. Monthly KPIs as a MATERIALIZED view: stored results, refreshed on demand / nightly.
--    RLS does not apply to a materialized view's contents, so the app never reads it directly:
--    it reads v_monthly_clinic_stats, which filters by the caller's clinic.
-- =============================================================================================
create materialized view mv_monthly_clinic_stats as
with appts as (
  select clinic_id, date_trunc('month', visit_date)::date as month,
         count(*) filter (where status <> 'cancelled')        as appointments,
         count(*) filter (where status = 'completed')         as completed,
         count(*) filter (where status = 'no_show')           as no_shows,
         count(distinct patient_id) filter (where status = 'completed') as unique_patients
    from appointments group by 1, 2
),
new_patients as (
  select p.clinic_id, date_trunc('month', (p.created_at at time zone c.timezone))::date as month, count(*) as new_patients
    from patients p join clinics c on c.id = p.clinic_id group by 1, 2
),
invoiced as (
  select i.clinic_id, date_trunc('month', (i.issued_at at time zone c.timezone))::date as month, sum(i.total) as invoiced
    from invoices i join clinics c on c.id = i.clinic_id
   where i.status in ('issued', 'partially_paid', 'paid') group by 1, 2
),
collected as (
  select p.clinic_id, date_trunc('month', (p.paid_at at time zone c.timezone))::date as month, sum(p.amount) as collected
    from payments p join clinics c on c.id = p.clinic_id group by 1, 2
),
months as (
  select clinic_id, month from appts union
  select clinic_id, month from new_patients union
  select clinic_id, month from invoiced union
  select clinic_id, month from collected
)
select m.clinic_id, m.month,
       coalesce(a.appointments, 0)    as appointments,
       coalesce(a.completed, 0)       as completed,
       coalesce(a.no_shows, 0)        as no_shows,
       coalesce(a.unique_patients, 0) as unique_patients,
       coalesce(n.new_patients, 0)    as new_patients,
       coalesce(i.invoiced, 0)::numeric(12,2)  as invoiced,
       coalesce(c.collected, 0)::numeric(12,2) as collected
  from months m
  left join appts a        on a.clinic_id = m.clinic_id and a.month = m.month
  left join new_patients n on n.clinic_id = m.clinic_id and n.month = m.month
  left join invoiced i     on i.clinic_id = m.clinic_id and i.month = m.month
  left join collected c    on c.clinic_id = m.clinic_id and c.month = m.month;

-- REFRESH … CONCURRENTLY (readers are not blocked during a refresh) requires a unique index.
create unique index mv_monthly_clinic_stats_uniq on mv_monthly_clinic_stats (clinic_id, month);

-- Definer-rights wrapper (runs as the owner, who may read the MV) that shows only the caller's clinic.
create view v_monthly_clinic_stats with (security_barrier = true) as
select * from mv_monthly_clinic_stats where clinic_id = app_clinic_id();

-- The app (nightly job / "refresh" button) may refresh, but only through this function, as the owner.
create function refresh_monthly_stats() returns void
  language plpgsql
  security definer
  set search_path = public, pg_temp
  as $$
begin
  refresh materialized view concurrently mv_monthly_clinic_stats;
end
$$;

-- =============================================================================================
-- 3. ai_* views for "Ask OPDesk": the only objects the opdesk_ai role can read.
--    No names, phone numbers, addresses, emails or free-text notes: only ids, dates, categories, amounts.
--    They run with the owner's rights (opdesk_ai has no rights on the base tables, so it cannot read
--    `patients` at all) and filter by the caller's app.clinic_id explicitly. security_barrier stops a
--    query's own conditions or functions from being evaluated before that filter.
-- =============================================================================================
create view ai_appointments with (security_barrier = true) as
select a.id as appointment_id, a.doctor_id, a.patient_id, a.visit_date,
       extract(isodow from a.slot_start at time zone c.timezone)::int as iso_weekday,
       extract(hour from a.slot_start at time zone c.timezone)::int   as hour,
       a.token_no, a.status::text as status, a.source::text as source,
       round(extract(epoch from (a.called_at - a.checked_in_at)) / 60, 1)  as wait_minutes,
       round(extract(epoch from (a.completed_at - a.called_at)) / 60, 1)   as consult_minutes
  from appointments a
  join clinics c on c.id = a.clinic_id
 where a.clinic_id = app_clinic_id();

create view ai_doctors with (security_barrier = true) as
select d.user_id as doctor_id, u.full_name as doctor_name, dp.name as department,
       d.consultation_fee, d.slot_minutes, d.experience_years
  from doctors d
  join users u        on u.id = d.user_id
  join departments dp on dp.id = d.department_id
 where d.clinic_id = app_clinic_id();

create view ai_patients with (security_barrier = true) as
select p.id as patient_id, p.gender::text as gender,
       extract(year from age(current_date, p.date_of_birth))::int as age_years,
       p.blood_group::text as blood_group,
       (p.created_at at time zone c.timezone)::date as registered_on
  from patients p
  join clinics c on c.id = p.clinic_id
 where p.clinic_id = app_clinic_id();

create view ai_diagnoses with (security_barrier = true) as
select co.appointment_id, a.visit_date, a.doctor_id, a.patient_id,
       cd.icd_code, ic.title as diagnosis, ic.chapter, cd.is_primary
  from consultation_diagnoses cd
  join consultations co on co.id = cd.consultation_id
  join appointments a   on a.id = co.appointment_id
  join icd_codes ic     on ic.code = cd.icd_code
 where cd.clinic_id = app_clinic_id();

create view ai_revenue with (security_barrier = true) as
select i.id as invoice_id, i.patient_id, i.status::text as status,
       (i.issued_at at time zone c.timezone)::date as issued_on,
       case when i.appointment_id is not null then 'opd'
            when i.admission_id   is not null then 'ipd' else 'other' end as kind,
       i.subtotal, i.discount, i.tax, i.total,
       coalesce(pp.paid, 0)::numeric(12,2)           as paid,
       (i.total - coalesce(pp.paid, 0))::numeric(12,2) as due
  from invoices i
  join clinics c on c.id = i.clinic_id
  left join (select invoice_id, sum(amount) as paid from payments group by invoice_id) pp on pp.invoice_id = i.id
 where i.clinic_id = app_clinic_id()
   and i.status <> 'draft';

create view ai_payments with (security_barrier = true) as
select pm.id as payment_id, pm.invoice_id, pm.amount, pm.method::text as method,
       (pm.paid_at at time zone c.timezone)::date as paid_on
  from payments pm
  join clinics c on c.id = pm.clinic_id
 where pm.clinic_id = app_clinic_id();

create view ai_beds with (security_barrier = true) as
select ad.id as admission_id, w.name as ward, w.ward_type::text as ward_type, b.bed_code, w.daily_rate,
       ad.patient_id, ad.admitting_doctor_id as doctor_id,
       (ad.admitted_at at time zone c.timezone)::date   as admitted_on,
       (ad.discharged_at at time zone c.timezone)::date as discharged_on,
       ad.discharged_at is null as is_current
  from admissions ad
  join beds b    on b.id = ad.bed_id
  join wards w   on w.id = b.ward_id
  join clinics c on c.id = ad.clinic_id
 where ad.clinic_id = app_clinic_id();

-- =============================================================================================
-- 4. Grants
-- =============================================================================================
grant select on v_daily_revenue, v_doctor_load, v_no_show_by_slot, v_top_diagnoses, v_bed_occupancy,
                v_outstanding_invoices, v_patient_visit_summary, v_monthly_clinic_stats
  to opdesk_app;
revoke all on mv_monthly_clinic_stats from public;          -- nobody but the owner reads the raw MV

revoke execute on function refresh_monthly_stats() from public;
grant execute on function refresh_monthly_stats() to opdesk_app;

grant select on ai_appointments, ai_doctors, ai_patients, ai_diagnoses, ai_revenue, ai_payments, ai_beds
  to opdesk_ai;
