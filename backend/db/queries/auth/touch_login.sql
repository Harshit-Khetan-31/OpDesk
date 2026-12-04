-- auth/touch_login: remember when a user last signed in.
-- Params: $1 user id. Runs inside withTenant (RLS + the users UPDATE grant of opdesk_app).
-- DBMS concepts: UPDATE by primary key; the set_updated_at trigger (001) also stamps updated_at.
update users
   set last_login_at = now()
 where id = $1;
