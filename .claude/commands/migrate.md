---
description: Create a new database migration the right way
argument-hint: <short_snake_case_name>
---
Migration name: $ARGUMENTS

1. List `backend/db/migrations/` and choose the next number (`NNN`, zero-padded to 3 digits).
2. Read `docs/DATA-MODEL.md`, the migrations that define the tables you touch, and `.claude/skills/postgres-dbms/SKILL.md`.
3. Write `backend/db/migrations/NNN_$ARGUMENTS.sql`:
   - A header comment: purpose, and which DBMS concept it demonstrates
   - No `BEGIN/COMMIT` (the runner wraps each file in a transaction)
   - Tenant tables: `clinic_id`, RLS enable+force+policy, and an index on `clinic_id`
   - Grants for `opdesk_app` (and `opdesk_ai` for `ai_*` views)
4. Run `npm run db:migrate` (in backend/), then verify with a query and show the output.
5. Update `docs/DATA-MODEL.md` (tables, mermaid ER) and `docs/DBMS-COVERAGE.md`.
6. Never edit an already-committed migration.
