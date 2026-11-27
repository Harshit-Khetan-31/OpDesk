# Third-party API notes (verified facts only)

> Claude: write here **only** what you verified from installed packages (types, README) or official docs, with the version and date. Never write from memory.

| Package / service | Installed version | Verified fact | Source | Date |
|---|---|---|---|---|
| _(filled from T0.3 / T0.4 onward)_ | | | | |

## To verify when reached
- Next.js: async `params`/`cookies()` in the installed version; `next/font/google` names `Source_Serif_4`, `IBM_Plex_Sans`, `IBM_Plex_Mono`.
- Tailwind v4: `@theme`, `@theme inline`, `--color-*: initial`, `@custom-variant dark`.
- Express 5: path syntax, async error handling.
- `motion`: import path `motion/react`, `useReducedMotion`, `LayoutGroup`, `layoutId`.
- `@anthropic-ai/sdk`: `messages.create` params and response shape; model name from `ANTHROPIC_MODEL`.
- SQL parser for the AI guard: `pgsql-ast-parser` vs `libpg-query` (does it install on Windows without build tools?).
- WhatsApp provider (later): Meta Cloud API or an Indian BSP (Gupshup/Interakt): template message rules, opt-in requirements.
