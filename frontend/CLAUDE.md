# frontend/: rules for Claude

Read the root `CLAUDE.md` first. Before any UI work, read **`.claude/skills/opdesk-design/SKILL.md`** (the visual rules) and `.claude/skills/frontend-conventions/SKILL.md` (the code rules).

## What lives here
- `src/app/`: routes (App Router): `(marketing)`, `(auth)`, `app/*` (staff), `portal/*` (patient), `dbms/`, `dev/ui/`
- `src/components/ui`: restyled primitives · `charts` · `motion` · `layout`
- `src/features/<feature>/`: feature components and hooks
- `src/lib/api/`: typed client mirroring `contracts/API.md`
- `src/styles/tokens.css`: **the only place with raw colour values**

## Hard rules
- Only call endpoints that exist in `contracts/API.md`. If you need a new one, stop and run `/contract`.
- Colours only via tokens (`bg-paper`, `text-ink`, `border-rule`, `bg-clay`, `var(--chart-1)`). The guard hook blocks hex/rgb, default Tailwind palette classes, gradients, banned marketing words and emoji in `src/`.
- Fonts: `font-display` (Source Serif 4) for titles and big numbers, `font-sans` (IBM Plex Sans) for UI, `font-mono` (IBM Plex Mono) for IDs, tokens, amounts and SQL.
- Motion only from `components/motion/presets.ts`, always reduced-motion aware.
- Every data view ships with loading, empty and error states.
- Money/dates through `lib/format.ts` (₹ en-IN, `27 Nov 2026`, `10:30 am`).
- The shadcn components you copy in must be **fully restyled**. No `zinc`/`slate`/`neutral` classes may remain.
- Before calling a UI task done: `/ui-check <route>` (1440 and 390 widths, light and dark, all states, keyboard), and fix what `design-critic` reports.

## Commands (from frontend/)
`npm run dev` · `npm run build` · `npm run lint` · `npm run typecheck`
