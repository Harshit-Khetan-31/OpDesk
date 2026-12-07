-- catalog/lab_tests: the clinic's active lab tests (RLS limits the rows to the session's clinic).
select id::text, code, name, price::text, sample_type, unit, reference_range, turnaround_hours
  from lab_tests
 where is_active
 order by name;
