---
name: frontend-conventions
description: How OPDesk frontend code is written - Next.js App Router structure, data fetching through the typed API client, forms, state, components, accessibility, motion usage. Use before writing or changing anything in frontend/. Pair with opdesk-design for visuals.
---

# Frontend conventions (Next.js App Router + TypeScript + Tailwind v4)

## Layout (`frontend/src/`)
```
app/
  (marketing)/page.tsx            # landing  /
  (auth)/login, (auth)/signup     # auth pages
  app/layout.tsx                  # authenticated shell (sidebar + top bar), role-aware nav
  app/dashboard, app/queue, app/queue/board, app/appointments, app/patients/[id],
  app/consult/[appointmentId], app/lab, app/beds, app/billing/[invoiceId], app/ask,
  app/settings, app/audit
  portal/…                        # patient portal
  dbms/                           # "Under the hood" showcase
  dev/ui/page.tsx                 # component gallery (all states), dev only
components/ui/        # Button, Input, Select, Dialog, Sheet, Tabs, Table, Badge, Skeleton, EmptyState, Stat, Toast
components/charts/    # LineTrend, Bars, Heatmap, DayRibbon, WardMap — styled via tokens
components/motion/    # presets.ts, FadeIn, CountUp, Reorder helpers
components/layout/    # AppShell, Sidebar, TopBar, CommandPalette, ThemeToggle
features/<feature>/   # feature-specific components + hooks (queue, booking, consult, billing, analytics, ask)
lib/api/              # client.ts (fetch wrapper), types.ts (mirrors contracts/API.md), one file per resource
lib/format.ts         # money (en-IN, ₹), dates, phone masking
styles/tokens.css     # design tokens (ONLY place for raw colours)
```

## Rules
1. **The contract is the type source.** `lib/api/types.ts` mirrors `contracts/API.md` by hand, exactly. Never call a route that isn't in the contract.
2. **Data fetching:** use `@tanstack/react-query` in client components for app pages (caching, refetch, optimistic updates for the queue). Server components are fine for the static marketing pages. All requests go through `lib/api/client.ts` with `credentials: 'include'`; it throws a typed `ApiError` with `code`.
3. **Live queue:** `EventSource(`${API}/queue/stream`, { withCredentials: true })` → updates the react-query cache. Reconnect with backoff.
4. **Forms:** `react-hook-form` + `zod` (the same rules as the backend schema). Inline errors, disabled submit while pending, and server errors mapped to fields where possible (`slot_taken` → the slot picker).
5. **Every data view has 3 designed states:** loading (skeleton), empty (EmptyState), error (message + Retry).
6. **Components:** server-first, with `"use client"` only where needed. Name props clearly. No component over ~200 lines; split by feature.
7. **Styling:** Tailwind classes using tokens only (`bg-paper text-ink border-rule`). No inline `style={{ color: … }}` except `var(--chart-n)` in charts. Use `cn()` (clsx + tailwind-merge) for variants.
8. **Motion:** import presets from `components/motion/presets.ts`; wrap with `useReducedMotion`. No animation without a reason (see the design skill §5).
9. **Accessibility:** every input has a `<label>`, icon-only buttons have `aria-label`, dialogs trap focus (Radix does this), tables use `<th scope>`, and live regions announce "Token 15 called".
10. **Formatting:** always `lib/format.ts` (₹ with en-IN grouping, `27 Nov 2026`, `10:30 am`). Mask phone numbers in lists (`98•••••210`).
11. **Env:** only `NEXT_PUBLIC_API_URL`, loaded from `../secrets` in `next.config.ts` via `loadEnvConfig`.

## npm scripts
`dev` · `build` · `start` · `lint` · `typecheck` (`tsc --noEmit`)
