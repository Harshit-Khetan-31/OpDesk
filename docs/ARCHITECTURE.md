# Architecture

```mermaid
flowchart LR
  subgraph Browser
    FE[Next.js app<br/>React Query, Motion, Recharts]
    TV[Queue TV board]
  end
  subgraph API["Express 5 API (TypeScript)"]
    R[Routes + zod] --> S[Services]
    S --> TX[withTenant tx<br/>SET LOCAL app.clinic_id]
    SSE[SSE hub] 
    AI[Ask OPDesk<br/>prompt → guard → run]
    JOB[node-cron reminders]
  end
  subgraph PG["PostgreSQL 17"]
    T[(Tables + RLS)]
    V[(Views / MV)]
    F[[Functions + triggers]]
    AIV[(ai_* views)]
  end
  FE -- "REST /api/v1 (cookie JWT)" --> R
  TV -- "SSE /queue/stream" --> SSE
  TX -- "role opdesk_app" --> T
  TX --> V
  TX --> F
  F -- "pg_notify queue_<clinic>" --> SSE
  AI -- "Claude API" --> CL((Anthropic))
  AI -- "role opdesk_ai, read-only, 3s timeout" --> AIV
  JOB --> T
```

## Request lifecycle
1. The browser sends a request with the `opdesk_session` cookie.
2. `auth` middleware verifies the JWT → `req.auth = { userId, clinicId, role }`; `requireRole` checks the role.
3. `validate` (zod) parses params/query/body.
4. The service calls `withTenant(req.auth, client => …)`: BEGIN → `set_config('app.clinic_id', …, true)` → SQL from `db/queries/*.sql` → COMMIT.
5. RLS policies filter every row by `app.clinic_id`; constraints/triggers enforce the rules; errors map to API codes.

## Live queue
Appointment status change → trigger `queue_notify` → `pg_notify('queue_<clinic_id>', json)` → one LISTEN connection in the API → SSE to every connected browser of that clinic → React Query cache update → animated reorder.

## Ask OPDesk
Question → prompt with `ai_*` view schemas → Claude returns SQL → `guard.ts` (one SELECT, ai_* only, denylisted functions, LIMIT) → run on `opdesk_ai` in a READ ONLY transaction with `statement_timeout` and tenant context → rows + chart hint → logged in `ai_query_log`.

## Deployment (Phase 8)
| Part | Host | Notes |
|---|---|---|
| Frontend | Vercel | `NEXT_PUBLIC_API_URL`; prefer a rewrite `/api/*` → Render so cookies are same-site |
| Backend | Render web service | Node 22; env vars from the Render dashboard; health check `/health` |
| Database | Neon (Postgres 17) | run bootstrap roles + migrations; pooled URL for the app |
| Secrets | each dashboard | never in git; `secrets/.env` only locally |
