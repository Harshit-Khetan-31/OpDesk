# Third-party API notes (verified facts only)

> Claude: write here **only** what you verified from installed packages (types, README) or official docs, with the version and date. Never write from memory.

| Package / service | Installed version | Verified fact | Source | Date |
|---|---|---|---|---|
| express | 5.3.0 | Async route handlers: rejected promises reach the error handler. `@types/express` 5.0.6 | node_modules/express/package.json | 2026-11-29 |
| pg | 8.23.1 | `new pg.Pool({ connectionString, application_name, … })`; ESM default import `import pg from 'pg'` | installed types | 2026-11-29 |
| zod | 4.6.7 | `import { z } from 'zod'` is v4 (`"."` → src/index.ts); `safeParse(...).error.issues` | node_modules/zod/package.json | 2026-11-29 |
| dotenv | 18.0.10 | Types in `dist/index.d.ts`; `config({ path, quiet, override })`; `path` accepts string/string[]/URL; default does not override existing vars | dist/index.d.ts | 2026-11-29 |
| pino / pino-http | 10.4.0 / 11.0.0 | `import { pino } from 'pino'`; pino-http exports default and named `pinoHttp`; options `genReqId`, `customProps`, `serializers` | index.d.ts | 2026-11-29 |
| helmet, cors, cookie-parser, express-rate-limit | 8.3.0, 2.8.6, 1.4.7, 8.7.5 | installed; rate-limit used from T2.2 | package.json | 2026-11-29 |
| bcryptjs | 3.0.3 | Ships its own types (`umd/index.d.ts`); `@types/bcryptjs` not needed (removed) | package.json `types` | 2026-11-29 |
| jsonwebtoken | 9.0.3 | installed; used from T2.2 | package.json | 2026-11-29 |
| typescript | 6.0.3 | `types: ["node"]` set explicitly in tsconfig; `module`/`moduleResolution` NodeNext → relative imports need `.js` | tsc runs clean | 2026-11-29 |
| tsx | 4.23.15 | `tsx watch app/server.ts` works; npm 11 skipped esbuild 0.28.2's postinstall (allow-scripts warning) but the platform binary works | `npx tsx --version`, dev server ran | 2026-11-29 |
| vitest / supertest | 5.1.2 / 7.3.2 | vitest sets `NODE_ENV=test`, so env.ts points the app pool at the `DATABASE_URL_TEST` database, logged in as opdesk_app (T2.1); supertest/Node refuse header values containing `
` ("Invalid character in header content"); `defineConfig` from `vitest/config`; `fileParallelism: false` | test run | 2026-11-29 |
| eslint / typescript-eslint | 10.16.0 / 8.74.0 | Flat config: `defineConfig` from `eslint/config`, `tseslint.configs.recommended`, `@eslint/js` 10.0.1 | `npm run lint` | 2026-11-29 |
| @faker-js/faker | 10.6.0 | installed for seeds (T1.10) | package.json | 2026-11-29 |
| next | 16.4.6 | create-next-app enables `cacheComponents` + `partialPrefetching` and compiles CSS with the `@tailwindcss/turbopack` loader (no postcss.config). `LayoutProps<"/">` / `PageProps` are generated global types: run `next typegen` before `tsc` on a clean checkout (our `typecheck` script does). Bundled docs live in `node_modules/next/dist/docs/` and frontend/AGENTS.md (rewritten by `next dev`) says to read them | generated files, `next --help` | 2026-11-29 |
| react / react-dom | 19.3.0 | installed by create-next-app | package.json | 2026-11-29 |
| tailwindcss / @tailwindcss/turbopack | 4.3.3 | `@import "tailwindcss"`, `@custom-variant dark (&:where(.dark, .dark *))`, `@theme inline { --color-*: initial; … }` all work: compiling globals.css gives no CSS for `bg-blue-500`/`text-indigo-600`/`bg-zinc-100` and `.bg-clay { background-color: var(--clay) }`. Arbitrary var shorthand `duration-(--duration-fast)` | @tailwindcss/node `compile()` probe | 2026-11-29 |
| next/font/google | (next 16.4.6) | `Source_Serif_4` (weight optional, variable), `IBM_Plex_Sans` (weight optional, 100–700), `IBM_Plex_Mono` (**weight required**, 100–700); option `variable: "--font-…"` | font/google/index.d.ts | 2026-11-29 |
| @next/env | 16.4.6 | `loadEnvConfig(dir, dev?, log?, forceReload?, onReload?)` → `{ combinedEnv, parsedEnv, loadedEnvFiles }`; we call it with `../secrets` in next.config.ts | dist/index.d.ts | 2026-11-29 |
| eslint (frontend) / eslint-config-next | 9.39.5 / 16.4.6 | Flat config with `eslint-config-next/core-web-vitals` + `/typescript`; `next lint` is gone, script is `eslint .` | eslint.config.mjs | 2026-11-29 |
| typescript (frontend) | 5.9.3 | Frontend stays on create-next-app's TS 5.9 (backend uses 6.0.3) | package.json | 2026-11-29 |
| motion, @phosphor-icons/react, @tanstack/react-query, react-hook-form, zod, @hookform/resolvers | 14.14.0, 2.1.10, 5.108.4, 7.92.0, 4.6.7, 7.0.9 | installed; APIs to verify when first used (T3.x) | package.json | 2026-11-29 |
| clsx, tailwind-merge, sonner, cmdk, date-fns, recharts | 2.1.1, 3.7.1, 2.0.8, 1.1.1, 4.4.0, 3.11.2 | installed; APIs to verify when first used | package.json | 2026-11-29 |
| express | 5.3.0 | `req.query` is a getter defined with `Object.defineProperty(req, 'query', { get })` (lib/request.js), so it cannot be replaced; `validate()` stores parsed values in `req.valid`. body-parser errors carry `type: 'entity.parse.failed'` (400) and `'entity.too.large'` (413, 100 kB limit), both checked in tests | node_modules/express/lib/request.js, tests/api/middleware.test.ts | 2026-12-04 |
| pg | 8.23.1 | `DatabaseError` (from pg-protocol) has `code` (SQLSTATE), `constraint`, `detail`, `table`, `column`. Verified live: RLS WITH CHECK failure is 42501 "new row violates row-level security policy…"; missing grant is 42501 "permission denied for table…"; `raise exception 'not_found: …'` arrives as code P0001 with the text as `message` | node_modules/pg-protocol/dist/messages.d.ts, tests/db/tx.test.ts | 2026-12-04 |
| Headless Chrome (screenshots) | system Chrome | `--window-size` cannot go below 500px wide (`innerWidth` stays 500); for a 390px check, load the page in a 390px iframe | `--dump-dom` probe | 2026-11-29 |

## To verify when reached
- Next.js: async `params`/`cookies()` in the installed version; `next/font/google` names `Source_Serif_4`, `IBM_Plex_Sans`, `IBM_Plex_Mono`.
- Tailwind v4: `@theme`, `@theme inline`, `--color-*: initial`, `@custom-variant dark`.
- Express 5: path syntax (async error handling verified T2.1).
- `motion`: import path `motion/react`, `useReducedMotion`, `LayoutGroup`, `layoutId`.
- `@anthropic-ai/sdk`: `messages.create` params and response shape; model name from `ANTHROPIC_MODEL`.
- SQL parser for the AI guard: `pgsql-ast-parser` vs `libpg-query` (does it install on Windows without build tools?).
- WhatsApp provider (later): Meta Cloud API or an Indian BSP (Gupshup/Interakt): template message rules, opt-in requirements.
