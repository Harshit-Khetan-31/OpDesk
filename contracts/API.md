# OPDesk API contract (v1)

> **The frontend/backend handshake.** Change this file first, then the backend, then the frontend (`/contract`).
> Status markers: `planned` → `implemented (Tx.y)`. The backend owner updates the marker when the route ships with tests.

## Conventions
- Base URL: `NEXT_PUBLIC_API_URL` (dev `http://localhost:4000`). All paths below are prefixed with `/api/v1`.
- Auth: the `opdesk_session` httpOnly cookie (JWT). Requests use `credentials: 'include'`. **Tenant = the clinic in the JWT.** The client never sends `clinic_id`.
- JSON with camelCase keys. IDs are **strings** (Postgres bigint). Money is a **string** with 2 decimals (`"450.00"`). Timestamps are ISO 8601 with offset. Dates are `YYYY-MM-DD`.
- Lists: `?limit=25&cursor=<opaque>` → `{ "items": [...], "nextCursor": "…" | null }`.
- Errors: `{ "error": { "code": "slot_taken", "message": "That slot was just taken.", "fields": { "slotStart": "…" } } }`

| HTTP | code | When |
|---|---|---|
| 400 | `invalid` | zod validation (`fields` filled), check / not-null constraint, malformed value or JSON |
| 400 | `slot_in_past` / `slot_misaligned` / `outside_schedule` | booking input the clinic cannot accept (from `book_appointment`) |
| 401 | `unauthenticated` | no or invalid session |
| 403 | `forbidden` | role not allowed |
| 404 | `not_found` | missing **or belongs to another clinic** (never reveal which); also a referenced id that is not in this clinic |
| 409 | `conflict` | unique violation, a row still referenced by others, lock / serialization conflict (retry) |
| 409 | `slot_taken` | the doctor already has a live appointment overlapping that slot (exclusion constraint) |
| 409 | `invalid_transition` | status change not allowed by the state machine |
| 409 | `overpayment` / `invoice_not_payable` / `invoice_locked` / `invoice_exists` | billing rules (payment and invoice triggers / functions) |
| 409 | `doctor_on_leave` / `already_discharged` / `slug_taken` | other business rules raised by the database |
| 429 | `rate_limited` | login / AI limits |
| 500 | `internal` | anything else (no details leaked) |

How database errors become API errors (backend `app/lib/errors.ts`, implemented T2.1):
- Business rules are raised in SQL as `raise exception '<code>: <message>'` (SQLSTATE `P0001`); `<code>` becomes `error.code` and `<message>` the message.
- SQLSTATE `23505` → 409 `conflict` · `23P01` → 409 `slot_taken` (on `appointments_no_overlap_excl`; other exclusion constraints → `conflict`) · `23503` → 404 `not_found` (insert/update) or 409 `conflict` (delete of a referenced row) · `23514`, `23502`, `22P02`, `22003`, `22007`, `22008` → 400 `invalid` · `42501` from a row-level security policy → 404 `not_found` · `40001`, `40P01`, `55P03` → 409 `conflict` · anything else → 500 `internal`.
- Every response carries an `X-Request-Id` header (a client-sent UUID is kept, anything else is replaced); quote it when reporting a problem.

Roles: `owner`, `admin`, `receptionist`, `doctor`, `patient`. "staff" = owner, admin, receptionist, doctor.

---

## Auth
| Method | Path | Roles | Body → Response | Status |
|---|---|---|---|---|
| POST | `/auth/signup-clinic` | public | `{ clinic: { name, slug, city, state, phone? }, owner: { fullName, email, password } }` → `201 { user, clinic }` + cookie · 400 · 409 `slug_taken` · 429 | implemented (T2.2) |
| POST | `/auth/login` | public | `{ clinicSlug, email, password }` → `200 { user, clinic }` + cookie · 400 · 401 · 429 | implemented (T2.2) |
| POST | `/auth/logout` | any (no session needed) | → `204`, clears cookie | implemented (T2.2) |
| GET | `/auth/me` | any signed-in role | → `200 { user, clinic }` · 401 | implemented (T2.2) |

Shapes (example: `contracts/examples/auth.me.json`):
- `user`: `{ id, fullName, email, role }`, role one of `owner | admin | receptionist | doctor | patient`.
- `clinic`: `{ id, name, slug, timezone }`.

Rules:
- `clinic.slug`: 3–40 chars `a-z 0-9 -` (it is the clinic's login address). `clinic.name` and `owner.fullName`: 2–120 chars. `clinic.phone` (optional): 10-digit Indian mobile `^[6-9][0-9]{9}$`. `city`, `state`: 2–80 chars.
- `email` is case-insensitive (stored lower-case). `password`: 8–72 characters (bcrypt's limit).
- Cookie `opdesk_session`: httpOnly, `SameSite=Lax`, `Secure` in production, `Path=/`, 7 days. It holds a signed JWT `{ sub: userId, clinicId, role }` (HS256). Every authenticated request re-reads the user's role and `is_active` from the database, so a deactivated user or changed role takes effect at once.
- Wrong slug, wrong email, wrong password and a deactivated account all answer the same `401 unauthenticated` "Wrong clinic, email or password." (no hint which part was wrong).
- Rate limits (`429 rate_limited`, `Retry-After` header): login 5 failed attempts per minute per IP + email, and 30 failed attempts per minute per IP across all emails; successful logins do not count. Signup 10 per hour per IP.
- Missing, expired, tampered or unknown-user session → `401 unauthenticated`. A signed-in role not allowed on a route → `403 forbidden`.

## Staff and setup (`owner`, `admin`)
| Method | Path | Notes | Status |
|---|---|---|---|
| GET/POST | `/staff` | list / invite user `{ fullName, email, role, phone? , password }` | planned |
| PATCH | `/staff/:id` | `{ role?, isActive? }` | planned |
| GET/POST | `/departments` | `{ name, description? }` | planned |
| GET/POST | `/doctors` | create = user + doctor row in one transaction `{ fullName, email, password, departmentId, medicalRegNo, qualification, consultationFee, slotMinutes, roomLabel? }` | planned |
| GET/PATCH | `/doctors/:id` | | planned |
| PUT | `/doctors/:id/schedule` | replace weekly schedule `{ blocks: [{ weekday, startTime: "09:30", endTime: "13:00" }] }` | planned |
| GET/POST/DELETE | `/doctors/:id/leaves` | `{ leaveDate, reason? }` | planned |
| GET | `/doctors/:id/slots?date=YYYY-MM-DD` | staff + patient → `{ date, slots: [{ start, end, available }] }` | planned |

## Patients (staff; doctors read-only)
| Method | Path | Notes | Status |
|---|---|---|---|
| GET | `/patients?q=&limit=&cursor=` | fuzzy search on name (trigram), exact on MRN/phone | planned |
| POST | `/patients` | `{ fullName, gender, dateOfBirth, phone, email?, addressLine?, city?, pincode?, bloodGroup?, allergies?: [{ allergen, severity }] }` → `201` with generated `mrn` | planned |
| GET | `/patients/:id` | profile + allergies + summary `{ visits, lastVisit, totalBilled, outstanding }` | planned |
| PATCH | `/patients/:id` | | planned |
| GET | `/patients/:id/timeline` | visits, prescriptions, lab results, invoices (newest first) | planned |

## Appointments and queue
| Method | Path | Roles | Notes | Status |
|---|---|---|---|---|
| GET | `/appointments?date=&doctorId=&status=` | staff | day list | planned |
| POST | `/appointments` | staff, patient | `{ patientId, doctorId, slotStart, source, reason? }` → `201 Appointment` · 409 `slot_taken` | planned |
| POST | `/appointments/:id/status` | staff | `{ status }`, legal transitions only, else 409 `invalid_transition` | planned |
| GET | `/queue/today?doctorId=` | staff | `{ doctors: [{ doctorId, name, room, nowServing: Token|null, waiting: Token[], avgWaitMinutes }] }` | planned |
| POST | `/queue/:doctorId/call-next` | receptionist, doctor | sets the next checked-in → `in_consultation` | planned |
| GET | `/queue/stream` | staff | **SSE**: `event: queue` `data: { appointmentId, doctorId, status, tokenNo }` | planned |

`Appointment = { id, patient: { id, fullName, mrn }, doctor: { id, fullName, room }, slotStart, slotEnd, visitDate, tokenNo, status, source, reason, checkedInAt, calledAt, completedAt }`

## Consultations, prescriptions, lab
| Method | Path | Roles | Notes | Status |
|---|---|---|---|---|
| GET | `/consultations/by-appointment/:appointmentId` | doctor, staff | consultation (or null) + patient summary + allergies + last 3 visits | planned |
| PUT | `/consultations/by-appointment/:appointmentId` | doctor | upsert `{ chiefComplaint, notes?, vitals: {...}, diagnoses: [{ icdCode, isPrimary }], followUpDate? }` | planned |
| PUT | `/consultations/:id/prescription` | doctor | `{ advice?, items: [{ medicineId, dose, frequency, durationDays, timing, instructions? }] }` | planned |
| POST | `/consultations/:id/lab-orders` | doctor | `{ labTestIds: [] }` | planned |
| POST | `/consultations/:id/complete` | doctor | status → completed, generates the OPD invoice → `{ invoiceId }` | planned |
| GET | `/catalog/icd?q=` · `/catalog/medicines?q=` · `/lab-tests` | staff | search catalogs | planned |
| GET | `/lab-orders?status=` | staff | worklist | planned |
| PATCH | `/lab-orders/:id/items/:testId` | staff | `{ resultValue, isAbnormal }` | planned |

## Beds and admissions
| Method | Path | Notes | Status |
|---|---|---|---|
| GET | `/wards` | wards with beds and current occupant summary (ward map) | planned |
| POST | `/admissions` | `{ patientId, bedId, admittingDoctorId, reason }` · 409 if the bed is occupied | planned |
| POST | `/admissions/:id/discharge` | → `{ invoiceId }` (procedure, one transaction) | planned |

## Billing
| Method | Path | Notes | Status |
|---|---|---|---|
| GET | `/invoices?status=&from=&to=` | list | planned |
| GET | `/invoices/:id` | invoice + items + payments + `amountPaid`, `amountDue` | planned |
| POST | `/invoices/:id/items` | add a line (draft only) | planned |
| POST | `/invoices/:id/issue` | draft → issued | planned |
| POST | `/invoices/:id/payments` | `{ amount, method, reference? }` · 409 `overpayment` | planned |
| GET | `/invoices/:id/pdf` | `application/pdf` | planned |

## Analytics (`owner`, `admin`)
All take `?from=YYYY-MM-DD&to=YYYY-MM-DD` (max 366 days) and optional `doctorId`, `departmentId`.
| Path | Response | Source |
|---|---|---|
| `/analytics/kpis` | `{ revenue, revenuePrev, visits, visitsPrev, noShowRate, noShowRatePrev, avgWaitMinutes, bedOccupancy }` | views |
| `/analytics/revenue-trend` | `{ points: [{ date, invoiced, collected }], previous: [...] }` | `v_daily_revenue` |
| `/analytics/doctor-load` | `{ rows: [{ doctorId, name, booked, completed, noShows, avgConsultMinutes }] }` | `v_doctor_load` |
| `/analytics/no-show-heatmap` | `{ cells: [{ weekday, hour, rate, total }] }` | `v_no_show_by_slot` |
| `/analytics/top-diagnoses` | `{ rows: [{ icdCode, title, count, rank }] }` | `v_top_diagnoses` |
| `/analytics/bed-occupancy` | `{ wards: [{ wardId, name, beds, occupied, rate }] }` | `v_bed_occupancy` |
| `/analytics/outstanding` | `{ rows: [{ invoiceId, invoiceNo, patientName, due, daysOverdue }] }` | `v_outstanding_invoices` |
| `/analytics/export.csv?report=` | CSV download | |

## Ask OPDesk (`owner`, `admin`)
| Method | Path | Notes | Status |
|---|---|---|---|
| POST | `/ask` | `{ question }` → `{ sql, columns: [{ name, type }], rows: [[...]], chart: { kind: "line"|"bar"|"table"|"number", x?, y? }, summary }` · 400 `rejected` with a reason · 429 | planned |
| GET | `/ask/history` | last 20 questions for this user | planned |
| GET | `/ask/suggestions` | 6 starter questions | planned |

## Patient portal (`patient`)
`GET /portal/me` · `GET /portal/appointments` · `POST /portal/appointments` (same rules as staff booking, source=`online`) · `GET /portal/prescriptions` · `GET /portal/invoices` · `GET /portal/invoices/:id/pdf`. Each returns only the logged-in patient's rows (RLS + `patients.user_id` check).

## Audit and DBMS demo
| Method | Path | Roles | Notes |
|---|---|---|---|
| GET | `/audit?table=&from=&to=` | owner | audit log list |
| GET | `/dbms/overview` | owner (+`DEMO_MODE`) | table row counts, view list, index list |
| POST | `/dbms/demo/concurrency` | owner + `DEMO_MODE` | fires N parallel bookings for one slot → `{ attempts, succeeded, rejected, errors: ["23P01", ...] }` |
| POST | `/dbms/demo/rollback` | owner + `DEMO_MODE` | runs the failing discharge → `{ before, after, rolledBack: true }` |
| POST | `/dbms/demo/explain` | owner + `DEMO_MODE` | `{ queryId }` from an allowlist → `{ planBefore, planAfter, msBefore, msAfter }` |
| POST | `/dbms/demo/rls` | owner + `DEMO_MODE` | same query under two tenant contexts → counts |

## Health
`GET /health` → `200 { ok: true, db: "up", version }` · `503 { ok: false, db: "down", version }` when `select 1` fails (public, outside `/api/v1`). Every response carries an `X-Request-Id` header. · implemented (T0.3)

Any unknown path → `404 { error: { code: "not_found", message } }`; malformed JSON body → `400 invalid`.

## Changelog
- v1 draft: initial contract (scaffold).
- T0.3: `/health` 503 shape and `X-Request-Id` header added.
