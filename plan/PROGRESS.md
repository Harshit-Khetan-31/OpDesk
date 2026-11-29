# Progress

**Last updated:** 2026-11-29 (T0.2 done)
**Current phase:** 0 Setup
**Next:** T0.3, scaffold the backend (Express 5 + TypeScript) (`/task T0.3`). T0.4 (frontend) is also unblocked.

## Done
- Scaffold: CLAUDE.md, .claude (agents, commands, skills, hooks), plan, prompts (52 tasks), contracts v1 draft, docs (data model, API notes, coverage map), design tokens.
- **T0.1** Verify scaffold and tools: `scripts/check.ps1` printed CHECK PASSED (52 tasks all have prompts, guard scan 138 files clean). Versions recorded below. User confirmed `secrets/.env` exists; all 15 required keys were checked as set (names only, values not read).
- **T0.2** Roles and databases: `backend/db/bootstrap.sql` + `run-bootstrap.ps1` / `verify-roles.ps1` (passwords read from secrets/.env by the script, via psql `getenv`). User ran both; output: opdesk_owner, opdesk_app, opdesk_ai connect to `opdesk` and opdesk_owner to `opdesk_test`; opdesk_ai shows read_only=on, statement_timeout=3s; `create table` as opdesk_ai fails "cannot execute CREATE TABLE in a read-only transaction"; all three roles rolsuper=f, rolbypassrls=f; btree_gist 1.7, pg_trgm 1.6, pgcrypto 1.3 in both databases.

## In progress
_(nothing)_

## Known issues
- `git status` shows `scripts/check.sh` mode change 100755 to 100644 (Windows file system; no content change).
- `.gitignore` previously ignored `secrets/.env.example` (the `.env.*` rule); fixed with a `!secrets/.env.example` line after it. The template is untracked until the next commit.
- Postgres `postgres` superuser password was briefly set to a placeholder during install; user changed it (they reported done).
- Docker not installed: not needed, native PostgreSQL is used.

## Environment
- OS: Windows 11 Home (10.0.26300) - Node: v24.19.0 - npm: 11.17.0 - Git: 2.56.0.windows.4 - Claude Code: 2.1.280
- PostgreSQL: 17.12 native install at `D:\Postgres` (data in `D:\Postgres\data`), service `postgresql-x64-17` running; `psql` at `D:\Postgres\bin` (user PATH)
- Docker: not installed (not used) - Next.js: _T0.4_ - Tailwind: _T0.4_

## Handoff
**2026-11-29, end of session.** T0.1 and T0.2 are done and ticked, but **not committed yet** (12 changed/new files: plan/*, docs/DBMS-COVERAGE.md, .gitignore, secrets/README.md, secrets/.env.example (now tracked), backend/db/{bootstrap.sql,_env.ps1,run-bootstrap.ps1,verify-roles.ps1,README.md}). Check script passes.

Next session:
1. Commit T0.1 + T0.2 (`/checkpoint T0.2`).
2. `/task T0.3`: backend skeleton (Express 5 + TypeScript, `GET /health` with a DB check, test/typecheck/lint scripts). Needs `npm install` approvals.
3. Then T0.4 (frontend skeleton), then Phase 1 starting with T1.1 (ER diagram).

Reminders: PostgreSQL 17 runs as the Windows service `postgresql-x64-17` (auto-start) from `D:\Postgres`. Re-run `backend/db/verify-roles.ps1` any time to re-check the roles.
