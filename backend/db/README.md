# backend/db

| Path | What it is |
|---|---|
| `bootstrap.sql` | One-time setup: roles `opdesk_owner`, `opdesk_app`, `opdesk_ai`; databases `opdesk` and `opdesk_test`; extensions; permission clean-up. Safe to re-run. |
| `run-bootstrap.ps1` | Runs `bootstrap.sql` as the PostgreSQL superuser, reading passwords from `secrets/.env` |
| `verify-roles.ps1` | Proves the roles, the read-only AI role and the extensions work (prints no passwords) |
| `_env.ps1` | Helper used by the two scripts above |
| `migrations/` | The real schema, numbered `NNN_name.sql` (starts in T1.4). Applied by `npm run db:migrate` (see below) |
| `demos/` | Teaching SQL for the report and viva. Each demo builds its own `demo` schema in `opdesk_test`. Run one with `powershell -ExecutionPolicy Bypass -File backend/db/demos/run-demo.ps1 01_normalization.sql` |

## Native Windows install (this project's setup)
Prerequisites: PostgreSQL 17 running as a service, `psql` on PATH (`D:\Postgres\bin`), and `secrets/.env` filled in (see `secrets/README.md`). `POSTGRES_USER` / `POSTGRES_PASSWORD` must be the superuser's login, and the three `DATABASE_URL*` values hold the passwords the new roles will get.

From the `opdesk` folder:
```powershell
powershell -ExecutionPolicy Bypass -File backend/db/run-bootstrap.ps1
powershell -ExecutionPolicy Bypass -File backend/db/verify-roles.ps1
```
Expect `verify-roles.ps1` to show: all four connections succeed, `opdesk_ai` reports `read_only = on` and `3s`, `create table` as `opdesk_ai` fails with a read-only error, `rolbypassrls = f` for all three roles, and `btree_gist`, `pg_trgm`, `pgcrypto` in both databases.

Changing a role's password later: edit the URL in `secrets/.env`, then re-run `run-bootstrap.ps1`.

## Docker alternative (not used here)
```bash
docker compose up -d db
```
Then pass the same three passwords as environment variables into the container's psql:
```bash
docker exec -i -e OPDESK_OWNER_PASSWORD=... -e OPDESK_APP_PASSWORD=... -e OPDESK_AI_PASSWORD=... opdesk-db \
  psql -U "$POSTGRES_USER" -d postgres -v ON_ERROR_STOP=1 -f - < backend/db/bootstrap.sql
```

## Why the passwords come from environment variables
`bootstrap.sql` reads them with psql's `\getenv`, so no secret is written in the file or typed on a command line, and nothing is committed. `\getenv` needs psql 15 or newer (you have 17).

## What bootstrap does not do
It does not create tables or grant table permissions. Those come with the migrations (T1.4 onward): the owner creates the tables, then `opdesk_app` gets DML and `opdesk_ai` gets `SELECT` on the `ai_*` views only.

## Migrations, reset and seed (from `backend/`)
| Command | Target | What it does |
|---|---|---|
| `npm run db:migrate` | `opdesk` (`DATABASE_URL_OWNER`) | applies pending `migrations/NNN_name.sql` in order, each in its own transaction, and records it in `schema_migrations(version, name, checksum, applied_at)` |
| `npm run db:migrate -- --test` | `opdesk_test` (`DATABASE_URL_TEST`) | the same on the test database |
| `npm run db:reset -- --test` | `opdesk_test` | drops and recreates the `public` schema (and its 3 extensions). Refused in production, and refused for a database not ending in `_test` unless `NODE_ENV=development` |
| `npm run db:seed [-- --test]` | `opdesk` / `opdesk_test` | fills an empty, migrated database with 3 demo clinics and a year of data (~90 s); see `seeds/README.md` for demo logins |

The runner (`app/scripts/migrate-lib.ts`) stops **before applying anything** when:
- an applied file was edited (its sha256 differs from `schema_migrations.checksum`; CRLF/LF differences are ignored),
- an applied file was deleted,
- a new file is numbered before the latest applied one,
- a file name is not `NNN_name.sql`, two files share a number, or a file contains its own `BEGIN`/`COMMIT`.

A failing migration is rolled back completely and the error names the file, line and SQLSTATE. A `pg_advisory_lock` stops two runners from applying the same file at once. Tests: `tests/db/migrate.test.ts`.
