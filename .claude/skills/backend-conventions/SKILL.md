---
name: backend-conventions
description: How OPDesk backend code is written - Express 5 + TypeScript structure, raw SQL with pg, withTenant transactions, zod validation, errors, auth, logging, tests. Use before writing or changing anything in backend/.
---

# Backend conventions (Express 5 + TypeScript + pg)

## Layout (`backend/`)
```
app/
  server.ts            # starts HTTP server (reads config, listens on API_PORT)
  app.ts               # builds the Express app (middleware, routes, error handler) — exported for tests
  config/env.ts        # loads ../secrets/.env with dotenv, validates with zod, exports typed `env`
  db/pool.ts           # pg Pools: appPool (opdesk_app), aiPool (opdesk_ai); never the owner in runtime code
  db/tx.ts             # withTenant(ctx, fn), withTx(fn)
  db/sql.ts            # sql('patients/search') -> loads backend/db/queries/patients/search.sql (cached)
  middleware/          # requestId, auth (JWT cookie -> req.auth), requireRole(...), validate(schema), rateLimit, errorHandler
  routes/<resource>.routes.ts      # thin: validate -> call service -> send JSON
  services/<resource>.service.ts   # business logic; all DB access via withTenant + sql()
  realtime/queue.sse.ts            # LISTEN queue_<clinic_id> -> Server-Sent Events
  ai/                  # ask-your-data: prompt.ts, generate.ts, guard.ts (SQL validation), run.ts
  jobs/reminders.ts    # node-cron scheduler for notifications
  lib/                 # errors.ts (AppError), money.ts, dates.ts, pdf/invoice.ts
  scripts/             # migrate.ts, reset.ts, seed.ts
db/
  migrations/NNN_name.sql   # schema (owner role)
  queries/<resource>/<name>.sql  # every runtime query, one per file, $1..$n params, comment header
  demos/                    # SQL for /dbms demos and the report (normalization, concurrency, explain)
  seeds/                    # seed helpers + README listing demo logins
tests/api, tests/db, tests/security
```

## Rules
1. **Thin routes, fat services.** A route never contains SQL.
2. **SQL lives in `db/queries/**.sql`**, one statement per file, with a header comment: purpose, params, and the DBMS concept (join, subquery, window…). Load it via `sql('<path>')`. This keeps the SQL visible for the examiner.
3. **Tenant context:** `withTenant({ clinicId, userId }, async (client) => …)` opens a transaction, runs `select set_config('app.clinic_id', $1, true), set_config('app.user_id', $2, true)`, runs fn, then commits or rolls back. `clinicId` comes **only** from the verified JWT, never from the request.
4. **Validation:** every route has a zod schema for `params`, `query` and `body` via `validate()`. Types come from `z.infer`.
5. **Errors:** throw `new AppError(status, code, message)`. The error handler maps Postgres errors: `23505` unique → 409 `conflict`, `23P01` exclusion → 409 `slot_taken`, `23503` FK → 400/409, `23514` check → 400 `invalid`, RLS denial → 404. Response shape: `{ "error": { "code": "slot_taken", "message": "…" } }` (see contracts/API.md). Never leak SQL or stacks.
6. **Auth:** `POST /auth/login` sets the `opdesk_session` cookie (httpOnly, SameSite=Lax, Secure in production, 7 days) containing a JWT `{ sub: userId, clinicId, role }` signed with `JWT_SECRET`. Middleware puts `req.auth`. `requireRole('owner','admin')` per route.
7. **Money:** compute in SQL; return strings. **Dates:** return ISO strings; accept `YYYY-MM-DD` for dates.
8. **Logging:** pino with requestId. Never log bodies of patient/consultation/prescription requests or any phone/email.
9. **Pagination:** `?limit=` (default 25, max 100) and `?cursor=` (keyset on `(created_at, id)`), returning `{ items, nextCursor }`.
10. **Tests:** vitest + supertest against `app.ts` with `DATABASE_URL_TEST`. Every route: happy path, 400, 401/403, cross-tenant 404.

## npm scripts (created in T0.3/T1.11)
`dev` (tsx watch app/server.ts) · `build` (tsc) · `start` · `typecheck` (tsc --noEmit) · `lint` · `test` (vitest run) · `db:migrate` · `db:reset` · `db:seed`
