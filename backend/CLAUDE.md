# backend/: rules for Claude

Read the root `CLAUDE.md` first. This file adds backend-only rules. Full conventions are in `.claude/skills/backend-conventions/SKILL.md`; SQL rules are in `.claude/skills/postgres-dbms/SKILL.md`.

## What lives here
- `app/`: Express 5 + TypeScript source (config, db, middleware, routes, services, realtime, ai, jobs, lib, scripts)
- `db/migrations/`: **the real schema** (numbered .sql files, never edited once committed)
- `db/queries/`: every runtime SQL statement, one file each, with a header comment naming the DBMS concept
- `db/demos/`: SQL for the report and the /dbms page (normalization, explain, concurrency)
- `db/seeds/`: catalog CSVs (ICD codes, medicines) + README with demo logins
- `tests/api`, `tests/db`, `tests/security`
- `data/`: git-ignored scratch (dumps, exports)

## Order of work for any API feature
1. The contract entry exists in `contracts/API.md` (if not, run `/contract` first).
2. Is the SQL object there (table/view/function)? If not → `/migrate`.
3. Write the query files in `db/queries/<resource>/`.
4. Service (uses `withTenant` + `sql()`), then route (zod + requireRole).
5. Tests (happy, 400, 401/403, cross-tenant 404), then run them and show the summary.
6. Mark the contract entry `implemented (Tx.y)`.

## Hard rules
- No ORM, no query builder, no string-built SQL. `$1` params only.
- Runtime code never connects as `opdesk_owner`. Only `scripts/migrate.ts`/`reset.ts` do.
- `clinicId` comes only from `req.auth`. Never read it from body/query/params.
- Money stays a string from Postgres to JSON; compute in SQL.
- Don't log request bodies on patient/consultation/prescription/billing routes. Phones/emails are redacted in pino.
- Every new env key → root CLAUDE.md §6 + `secrets/.env.example` (ask the user) + `app/config/env.ts` zod schema.

## Commands (from backend/)
`npm run dev` · `npm test` · `npm run typecheck` · `npm run lint` · `npm run db:migrate` · `npm run db:reset` · `npm run db:seed` (add `-- --test` for the test DB)
