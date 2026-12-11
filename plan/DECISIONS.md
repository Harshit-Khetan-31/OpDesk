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

## D-008 Deadline: present on 13 Dec 2026, 11-day schedule (2026-12-02)
**Decision:** Compress the remaining plan into 11 days (PLAN.md "Deadline schedule"). Order: database first (Days 1–3), then the API with tests (4–6), then the UI for the core OPD flow, dashboard, /dbms page and Ask OPDesk (7–10), then report, polish and rehearsal (11). Cut until after the presentation: beds UI, settings screens, patient portal, drill-downs, reminders, full red-team, full security review, cloud deploy, the 3D landing prototype.
**Why:** The user's submission is on 13 Dec. The DBMS grade rests on Phase 1 and on showing it working, so those are never cut; the cut items either duplicate a DBMS concept already shown or are product polish.
**Alternatives considered:** keep everything and work faster (would leave half-finished features, against "no fake completeness"); cut the frontend to a minimum (the presentation needs a working product, not only SQL).
**Effect:** D-006 (4-week timeline) and the D-007 3D prototype are superseded for now. The demo runs locally; deploy is a stretch goal.

## D-009 Patient name search through a SECURITY DEFINER function (2026-12-03)
**Decision:** `GET /patients?q=` (T2.4) will search names by calling `search_patients_by_name(term, limit)` (007), a `security definer` function owned by `opdesk_owner` that filters `clinic_id = app_clinic_id()` itself, rather than a plain `select … where full_name ilike $1` run under RLS.
**Why:** Measured in T1.11: under the tenant policy, Postgres must evaluate the policy before any non-`LEAKPROOF` operator, and ILIKE / `%` are not leakproof, so the trigram index is never used for `opdesk_app` (Seq Scan, 268 buffers). Inside the function the owner's SELECT policies resolve to `true`, the index is used, and a search reads 62 buffers (~1.4 ms on a pooled connection).
**Alternatives considered:** keep the plain query (works, but the trigram index would be dead weight and the scan grows with every clinic added); mark `texticlike` LEAKPROOF (needs superuser and is unsafe: it can raise errors that reveal data); add `or full_name % term` for typo tolerance (14 ms instead of 0.65 ms on the seed, dropped).
**Risk and guard:** a definer function skips RLS, so its own clinic filter is the only guard. `tests/db/indexes.test.ts` checks: no context → no rows, two clinics with the same surname never mix, wildcards are literal, only `opdesk_app` may execute it. `search_path` is pinned.

## D-010 (2026-12-07): Keep Anthropic and mock mode for the 13 Dec review; add Gemini as a free provider afterwards
- **Decision:** for the college review, Ask OPDesk runs in mock mode (no key, no cost, no network). After the review, a provider switch (`AI_PROVIDER=anthropic|gemini`, `GEMINI_API_KEY`) is added so a free Gemini key can power live mode.
- **Why:** the user wants no running cost. The SQL guard, the `opdesk_ai` role and the logging do not depend on the provider, so only the call that returns a SQL string changes.
- **How to apply:** when this is picked up, verify the current Gemini API docs first (verify-before-use), add the two env keys to CLAUDE.md section 6, `secrets/.env.example` and `secrets/README.md`, and keep the guard in front of every provider. Free-tier limits must be checked by the user.

## D-011 (2026-12-11): The TV queue board has its own type scale
**Context:** design skill §2 allows one display size per screen, but the waiting-room board (§9, "huge serif Now serving tickets") is read from several metres away on a 1920x1080 TV. The design-critic review of T4.3 found a 56 px token unreadable at that distance.
**Decision:** a board-only token `--text-display-xl` (`clamp(5rem, 9vw, 10rem)`) used only by `Ticket size="xl"` on `/app/queue/board`. The board shows three display steps: the Now serving ticket (display-xl), the clock (display-m) and the next tokens (display-m); its smallest text is `text-lead`. Every other screen keeps the one-display-size rule.
**Consequence:** the exception is limited to one route; the receptionist's lanes keep the normal ticket.

## D-012 (2026-12-11): The OPDesk mark is the token ticket
**Context:** the old mark (a circle with a ruled page) was generic and the favicon was still the Next.js default. Before the review the user picked one of three drawn options (token ticket, register and cross, plus on a desk).
**Decision:** the mark is the OPD token slip: a ticket outline with notched sides in ink and a clay plus inside, on a 32 × 32 grid (`TICKET_OUTLINE` / `TICKET_PLUS` in `frontend/src/components/brand/Seal.tsx`). It is used by `LogoMark`/`Wordmark` (sidebar, landing, login, DBMS page), the centre of the login seal (was "Rx"), the TV board header, the PDF invoice header (same paths drawn by pdfkit) and `app/icon.svg` (the favicon, with heavier strokes for 16 px).
**Exception:** `app/icon.svg` holds the ink and clay hex values copied from `tokens.css`, because a favicon cannot read CSS variables; it switches to the Night shift values with `prefers-color-scheme`. The guard does not scan `.svg` files.
**Why:** every patient holds a token slip, and the app already uses the perforated ticket on the queue board and login page, so the mark explains the product in one sentence.
