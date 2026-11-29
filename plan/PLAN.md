# OPDesk build plan

## Goal
In about **4 weeks** (assumed; adjust in DECISIONS.md if the deadline differs), ship a working, deployed, multi-clinic OPD management platform that:
1. scores full marks on the DBMS rubric (ER, normalization, joins/subqueries, aggregation/views, other concepts), with every concept **visible and demonstrable**;
2. looks and feels like a real product (Bone and Ink design system, no template look): immersive public pages and a minimal, interactive working app (see "Design direction v2" below);
3. is honest enough to show to a real clinic (security, audit, backups documented).

## The product in one paragraph
A clinic signs up and gets its own isolated workspace. The receptionist registers patients and books appointments into doctors' schedules; the database makes double-booking impossible. On the day, patients are checked in, receive a token number, and appear on a live queue board in the waiting room. The doctor opens the consultation screen, records vitals, diagnoses (ICD-10), a prescription and lab orders. Completing the consultation creates an invoice automatically; payments update its status. Small nursing homes can admit patients to beds and discharge them with automatic bed-day billing. The owner sees analytics (revenue, no-shows, peak hours, doctor load, occupancy) and can ask questions in plain English. Patients can book online and see their prescriptions and bills.

## Users
Owner/admin · Receptionist · Doctor · Patient (portal)

## Architecture (see docs/ARCHITECTURE.md)
Next.js (Vercel) → REST + SSE → Express 5 TypeScript API (Render) → PostgreSQL 17 (Neon), with RLS per clinic. The AI module uses the Claude API and a read-only DB role.

## Phases and timeline (solo)
| Week | Days | Phase | Outcome |
|---|---|---|---|
| 1 | 1 | 0 Setup | tools verified, DB roles, backend and frontend skeletons running |
| 1 | 2–6 | 1 Database | ER, normalization, 7 migrations, triggers, functions, views, seed data, indexes with EXPLAIN evidence |
| 2 | 7–12 | 2 Backend | every contract route implemented and tested |
| 2–3 | 11–13 | 3 Design system | design direction v2 research + approved prototype (T3.0), components, motion, charts, app shell, auth pages |
| 3 | 13–19 | 4 Core flows | patients, booking, queue + TV board, consultation, billing, beds, settings, (portal ⭐) |
| 3–4 | 19–21 | 5 Analytics | owner dashboard with drill-downs |
| 4 | 21–22 | 6 DBMS showcase | /dbms page with live demos |
| 4 | 23–25 | 7 AI and reminders | Ask OPDesk, reminders (mock) ⭐, red-team |
| 4 | 25–28 | 8 Ship | landing, polish, security, deploy, report, README |

**Milestones to show your faculty early:** end of week 1 = ER + normalization + migrations + seed (most of the DBMS marks); end of week 2 = working API with tests; end of week 3 = full clinic flow in the browser.

## Design direction v2 (agreed 2026-11-29, see D-007)
The user wants the finished site to be **attractive, interactive and easy to use**, and **minimal** at the same time. References: https://whackiest-2026.vercel.app/ (warm cream background, blueprint grid, very bold display type, a 3D centrepiece, a scrolling ticker, flip-counter digits, buttons with hard offset shadows), Squarespace templates (clean layouts, generous space, smooth scroll reveals), and award-winning 3D/interactive sites (to be researched in T3.0).

**Kept:** the Bone and Ink colours (warm paper, green-black ink, terracotta clay accent) and the three fonts. The reference uses almost the same warm palette, so the change is in boldness and interaction, not colour.

**Two zones:**
| Zone | Pages | Feel |
|---|---|---|
| Public / showcase | landing `/`, login and signup, `/dbms` "Under the hood", the TV queue board | Bold and immersive: a 3D centrepiece (e.g. a floating token ticket and clinic queue scene), scroll-driven reveals, very large display type, live flip counters, a ticker strip, a faint blueprint/register grid. Must still load fast and fall back to a still image with reduced motion or a weak GPU. |
| Working app | queue, booking, consultation, billing, beds, dashboard, settings | Minimal, fast and calm, but interactive: queue items slide and re-order live, Ctrl+K command palette, smooth panel transitions, count-up numbers, instant feedback on every action. **No heavy 3D**: receptionists use it all day on ordinary PCs. |

**How it enters the build:** task **T3.0** (start of Phase 3) does the research and moodboard, records the rules in `.claude/skills/opdesk-design/SKILL.md`, lists any new packages (such as `three` / `@react-three/fiber`) for approval, and builds a clickable prototype of the landing hero for the user to approve. Every later UI task (T3.1 onward, especially T3.3 auth pages, T4.3 TV board, T6.1 /dbms and T8.1 landing) follows that updated skill.

**The current `/` swatch page is temporary**: it only proves the tokens and fonts work. T8.1 replaces it with the real landing page.

## Cut list if behind (in this order)
1. Patient portal (T4.8) ⭐
2. Real WhatsApp provider; keep the mock (T7.3) ⭐
3. Drill-downs (T5.2)
4. Landing page richness (keep a simple hero + screenshots)
Never cut: Phase 1, the booking/queue/consult/billing flow, the dashboard, or the /dbms demos.

## Out of scope (for now; list in the report's "Future work")
Real payment gateway, insurance claims, ABDM/ABHA integration, pharmacy inventory, multi-branch clinics under one tenant, native mobile apps, e-prescription signatures.

## Selling later (notes, not tasks)
- Target: single-doctor and small multi-doctor clinics, dental clinics, diagnostic centres in tier-2 cities.
- Before charging real clinics: DPDP Act 2023 compliance review, a hosted region in India, backups and restore drills, a privacy policy and terms, consent for WhatsApp messages, and a pentest.
- Pricing idea: free trial → per-doctor monthly plan.
