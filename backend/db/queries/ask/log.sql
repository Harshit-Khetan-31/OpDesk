-- ask/log: record one Ask OPDesk question, the SQL written for it and what happened.
-- Params: $1 clinic, $2 user, $3 question, $4 generated sql or null, $5 status (ok | rejected | error),
-- $6 reject reason or null, $7 row count or null, $8 duration ms or null.
insert into ai_query_log (clinic_id, user_id, question, generated_sql, status, reject_reason, row_count, duration_ms)
values ($1, $2, $3, $4, $5, $6, $7, $8);
