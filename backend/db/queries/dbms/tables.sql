-- dbms/tables: row count of every table the app role may read. RLS applies, so tenant tables show only the
-- signed-in clinic's rows. DBMS concepts: system catalog (pg_class), has_table_privilege, query_to_xml to count
-- a table whose name comes from the catalog (no string-building from user input).
select c.relname as name,
       (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from public.%I', c.relname), false, true, '')))[1]::text::bigint as rows
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relkind = 'r' and has_table_privilege(current_user, c.oid, 'select')
 order by c.relname;
