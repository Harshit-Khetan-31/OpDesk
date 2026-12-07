-- dbms/views: the SQL text of every reporting and AI view. DBMS concept: pg_views (views are stored queries).
select viewname as name, definition as sql from pg_views where schemaname = 'public' and viewname ~ '^(v_|ai_)' order by viewname;
