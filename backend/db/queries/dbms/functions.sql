-- dbms/functions: the project's own functions with their full source (extension functions are left out).
-- DBMS concept: pg_proc, pg_get_functiondef, pg_depend (deptype 'e' = belongs to an extension).
select p.proname as name, pg_get_functiondef(p.oid) as sql
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.prokind = 'f'
   and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
 order by p.proname;
