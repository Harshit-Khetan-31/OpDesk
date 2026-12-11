---
name: opdesk-design
description: The OPDesk visual design system - Bone and Ink palette, typography, spacing, motion, components, charts, copy voice and the anti-slop rules. Use before creating or changing ANY frontend page, component, chart, animation, landing page or UI copy, and when reviewing UI.
---

# OPDesk design system: "Bone and Ink"

**The idea:** OPDesk replaces the paper OPD register that every Indian clinic keeps. The UI should feel like **a well-printed register crossed with a precise instrument panel**: warm paper, deep ink, hairline rules, serif numerals, and one confident terracotta accent. It should look like a designer made deliberate choices, not like a template.

Tokens live in `frontend/src/styles/tokens.css`. That file is the **only** place raw colour values may appear (`guard.mjs` enforces this).

## 1. Colour
| Token (Tailwind class) | Light | Dark | Use for |
|---|---|---|---|
| `paper` | #F3EEE4 | #141917 | page background |
| `raised` | #FBF8F2 | #1C2320 | cards, table body, inputs, dialogs |
| `sunk` | #E9E2D4 | #0F1311 | sidebar, table header, wells, code blocks |
| `rule` / `rule-strong` | #D8CFBE / #BFB39D | #2E3833 / #44504A | 1px borders, ledger lines, dividers |
| `ink` | #1D2622 | #ECE5D6 | primary text |
| `ink-2` | #4A554F | #B5B9AE | secondary text, labels |
| `ink-3` | #6B746E | #8A918A | hints, timestamps (**only on paper/raised**, never on sunk) |
| `clay` (+`clay-deep`, `clay-wash`) | #B04E26 | #DB7B50 | **the one accent**: primary button, active nav bar, focus ring, the "current token" |
| `tide` (+deep, wash) | #3D6072 | #86AABB | data series 1, links, info badges |
| `moss` (+wash) | #4C6838 | #98B37C | success: completed, paid, available bed |
| `saffron` / `saffron-text` (+wash) | #A6720C / #8A5E08 | #E2AB3C | warning: waiting long, partially paid |
| `oxblood` (+wash) | #9B2F2F | #DA6F62 | danger: no-show, overdue, delete |

**Approved text/background pairs** (checked against WCAG AA 4.5:1 in light mode): ink, ink-2, clay-deep, tide, moss, oxblood or saffron-text on paper/raised/sunk; ink-3 on paper/raised only; on-clay on clay (5.0:1); clay-deep on clay-wash; tide on tide-wash; moss on moss-wash; saffron-text on saffron-wash; oxblood on oxblood-wash.

**Colour rules**
- Clay is rare. Use it for at most **one primary action per view**, plus the active state. Everything else is ink on paper.
- Status is shown with a **wash background + coloured text + a word**, never colour alone.
- No gradients, glows, neon, glassmorphism or coloured shadows. No purple, no indigo, no default Tailwind palette (it is removed in `@theme`).
- Dark mode ("Night shift") uses the same token names. Never write `dark:` colour overrides by hand except `dark:` on images/illustrations.

## 2. Typography
- **Source Serif 4** (`font-display`): page titles, KPI numbers, token numbers, landing headlines. Weights 500/600. Use optical sizing if available.
- **IBM Plex Sans** (`font-sans`): all UI text. Weights 400/500/600 only.
- **IBM Plex Mono** (`font-mono`): MRN (`OPD-000214`), token numbers inside tables, invoice numbers, amounts in tables, SQL, timestamps in the audit log.
- Scale (classes): `text-caption` 12 · `text-table` 13 · `text-body` 14 (default) · `text-lead` 16 · `text-title` 20 · `text-display-s` 28 · `text-display-m` 40 · `text-display-l` 56.
- Use at most **3 sans sizes + 1 display size** per screen. Use sentence case everywhere; no ALL CAPS, except `text-caption` labels with `tracking-wide` for table headers.
- Numbers: `tabular-nums` in tables and KPIs. Money: `Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' })` → ₹1,25,000.00 (Indian grouping). Dates: `27 Nov 2026`; times: `10:30 am`.

## 3. Space, shape, depth
- 4px grid (Tailwind default spacing). Page padding: 24px desktop, 16px mobile. Section gap: 32px. Table row height: 40px; compact mode: 32px.
- Radius: `rounded-sm` (4px) for inputs/buttons/badges, `rounded-lg` (8px) for cards/dialogs. Nothing rounder. Pills are only for status badges.
- Depth comes from **rules, not shadows**. Use `shadow-hair` (a 1px ring) for cards and `shadow-lift` only for floating layers (menus, dialogs, command palette).
- Layout: app shell = 240px sidebar (`bg-sunk`, collapsible to 64px) + 56px top bar + content max-width 1440px. Dense data pages use the full width; forms are max 640px.

## 4. Signature elements (make OPDesk recognisable)
1. **The token ticket:** the current token number is set in `font-display text-display-l`, inside a raised ticket whose left and right edges are perforated (CSS `mask` with radial-gradient dots, defined once as a `.ticket-perforated` utility in `tokens.css`, the only file where the guard allows gradients) and labelled "Token" in `text-caption`. It is used on the queue board, the receptionist's queue and the patient portal.
2. **The register margin:** record pages (patient profile, consultation, invoice) have a 1px **clay vertical margin line** 48px from the left edge, like a ruled register, with dates hanging in the margin.
3. **Ledger tables:** horizontal hairlines only (no vertical lines, no zebra stripes), a header on `bg-sunk` with caption-style labels, right-aligned numbers, and the row hover is `bg-sunk/60`.
4. **The day ribbon:** a thin horizontal 8 am–9 pm strip above the queue and the appointments page showing slot density (`--seq-*` colours) with a clay "now" needle.
5. **The mark (D-012):** the token ticket (ink outline with notched sides, clay plus) from `LogoMark` in `components/brand/Seal.tsx`. Always use the component; never redraw it, never drop the plus, never recolour it beyond ink + clay.
6. **Paper grain (optional, off by default):** an SVG `feTurbulence` noise overlay at `--grain-opacity`. Turn it on only on the landing page and the login page.

## 5. Motion (the `motion` library, `motion/react`)
- Durations: **160ms** (hover, press, toggles), **240ms** (panels, dialogs, list reorder), **400ms** (page enter, chart draw, count-up). Easing: `var(--ease-out)` = `cubic-bezier(0.2, 0, 0, 1)`. No bouncy springs; if you use a spring, it must be critically damped (`bounce: 0`).
- Allowed animations, each explaining a change:
  - Queue: a new patient slides in from the top (`layout` + `y: -8 → 0`, opacity); the called token moves to "Now serving" with a shared `layoutId`.
  - KPI numbers count up once on first view (400ms) and on data change.
  - Line/area charts draw in left→right once (400ms); bars grow from the baseline with a 20ms stagger, capped at 300ms total.
  - Page enter: fade + 4px rise (240ms). Dialogs: fade + scale 0.98→1 (160ms).
  - Status change: the badge colour crossfades (160ms).
- Banned: infinite loops (except a 1px "live" dot pulse on the queue board), parallax, scroll-jacking, typewriter text, confetti, shaking, and animating layout on every hover.
- Always use `useReducedMotion()`. With reduced motion, show the final state instantly.
- Shared presets live in `frontend/src/components/motion/presets.ts`. Import them; don't redefine durations inline.

## 6. Components (built on Radix via shadcn source copies, then **restyled**)
- **Button:** `primary` (bg-clay, text-on-clay; one per view), `secondary` (bg-raised, shadow-hair, text-ink), `ghost` (text-ink-2, hover bg-sunk), `danger` (text-oxblood, hover bg-oxblood-wash). Height 36px (32px compact). There is no "gradient" or "outline-glow" variant.
- **Input/Select:** bg-raised, 1px rule border, `rounded-sm`, 36px tall, the label above in `text-ink-2 text-caption font-medium`, the error below in oxblood with an icon.
- **Badge (status):** `rounded-full px-2 h-5 text-caption` with wash bg + strong text + the status word. Map: booked=tide, checked_in=saffron, in_consultation=clay, completed=moss, cancelled=ink-3 on sunk, no_show=oxblood.
- **Card:** bg-raised, shadow-hair, rounded-lg, padding 20px, title in `text-title`. Don't nest cards inside cards.
- **Table:** the ledger style above; sticky header; row actions appear on hover/focus at the right; empty state inside the table body.
- **Empty state:** a small line illustration (a hand-drawn-style SVG in ink-3 strokes, no colour fills), one sentence, and one action. Example: "No patients waiting. New check-ins will appear here."
- **Skeletons:** shaped like the real content, `bg-sunk` with a slow 1.2s shimmer (the one allowed loop, and it stops with reduced motion).
- **Toasts (sonner):** bg-ink, text-paper, bottom-right, 4s.
- **Command palette (cmdk, Ctrl/Cmd+K):** search patients by name/MRN/phone, jump to pages, "Book appointment for…".
- **Icons:** Phosphor, weight `regular`, 18–20px, `currentColor`. Don't put icons in every button; use them only where they help scanning (nav, status, actions).

## 7. Charts (Recharts styled by tokens, or hand-made SVG)
- Colours in order: `var(--chart-1)` … `var(--chart-6)`; heatmaps use `var(--seq-1..5)`.
- Gridlines: horizontal only, `var(--chart-grid)`, 1px, dashed `2 4`. No vertical gridlines, no chart borders, no 3D, no pie charts with more than 4 slices (prefer bars).
- Label lines directly at their end instead of using a legend when there are 3 series or fewer. Axis text is `text-caption text-ink-3`, numbers formatted en-IN, ₹ in compact form (₹1.2L, ₹3.4Cr) via a helper.
- Tooltips: bg-ink, text-paper, `rounded-sm`, mono numbers.
- Signature charts: the **weekday × hour no-show heatmap**, the **day ribbon**, a **revenue line with the previous period as a dashed ink-3 line**, and a **bed occupancy "ward map"** (grid of bed tiles).

## 8. Copy voice
- Plain, specific, clinic-real: "Token 14 · Dr. Kavya Mehta · Room 2", "3 waiting · avg wait 18 min", "₹42,300 collected today".
- Buttons are verbs: "Book appointment", "Check in", "Call next", "Mark no-show", "Record payment".
- Error messages say what happened and what to do: "That slot was just taken. Pick another time."
- **Banned in UI copy:** supercharge, seamless, unleash, elevate, revolutionize, game-changing, cutting-edge, next-gen, effortless, AI-powered, empower, "harness the power", emoji, ✨, "🚀", exclamation marks in system messages. <!-- guard:allow -->
- The AI feature is called **"Ask OPDesk"**, with no sparkle icon. Its icon is a Phosphor `ChatTeardropText` or `MagnifyingGlass`.

## 9. Page art direction (short)
- **Landing (`/`):** left-aligned editorial layout. Serif headline ("The OPD register, rebuilt for the clinic you run."), a short paragraph, two buttons (primary "Start your clinic", secondary "See a live demo"), and a real product screenshot in a thin rule frame. Below that, a "From register to database" section: an illustrated paper register page that resolves into normalized tables (the DBMS story). Then three real workflows (Reception, Doctor, Owner) told with screenshots, not icon cards. Finally a pricing table (plain) and a footer. Paper grain on.
- **Queue (`/app/queue`) and TV board (`/app/queue/board`):** the board is full-screen, Night shift theme by default, huge serif "Now serving" token tickets per doctor, the next 5 tokens listed below, and a clock. There's no chrome.
- **Owner dashboard:** a KPI row (4 serif numbers with small deltas), a revenue line, doctor load bars, the no-show heatmap, bed occupancy and outstanding dues. A filter bar is sticky at the top.
- **Consultation:** a register-style page with the patient summary in the margin, vitals as compact mono inputs, ICD search, a prescription table builder (dose pattern chips "1-0-1"), and a sticky footer "Complete consultation".
- **/dbms "Under the hood":** feels like a lab notebook. Mono SQL blocks on `bg-sunk`, the ER diagram, and live demo buttons with results shown as ledger tables.

## 10. Before you say a UI task is done
Run `/ui-check <route>`, which covers 1440 and 390 widths, light and dark mode, loading/empty/error states and keyboard paths. Fix what `design-critic` reports.
