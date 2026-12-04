-- patients/timeline: everything that happened to one patient, newest first, one keyset page.
-- Params: $1 patient id, $2 rows to fetch (limit + 1), $3 after-at (timestamptz text) or null,
-- $4 after-kind or null, $5 after-id or null.
-- DBMS concepts: UNION ALL of five differently-shaped tables into one (kind, id, at, title, status, detail)
-- relation (no duplicate removal needed: rows of different kinds can never be equal), 3–4-table joins per
-- branch, correlated subqueries with json_agg for the 1:N detail lists, scalar subquery for the amount
-- paid, keyset pagination over the union with the row-value comparison (at, kind, id) < (…).
-- Money is cast to text inside the JSON (a json number would become a JS float).
with entries as (
  -- 1. appointments (OPD visits), at = the booked slot
  select 'appointment'::text                       as kind,
         a.id,
         a.slot_start                              as at,
         'Visit · ' || du.full_name                as title,
         a.status::text                            as status,
         json_build_object(
           'doctorName',     du.full_name,
           'tokenNo',        a.token_no,
           'chiefComplaint', c.chief_complaint,
           'diagnosis',      (select cd.icd_code || ' ' || i.title
                                from consultation_diagnoses cd
                                join icd_codes i on i.code = cd.icd_code
                               where cd.consultation_id = c.id and cd.is_primary)
         )                                         as detail
    from appointments a
    join users du              on du.id = a.doctor_id
    left join consultations c  on c.appointment_id = a.id
   where a.patient_id = $1

  union all
  -- 2. prescriptions, at = when written
  select 'prescription', rx.id, rx.created_at,
         'Prescription · ' || du.full_name,
         null,
         json_build_object(
           'doctorName', du.full_name,
           'items', coalesce((
              select json_agg(json_build_object(
                       'medicine',     m.brand_name || ' (' || m.generic_name || ' ' || m.strength || ')',
                       'dose',         pi.dose,
                       'frequency',    pi.frequency,
                       'durationDays', pi.duration_days) order by pi.line_no)
                from prescription_items pi
                join medicines m on m.id = pi.medicine_id
               where pi.prescription_id = rx.id), '[]'::json),
           'advice', rx.advice)
    from prescriptions rx
    join consultations c on c.id = rx.consultation_id
    join appointments a  on a.id = c.appointment_id
    join users du        on du.id = a.doctor_id
   where a.patient_id = $1

  union all
  -- 3. lab orders, at = result time if resulted, else order time
  select 'lab_order', lo.id, coalesce(lo.resulted_at, lo.ordered_at),
         'Lab order',
         lo.status::text,
         json_build_object(
           'tests', coalesce((
              select json_agg(json_build_object(
                       'code', t.code, 'name', t.name, 'result', li.result_value,
                       'unit', t.unit, 'isAbnormal', li.is_abnormal) order by t.code)
                from lab_order_items li
                join lab_tests t on t.id = li.lab_test_id
               where li.lab_order_id = lo.id), '[]'::json))
    from lab_orders lo
    join consultations c on c.id = lo.consultation_id
    join appointments a  on a.id = c.appointment_id
   where a.patient_id = $1

  union all
  -- 4. invoices, at = issue time (creation time while still a draft)
  select 'invoice', inv.id, coalesce(inv.issued_at, inv.created_at),
         'Invoice ' || inv.invoice_no,
         inv.status::text,
         json_build_object(
           'invoiceNo', inv.invoice_no,
           'total',     inv.total::text,
           'paid',      (select coalesce(sum(pm.amount), 0)::numeric(12,2)::text
                           from payments pm where pm.invoice_id = inv.id))
    from invoices inv
   where inv.patient_id = $1

  union all
  -- 5. admissions (IPD stays), at = admission time
  select 'admission', ad.id, ad.admitted_at,
         'Admitted · ' || w.name || ' ' || b.bed_code,
         case when ad.discharged_at is null then 'admitted' else 'discharged' end,
         json_build_object('bedCode', b.bed_code, 'wardName', w.name, 'dischargedAt', ad.discharged_at)
    from admissions ad
    join beds b  on b.id = ad.bed_id
    join wards w on w.id = b.ward_id
   where ad.patient_id = $1
)
select e.kind,
       e.id::text,
       e.at,
       e.at::text as at_key,
       e.title,
       e.status,
       e.detail
  from entries e
 where $3::timestamptz is null
    or (e.at, e.kind, e.id) < ($3::timestamptz, $4::text, $5::bigint)
 order by e.at desc, e.kind desc, e.id desc
 limit $2;
