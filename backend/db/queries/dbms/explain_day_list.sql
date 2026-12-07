-- dbms/explain_day_list: a doctor's day list in token order (served by appointments_token_uniq).
-- Params: $1 doctor id, $2 date.
select a.token_no, a.slot_start, a.status from appointments a where a.doctor_id = $1 and a.visit_date = $2 order by a.token_no
