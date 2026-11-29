# secrets/

Only `.env.example` and this README are committed. Your real `secrets/.env` is git-ignored, and Claude Code is blocked from reading it.

## Do this now (about 5 minutes)

**1. Create the file.** From the `opdesk` folder, in PowerShell:
```powershell
Copy-Item secrets\.env.example secrets\.env
```

**2. Invent 4 passwords** (letters and numbers only, no symbols, so they never need escaping). Write them on paper:
- `PGPASS`: the password of the `postgres` superuser (the one you set when installing PostgreSQL)
- `OWNERPASS`, `APPPASS`, `AIPASS`: three **different** new passwords. The roles `opdesk_owner`, `opdesk_app` and `opdesk_ai` do not exist yet; task T0.2 creates them with these passwords.

**3. Make a JWT secret.** Run this and copy the output:
```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

**4. Open `secrets/.env` and fill it in exactly like this** (replace the capitalised words):

```
NODE_ENV=development
API_PORT=4000
CORS_ORIGIN=http://localhost:3000
NEXT_PUBLIC_API_URL=http://localhost:4000

POSTGRES_USER=postgres
POSTGRES_PASSWORD=PGPASS
POSTGRES_DB=postgres

DATABASE_URL_OWNER=postgres://opdesk_owner:<OWNERPASS>@localhost:5432/opdesk
DATABASE_URL=postgres://opdesk_app:<APPPASS>@localhost:5432/opdesk
DATABASE_URL_READONLY=postgres://opdesk_ai:<AIPASS>@localhost:5432/opdesk
DATABASE_URL_TEST=postgres://opdesk_owner:<OWNERPASS>@localhost:5432/opdesk_test

JWT_SECRET=PASTE_THE_OUTPUT_FROM_STEP_3

AI_MODE=mock
NOTIFY_PROVIDER=mock
DEMO_MODE=true
```

Leave these empty for now (they are already in the example file): `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL`, `WHATSAPP_API_URL`, `WHATSAPP_API_TOKEN`.

**5. Save, then tell Claude "secrets done".** Do not paste the values into chat.

---

## What each key means (reference)
| Key | Meaning |
|---|---|
| `NODE_ENV` | `development` locally |
| `API_PORT` | backend port, `4000` |
| `CORS_ORIGIN` | frontend URL the backend allows, `http://localhost:3000` |
| `NEXT_PUBLIC_API_URL` | backend URL the frontend calls (public, not secret) |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | the PostgreSQL superuser. Used only to run the bootstrap script in T0.2 (and by docker compose if you ever use Docker) |
| `DATABASE_URL_OWNER` | role `opdesk_owner`: runs migrations only |
| `DATABASE_URL` | role `opdesk_app`: what the running backend uses |
| `DATABASE_URL_READONLY` | role `opdesk_ai`: read-only, used only by the "Ask OPDesk" AI |
| `DATABASE_URL_TEST` | role `opdesk_owner` on the `opdesk_test` database, for tests |
| `JWT_SECRET` | signs login cookies. Changing it logs everyone out |
| `ANTHROPIC_API_KEY` | from console.anthropic.com. Only needed when `AI_MODE=live` |
| `ANTHROPIC_MODEL` | model id, e.g. `claude-sonnet-5-5` (only for `AI_MODE=live`) |
| `AI_MODE` | `mock` (no key needed) or `live` |
| `NOTIFY_PROVIDER` | `mock` or `whatsapp` |
| `WHATSAPP_API_URL` / `WHATSAPP_API_TOKEN` | only if you connect a real provider later |
| `DEMO_MODE` | `true` enables the /dbms live demos |

## If a key leaks (pushed to GitHub, pasted in chat, screenshotted)
1. **Revoke it immediately** at the provider (Anthropic console → API keys → delete). For database passwords run `alter role … password …`. Rotate `JWT_SECRET`.
2. Put the new value in `secrets/.env` (and in the Render/Vercel/Neon dashboards if deployed).
3. If it was committed, removing it in a new commit is **not enough**; the old commit still has it. Revoking (step 1) is what protects you. Ask for help before rewriting history.
4. Add a line to `plan/LESSONS.md`.
