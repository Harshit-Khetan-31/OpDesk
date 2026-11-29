# Decisions

Format: `## D-NNN Title (date)`, then **Decision**, **Why**, **Alternatives considered**. Add one when you change the stack, the schema approach or the scope.

## D-001 Topic: Hospital/clinic management → "OPDesk" (2026-11-28)
**Decision:** Build a multi-tenant clinic OPD platform from topic #1 (Hospital Patient & Appointment Analytics).
**Why:** It is the richest remaining topic for the DBMS rubric (≈28 tables, every relationship type, real need for triggers/transactions/concurrency); it has strong resume value (healthtech + SaaS + AI); and there's a real market of small clinics.
**Alternatives:** E-commerce (overdone), Movie tickets (good concurrency, smaller schema), Gym (easy to sell, weak for DBMS marks).

## D-002 PostgreSQL with raw SQL, no ORM (2026-11-28)
**Why:** The examiner must see the SQL. Postgres gives exclusion constraints, RLS, materialized views, LISTEN/NOTIFY, window functions, and generated columns, each one a demonstrable DBMS concept.
**Alternatives:** MySQL (no exclusion constraints, weaker RLS), Prisma/Drizzle (hides SQL).

## D-003 Multi-tenancy via Row-Level Security (2026-11-28)
**Why:** Isolation enforced by the database, not by remembering `where clinic_id = …` in every query. Also an advanced DBMS concept.
**Alternatives:** schema-per-tenant (heavy migrations), app-only filtering (easy to leak).

## D-004 Node + Express 5 + TypeScript backend, Next.js frontend (2026-11-28)
**Why:** One language across both halves, and the strongest Claude Code support. (Assumed; the user didn't choose. Switch to FastAPI only before T0.3.)

## D-005 Design system "Bone and Ink" (2026-11-28)
**Why:** A distinctive, non-template look based on the clinic register: warm paper, ink, a terracotta accent, serif numerals. The default Tailwind palette is removed and a guard hook blocks raw colours, so the look can't drift.

## D-006 Timeline assumption: 4 weeks, solo, Windows (2026-11-28)
The user didn't specify. Change PLAN.md if wrong.

## D-007 Design direction v2: immersive public pages, minimal working app (2026-11-29)
**Decision:** Keep the Bone and Ink colours and fonts. Make the public/showcase pages (landing, auth, /dbms, TV board) bold and interactive with a 3D centrepiece and scroll-driven motion, in the spirit of the user's reference (whackiest-2026.vercel.app) and Squarespace; keep the working app minimal, fast and interactive without heavy 3D. Research, rules and an approved prototype come first, in T3.0 at the start of Phase 3. Details: PLAN.md "Design direction v2".
**Why:** The user wants an attractive, interactive and easy site. 3D impresses on pages people look at; it slows down pages people work in all day.
**Alternatives considered:** 3D everywhere (slow on clinic PCs, distracting); keep the original calm-only direction (the user found it too plain); a new palette (the user likes the current one).
**Effect on existing rules:** The design skill's motion rules (no parallax, no decorative loops) will be relaxed **for the public zone only** in T3.0, with a performance budget and a reduced-motion fallback.
