-- ask/history: the signed-in user's last 20 questions. Params: $1 user id. RLS limits the rows to the clinic.
select id::text, question, status, row_count, created_at from ai_query_log where user_id = $1 order by id desc limit 20;
