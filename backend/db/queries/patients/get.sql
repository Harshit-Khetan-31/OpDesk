-- patients/get: one patient's profile with allergies and visit/billing summary.
-- Params: $1 patient id.
-- DBMS concepts: LATERAL correlated subqueries with aggregate FILTER for the summary, a nested correlated
-- scalar subquery (amount paid per invoice), json_agg for the allergy list (multivalued attribute stored
-- in its own table, 1NF), money cast to text (never a JS float).
-- The summary follows the same rules as the view v_patient_visit_summary (006): completed visits, invoices
-- that are not draft/void. It is not read from the view because the view's payments derived table is
-- grouped before the join, so the planner cannot push `patient_id = $1` into it: EXPLAIN showed every
-- payment of the clinic aggregated (15,357 rows, 26 ms) for one profile; the LATERAL form reads only this
-- patient's rows through appointments_patient_idx, invoices_patient_idx and payments_invoice_idx.
select p.id::text,
       p.mrn,
       p.full_name,
       p.gender,
       p.date_of_birth,
       p.phone,
       p.email,
       p.address_line,
       p.city,
       p.pincode,
       p.blood_group,
       p.emergency_contact_name,
       p.emergency_contact_phone,
       p.created_at,
       coalesce((
         select json_agg(json_build_object('allergen', a.allergen, 'severity', a.severity, 'notes', a.notes)
                         order by a.allergen)
           from patient_allergies a
          where a.patient_id = p.id
       ), '[]'::json)                                  as allergies,
       v.visits::int                                   as visits,
       v.last_visit,
       b.billed::numeric(12,2)::text                   as total_billed,
       (b.billed - b.paid)::numeric(12,2)::text        as outstanding
  from patients p
  cross join lateral (
    select count(*) filter (where a.status = 'completed')           as visits,
           max(a.visit_date) filter (where a.status = 'completed')  as last_visit
      from appointments a
     where a.patient_id = p.id
  ) v
  cross join lateral (
    select coalesce(sum(i.total), 0) as billed,
           coalesce(sum((select coalesce(sum(pm.amount), 0) from payments pm where pm.invoice_id = i.id)), 0) as paid
      from invoices i
     where i.patient_id = p.id
       and i.status not in ('draft', 'void')
  ) b
 where p.id = $1;
