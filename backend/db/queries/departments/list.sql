-- departments/list: departments with how many doctors each has.
-- DBMS concepts: LEFT JOIN + GROUP BY (departments with no doctors still appear, with 0).
select d.id::text, d.name, d.description, count(doc.user_id)::int as doctor_count
  from departments d
  left join doctors doc on doc.department_id = d.id
 group by d.id
 order by d.name;
