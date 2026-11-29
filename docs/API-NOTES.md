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
| vitest / supertest | 5.1.2 / 7.3.2 | vitest sets `NODE_ENV=test`, so env.ts picks `DATABASE_URL_TEST`; `defineConfig` from `vitest/config`; `fileParallelism: false` | test run | 2026-11-29 |
| eslint / typescript-eslint | 10.16.0 / 8.74.0 | Flat config: `defineConfig` from `eslint/config`, `tseslint.configs.recommended`, `@eslint/js` 10.0.1 | `npm run lint` | 2026-11-29 |
| @faker-js/faker | 10.6.0 | installed for seeds (T1.10) | package.json | 2026-11-29 |

## To verify when reached
- Next.js: async `params`/`cookies()` in the installed version; `next/font/google` names `Source_Serif_4`, `IBM_Plex_Sans`, `IBM_Plex_Mono`.
- Tailwind v4: `@theme`, `@theme inline`, `--color-*: initial`, `@custom-variant dark`.
- Express 5: path syntax, async error handling.
- `motion`: import path `motion/react`, `useReducedMotion`, `LayoutGroup`, `layoutId`.
- `@anthropic-ai/sdk`: `messages.create` params and response shape; model name from `ANTHROPIC_MODEL`.
- SQL parser for the AI guard: `pgsql-ast-parser` vs `libpg-query` (does it install on Windows without build tools?).
- WhatsApp provider (later): Meta Cloud API or an Indian BSP (Gupshup/Interakt): template message rules, opt-in requirements.
