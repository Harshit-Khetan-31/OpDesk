---
name: verify-before-use
description: Anti-hallucination checklist. Use before using any file, function, DB column, API route, env variable, npm package, library API or CLI flag that you have not already seen in this session - and before claiming anything works.
---

# Verify before use

Most bugs in AI-written code come from a confident guess: a column that doesn't exist, a function from an older library version, or a route the backend never implemented. Check first. It takes seconds.

| You want to use… | Check it here first | How |
|---|---|---|
| A DB table/column/enum value | `backend/db/migrations/*.sql` | `Grep` for `create table <name>` / the column / `create type` |
| A view or function | migrations (`create view`, `create function`, `create procedure`) | Grep the name |
| An API route or response field | `contracts/API.md`, `contracts/examples/` | Grep the path |
| A backend function/module | `backend/app/**` | Grep `export function <name>` / `export const` |
| A frontend component/hook | `frontend/src/**` | Grep the export; don't create a duplicate |
| An env variable | CLAUDE.md section 6 | If it's not listed, it doesn't exist yet |
| An npm package | `backend/package.json` or `frontend/package.json` | If it's missing, ask before `npm install` |
| A library API (Next.js, Tailwind v4, Express 5, motion, Recharts, Anthropic SDK, pg) | the **installed** version | `node_modules/<pkg>/package.json` → version; read `node_modules/<pkg>/dist/*.d.ts` or its README; write verified facts to `docs/API-NOTES.md` |
| A CLI flag | `<tool> --help` | Run it |
| A design token/class | `frontend/src/styles/tokens.css` | Grep `--color-<name>` |

## Known traps in this stack (check before relying on memory)
- **Next.js App Router:** `params`/`searchParams`/`cookies()`/`headers()` may be async (Promises) in recent versions. Check the installed version's types.
- **Tailwind v4:** configuration lives in CSS (`@theme`, `@custom-variant`, `@import "tailwindcss"`), not `tailwind.config.js`. There's no `@tailwind base;` directive anymore.
- **Express 5:** async errors propagate to the error handler automatically; path syntax changed (`/*splat` instead of `*`); `req.query` is a getter.
- **motion:** the package is `motion`, imported from `motion/react` (formerly framer-motion).
- **pg:** `pool.query` uses `$1` placeholders; `numeric` comes back as a **string** (good, keep it); `bigint` comes back as a string too.
- **Anthropic SDK:** the model name comes from `ANTHROPIC_MODEL`; never hard-code one. Read the installed SDK types for the `messages.create` shape.

## Before saying "done" or "works"
- Run it: the test, the query (`psql` or a script), the endpoint (`curl`/supertest), the page.
- Quote the real output (pass counts, row counts, status codes). Never write "should work".
- If you couldn't run it, say exactly that and why.
