# OPDesk: project rules for Claude

OPDesk is a **multi-tenant clinic management and analytics platform**. Small clinics and nursing homes in India use it to run their OPD: patients, appointments, a live token queue, consultations, prescriptions, lab orders, beds, billing, and an analytics dashboard with an "ask your data" AI.

It is a **DBMS course project** (graded on ER modelling, normalization, SQL joins/subqueries, aggregation and views, and other DBMS concepts) **and** a portfolio product that should be good enough to sell. Every decision serves both goals: the SQL must be visible and explainable, and the product must feel real.

One developer (solo) works with Claude Code. Frontend and backend are still kept strictly separate.

---

## 0. Start of every session
1. The SessionStart hook prints `plan/PROGRESS.md`, `plan/LESSONS.md`, the branch and recent commits. Read them.
2. Run `/start` if the user has not given a task. It picks the next unchecked step in `plan/TASKS.md`.
3. Work on **one task id at a time** (e.g. `T2.6`). Its ready prompt is in `prompts/T2.6.md`.
4. Finish with `/checkpoint`. Before a break, use `/handoff`.

## 1. Where each truth lives (read the file, do not guess)
| Question | The only source of truth |
|---|---|
| What are we building, in what order? | `plan/PLAN.md`, `plan/TASKS.md` |
| What is done / what's next? | `plan/PROGRESS.md` |
| Why was X chosen? | `plan/DECISIONS.md` |
| Bugs we already hit | `plan/LESSONS.md` |
| Tables, columns, constraints, ER diagram | `docs/DATA-MODEL.md` (design) → `backend/db/migrations/*.sql` (actual, wins if they differ; then fix the doc) |
| Which DBMS concept is demonstrated where | `docs/DBMS-COVERAGE.md` |
| HTTP endpoints, request/response shapes, error codes | `contracts/API.md` + `contracts/examples/` |
| Colours, fonts, spacing, motion, anti-slop rules | `.claude/skills/opdesk-design/SKILL.md` |
| Backend code style | `.claude/skills/backend-conventions/SKILL.md`, `backend/CLAUDE.md` |
| Frontend code style | `.claude/skills/frontend-conventions/SKILL.md`, `frontend/CLAUDE.md` |
| SQL, migrations, RLS, triggers, views | `.claude/skills/postgres-dbms/SKILL.md` |
| Third-party APIs (Anthropic, WhatsApp, etc.) | `docs/API-NOTES.md`, which holds verified facts only |
| Environment variable names | Section 6 below (you cannot read `secrets/`) |

If two sources disagree, **stop and tell the user** which files conflict. Do not pick one silently.

## 2. Stack (fixed; changing it requires an entry in plan/DECISIONS.md)
- **Database:** PostgreSQL 16+ (17 preferred). Extensions: `btree_gist`, `pg_trgm`, `pgcrypto`. Local DB via `docker-compose.yml` or a native Windows install.
- **Backend:** Node.js 22 LTS+, **Express 5**, **TypeScript** (strict), `tsx` for dev, `pg` (node-postgres) with **raw SQL, no ORM, no query builder**, `zod` for validation, `pino` for logs, `helmet`, `cors`, `cookie-parser`, `express-rate-limit`, `bcryptjs`, `jsonwebtoken`, `pdfkit`, `node-cron`, `@anthropic-ai/sdk`, `@faker-js/faker` (seed only). Tests: `vitest` + `supertest`.
- **Frontend:** **Next.js (App Router) + TypeScript**, **Tailwind CSS v4** (CSS-first `@theme`, no `tailwind.config.js` colour palette), Radix UI primitives (via shadcn/ui *source copies* that are fully restyled), `motion` (import from `motion/react`), `recharts` for standard charts and hand-written SVG for signature graphics, `@phosphor-icons/react` for icons, `cmdk` for the command palette, `sonner` for toasts, `date-fns`, `@tanstack/react-query` for data fetching, `react-hook-form` + `zod` for forms, `clsx` + `tailwind-merge`.
- **Fonts:** Source Serif 4 (display/numbers), IBM Plex Sans (UI), IBM Plex Mono (IDs, amounts, SQL), all via `next/font/google`.
- **Deploy:** Postgres on Neon, backend on Render, frontend on Vercel.

**Versions:** never assume an API from memory. Check the version in `package.json` / `node_modules/<pkg>/package.json` and follow the `verify-before-use` skill. This matters most for Next.js, Tailwind v4, Express 5, `motion`, and the Anthropic SDK, whose APIs changed recently.

## 3. Never-break rules
1. **Contract first.** Any endpoint change goes into `contracts/API.md` (and an example in `contracts/examples/`) *before* backend code, and the backend comes *before* the frontend. The frontend never calls an endpoint that is not in the contract.
2. **Schema changes only by a new numbered migration** in `backend/db/migrations/NNN_name.sql`. Never edit a migration that has already been committed; write a new one. Update `docs/DATA-MODEL.md` in the same commit.
3. **Raw SQL with parameters only** (`$1, $2`). Never build SQL by string-concatenating user input. The single exception is the AI module, which runs model-written SQL only through the guarded path in `backend/app/ai/` (read-only role, single SELECT, view allowlist, timeout, row limit).
4. **Tenant isolation is enforced by the database.** Every tenant table has `clinic_id` and a Row-Level Security policy. Every request runs its queries inside `withTenant(clinicId, userId, fn)`, which does `SET LOCAL app.clinic_id` / `app.user_id` in a transaction. The app connects as `opdesk_app`, never as the table owner.
5. **Secrets live only in `secrets/.env`.** Never read, print, or edit anything in `secrets/` except to tell the user which key to add. Never hard-code keys, tokens, passwords or connection strings. Never commit `.env` files.
6. **Money is `numeric(12,2)` in SQL and a string in JSON** (`"1250.00"`). Never use JS floats for money arithmetic; let SQL compute totals.
7. **Time:** store `timestamptz`; the clinic's timezone is `clinics.timezone` (default `Asia/Kolkata`). Dates in JSON are ISO 8601 strings.
8. **No fake completeness.** Do not write `// TODO: implement` inside code you say is done, do not stub a function and call the task finished, and do not invent test results. If something is not done, say so in `plan/PROGRESS.md`.
9. **Follow the design system exactly.** Colours come only from the tokens. The guard hook rejects raw hex colours and default Tailwind palette classes (`bg-blue-500`, `text-indigo-600`, `from-purple-…`) in `frontend/src`. The design rules in section 7 are requirements, not suggestions.
10. **No overclaiming in code, copy or docs.** The guard rejects words like "unbreakable", "military-grade", "100% secure", "hack-proof". <!-- guard:allow -->
11. **Patient data is sensitive.** Never log full patient records, phone numbers, or prescriptions. Seed data is fake (Faker, `en_IN` locale). The AI module only sees `ai_*` views, which exclude names, phones and addresses.
12. **Stay on the current task.** Don't refactor unrelated files or add features that aren't in `plan/TASKS.md`. If you think something is missing, add it to `plan/TASKS.md` under "Proposed" and tell the user.
13. **Git:** commit on the current branch only via `/checkpoint`. Never force-push, never `reset --hard`, never `rm -rf`.

## 4. Anti-hallucination protocol
- **Before using** any file, function, column, route, env key, package or CLI flag, confirm it exists: `Grep`/`Read` for code, `backend/db/migrations` for columns, `contracts/API.md` for routes, `package.json` for packages. Use the `verify-before-use` skill.
- **Before writing SQL**, open the migration that defines the tables you touch and copy the column names from there.
- **Before calling a library API you are not sure of**, read its type definitions in `node_modules` or its installed README, and note what you learned in `docs/API-NOTES.md`.
- **Never claim something works without running it.** Run the test, the query or the page, and quote the real output.
- If you are unsure, **say "I'm not sure" and check**, or ask the user one specific question.

## 5. Commands
Run from the repo root unless stated otherwise.

| What | Command |
|---|---|
| Full check (tests, types, lint, secret scan) | Windows: `powershell -ExecutionPolicy Bypass -File scripts/check.ps1` · macOS/Linux: `bash scripts/check.sh` |
| Start database (Docker) | `docker compose up -d db` |
| Backend dev server (port 4000) | `cd backend && npm run dev` |
| Run migrations / reset DB / seed | `cd backend && npm run db:migrate` · `npm run db:reset` · `npm run db:seed` |
| Backend tests | `cd backend && npm test` |
| Frontend dev server (port 3000) | `cd frontend && npm run dev` |
| Frontend type check / lint | `cd frontend && npm run typecheck && npm run lint` |

These npm scripts are created in tasks T0.3, T0.4 and T1.3. Until then, they do not exist; don't claim they do.

## 6. Environment variables (names only; values are in `secrets/.env`)
`NODE_ENV`, `API_PORT`, `DATABASE_URL` (role `opdesk_app`), `DATABASE_URL_OWNER` (migrations only), `DATABASE_URL_READONLY` (AI only, role `opdesk_ai`), `DATABASE_URL_TEST`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `JWT_SECRET`, `CORS_ORIGIN`, `NEXT_PUBLIC_API_URL`, `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL`, `AI_MODE` (`mock` | `live`), `NOTIFY_PROVIDER` (`mock` | `whatsapp`), `WHATSAPP_API_URL`, `WHATSAPP_API_TOKEN`, `DEMO_MODE` (`true` enables the /dbms live demos).
- The backend loads `../secrets/.env` (relative to `backend/`) with `dotenv`.
- The frontend loads `../secrets` with `loadEnvConfig` from `@next/env` in `next.config.ts`.
- **If you need a new key**, add it to this list, to `secrets/.env.example` (ask the user, since you can't edit secrets/), and to `secrets/README.md`, then ask the user to fill it in.

## 7. Design in one screen (full rules: `.claude/skills/opdesk-design/SKILL.md`)
- **Palette "Bone and Ink":** paper `--paper` warm bone, ink `--ink` green-black, one accent **clay** (terracotta), data colour **tide** (dusty blue), **moss** = success, **saffron** = warning, **oxblood** = danger. There is no purple, no indigo, no neon, and no gradient backgrounds.
- **Type:** Source Serif 4 for page titles and big numbers, IBM Plex Sans for UI, IBM Plex Mono for MRNs, token numbers, amounts and SQL. Use tabular numbers in tables.
- **Feel:** a well-printed hospital register crossed with a modern instrument panel. The UI is dense and calm, with 1px rules instead of heavy shadows and an 8px radius at most.
- **Motion:** used only to explain change (a queue item moving, a number updating, a chart drawing in). Use 160/240/400 ms durations with `cubic-bezier(0.2, 0, 0, 1)` easing. No bouncy springs, no parallax, no infinite decorative loops. Always honour `prefers-reduced-motion`.
- **Copy:** real clinic language ("Token 14 · Dr. Mehta · Room 2"). Banned: "Supercharge", "Seamless", "Unleash", "Elevate", "Revolutionize", emoji in UI, ✨, "AI-powered" badges.
- Every screen needs designed **loading, empty and error states**.

## 8. Folder map
```
CLAUDE.md  AGENTS.md  START-HERE.md  README.md  docker-compose.yml
.claude/     agents, commands, skills, hooks, settings.json
secrets/     .env (git-ignored), .env.example, README.md
plan/        PLAN, TASKS, PROGRESS, DECISIONS, LESSONS, AI-LOG
contracts/   API.md + examples/*.json   ← frontend/backend handshake
backend/     CLAUDE.md, app/ (Express TS source), db/ (migrations, queries, demos, seeds), tests/, data/ (ignored)
frontend/    CLAUDE.md, src/app (routes), src/components, src/features, src/lib, src/styles
docs/        ARCHITECTURE, DATA-MODEL, NORMALIZATION, DBMS-COVERAGE, THREAT-MODEL, SECURITY, RESULTS, REPORT, API-NOTES
prompts/     one ready prompt per task id (T0.1.md …)
scripts/     check.ps1, check.sh
```

## 9. Definition of done (for every task)
- Its acceptance criteria in `plan/TASKS.md` are met and were shown by running something.
- The check script passes.
- Contract, data model and DBMS-coverage docs are updated if the task touched them.
- UI tasks: the page was opened in the browser at 1440px and 390px wide, in light and dark mode, with loading, empty and error states.
- `/checkpoint` was run (it ticks TASKS, updates PROGRESS and AI-LOG, and commits).

## 10. Subagents (in `.claude/agents/`)
`db-architect` for schema, SQL, RLS, EXPLAIN · `design-critic` for UI checks against the design system (read-only) · `reviewer` for diff reviews (read-only) · `security-reviewer` (read-only) · `red-teamer` for attacking tenant isolation, the AI SQL path, auth and IDOR · `test-writer` · `docs-writer`.
