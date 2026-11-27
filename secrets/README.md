# secrets/

Only `.env.example` and this README are committed. Your real `secrets/.env` is git-ignored, and Claude Code is blocked from reading it.

## Fill in `secrets/.env` (local development)
| Key | What to put | Example (local) |
|---|---|---|
| `NODE_ENV` | `development` | `development` |
| `API_PORT` | backend port | `4000` |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | superuser for the Docker container (only used by docker compose and bootstrap) | `postgres` / a long random password / `postgres` |
| `DATABASE_URL_OWNER` | owner role, for migrations | `postgres://opdesk_owner:<owner-password>@localhost:5432/opdesk` |
| `DATABASE_URL` | app role | `postgres://opdesk_app:<app-password>@localhost:5432/opdesk` |
| `DATABASE_URL_READONLY` | AI role | `postgres://opdesk_ai:<ai-password>@localhost:5432/opdesk` |
| `DATABASE_URL_TEST` | owner role on the test DB | `postgres://opdesk_owner:<owner-password>@localhost:5432/opdesk_test` |
| `JWT_SECRET` | 64 random characters | generate: `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"` |
| `CORS_ORIGIN` | frontend URL | `http://localhost:3000` |
| `NEXT_PUBLIC_API_URL` | backend URL (public, not secret) | `http://localhost:4000` |
| `ANTHROPIC_API_KEY` | from console.anthropic.com (only needed when `AI_MODE=live`) | leave empty at first |
| `ANTHROPIC_MODEL` | model id; check console.anthropic.com for current ids | e.g. `claude-sonnet-5-5` |
| `AI_MODE` | `mock` (no key needed) or `live` | `mock` |
| `NOTIFY_PROVIDER` | `mock` or `whatsapp` | `mock` |
| `WHATSAPP_API_URL` / `WHATSAPP_API_TOKEN` | only if you connect a real provider later | empty |
| `DEMO_MODE` | `true` enables the /dbms live demos | `true` |

Use **three different passwords** for opdesk_owner, opdesk_app and opdesk_ai. You type them once when running `backend/db/bootstrap.sql` (task T0.2).

## If a key leaks (pushed to GitHub, pasted in chat, screenshotted)
1. **Revoke it immediately** at the provider (Anthropic console → API keys → delete; change DB passwords with `alter role … password …`; rotate `JWT_SECRET`, which logs everyone out).
2. Put the new value in `secrets/.env` (and in the Render/Vercel/Neon dashboards if deployed).
3. If it was committed, removing it in a new commit is **not enough**. The old commit still has it. Revoking (step 1) is what protects you. Rewrite history only if needed, and ask for help first.
4. Add a line to `plan/LESSONS.md`.
