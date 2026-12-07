-- analytics/top_diagnoses: the ten most frequent diagnoses of the period, with a rank where equal counts share a rank.
-- Params: $1 from, $2 to (dates, inclusive, on appointments.visit_date), $3 doctor id or null, $4 department id or null.
-- DBMS concepts:
--   * WINDOW FUNCTION rank() OVER (ORDER BY cases DESC): ties get the same rank and the next rank is skipped
--     (3, 3, 5), unlike row_number() which would split a tie arbitrarily.
--   * Joins across M:N tables: consultation_diagnoses -> consultations -> appointments (for the date and the
--     doctor) and -> icd_codes (for the title). Every code counts once per consultation (its primary key).
--   * Aggregate first (CTE `counts`), rank after, so the window runs over one row per code.
--   * LIMIT 10 after ORDER BY rank, code: the code breaks ties so the order is stable. A tie that straddles
--     place 10 is cut after ten rows; the ranks shown are still true.
-- v_top_diagnoses (006_views.sql) is per MONTH and cannot be cut to an arbitrary date range, so this reads
-- the base tables.
with counts as (
  select cd.icd_code, count(*) as cases
    from consultation_diagnoses cd
    join consultations co on co.id = cd.consultation_id
    join appointments a   on a.id = co.appointment_id
    join doctors d        on d.user_id = a.doctor_id
   where a.visit_date between $1::date and $2::date
     and ($3::bigint is null or a.doctor_id = $3::bigint)
     and ($4::bigint is null or d.department_id = $4::bigint)
   group by cd.icd_code
)
select c.icd_code, ic.title, c.cases::int as cases,
       (rank() over (order by c.cases desc))::int as rank_no
  from counts c
  join icd_codes ic on ic.code = c.icd_code
 order by rank_no, c.icd_code
 limit 10;
