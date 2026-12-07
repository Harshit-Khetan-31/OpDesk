-- dbms/triggers: every user trigger with its definition. DBMS concept: pg_trigger, pg_get_triggerdef.
select t.tgname as name, c.relname as table, pg_get_triggerdef(t.oid) as sql
  from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
 where not t.tgisinternal and n.nspname = 'public' order by c.relname, t.tgname;
