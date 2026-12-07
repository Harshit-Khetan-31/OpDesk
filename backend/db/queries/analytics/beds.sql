-- analytics/beds: beds, occupied beds and the occupancy rate of every ward, as of now.
-- Params: none (the period and the doctor / department filters do not apply to a live count).
-- DBMS concepts: VIEW REUSE (v_bed_occupancy, 006_views.sql: LEFT JOIN wards -> active beds -> open admissions,
-- with the open admissions counted per bed first so a bed is never counted twice). The view reports a ward
-- without beds as 0 %; the contract says "null when there is nothing to divide", so CASE turns that into NULL.
select b.ward_id::text as ward_id, b.ward as name, b.ward_type::text as ward_type,
       b.beds::int, b.occupied::int, b.free::int,
       case when b.beds = 0 then null else b.occupancy_pct::float8 end as rate
  from v_bed_occupancy b
 order by b.ward, b.ward_id;
