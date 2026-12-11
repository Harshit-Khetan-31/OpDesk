# Deploying OPDesk (Neon + Render + Vercel)

```
browser ──► Vercel (Next.js, https://<project>.vercel.app)
               │  /api/*  is forwarded (next.config.ts rewrites, API_ORIGIN)
               ▼
            Render (Express API, rootDir backend, render.yaml)
               │  DATABASE_URL (opdesk_app), DATABASE_URL_READONLY (opdesk_ai)
               ▼
            Neon (PostgreSQL 17, database opdesk, direct endpoint: LISTEN/NOTIFY needs it)
```

The browser only ever talks to the Vercel domain, so the login cookie is first-party (`SameSite=Lax; Secure`)
and no cross-site cookie settings are needed. Secrets are typed into the Neon/Render/Vercel dashboards or kept
in `secrets/.env.neon` (git-ignored); none are in the repository.

## 1. Neon (database)
1. neon.tech → sign in → **New project**: name `opdesk`, PostgreSQL **17**, region **AWS Asia Pacific (Singapore)**.
2. On the dashboard, **Connect** → copy the connection string (role `neondb_owner`).
3. In the opdesk folder run:
   `powershell -ExecutionPolicy Bypass -File backend/db/neon-setup.ps1`
   and paste the string when asked (the input is hidden). The script creates the roles `opdesk_owner`,
   `opdesk_app`, `opdesk_ai` with new random passwords, the `opdesk` database and extensions, runs the migrations
   and loads the demo data (3 fake clinics). All values go to `secrets/.env.neon`. It is safe to run again.

## 2. Render (API)
1. render.com → **New → Blueprint** → choose the GitHub repo `Open_Desk` → it reads `render.yaml`.
2. Fill the three empty values:
   - `DATABASE_URL` and `DATABASE_URL_READONLY`: copy from `secrets/.env.neon`.
   - `CORS_ORIGIN`: the Vercel URL from step 3 (for example `https://opdesk.vercel.app`, no trailing slash).
     If Vercel is not created yet, put a placeholder and change it after step 3 (Render redeploys).
3. Apply. When the deploy is live, open `https://<service>.onrender.com/health` → `{"ok":true,"db":"up",...}`.

Free Render services sleep after 15 minutes without traffic; the first request then takes about a minute.
Open the site a minute before showing it.

## 3. Vercel (web)
1. vercel.com → **Add New → Project** → import `Open_Desk`.
2. **Root Directory**: `frontend` (framework Next.js is detected).
3. Environment variables:
   - `NEXT_PUBLIC_API_URL` = `/`
   - `API_ORIGIN` = the Render URL, e.g. `https://opdesk-api.onrender.com`
4. Deploy. Then put the Vercel URL into Render's `CORS_ORIGIN` if it was a placeholder.

## 4. Check
Open the Vercel URL → **Sign in** → clinic `sanjeevani-pune`, `owner@sanjeevani.demo`, password `Demo@1234`
(fake demo account, see `backend/db/seeds/README.md`). Check Today (live queue), book a visit, a consultation,
an invoice PDF, the dashboard and Ask OPDesk.
