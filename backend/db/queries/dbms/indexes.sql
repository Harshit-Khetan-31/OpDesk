-- dbms/indexes: every index with its CREATE statement. DBMS concept: pg_indexes.
select indexname as name, tablename as table, indexdef as sql from pg_indexes where schemaname = 'public' order by tablename, indexname;
