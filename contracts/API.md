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
| 409 | `invoice_empty` | issuing an invoice that has no lines |
| 409 | `consultation_not_open` | writing a consultation, prescription or lab order for a visit that is not currently in consultation |
| 409 | `already_serving` / `queue_empty` | call-next while the doctor has a patient in consultation / with nobody checked in |
| 409 | `overpayment` / `invoice_not_payable` / `invoice_locked` / `invoice_exists` | billing rules (payment and invoice triggers / functions) |
| 409 | `doctor_on_leave` / `already_discharged` / `slug_taken` | other business rules raised by the database |
| 409 | `bed_occupied` / `patient_admitted` / `bed_inactive` | admitting to a bed that has an open admission / a patient who is already admitted / a bed taken out of use |
| 400 | `rejected` | an Ask OPDesk question or its SQL was refused (reason given) |
| 429 | `rate_limited` | login / AI limits |
| 500 | `internal` | anything else (no details leaked) |

How database errors become API errors (backend `app/lib/errors.ts`, implemented T2.1):
- Business rules are raised in SQL as `raise exception '<code>: <message>'` (SQLSTATE `P0001`); `<code>` becomes `error.code` and `<message>` the message.
- SQLSTATE `23505` → 409 `conflict` (on `admissions_bed_active_uniq` → `bed_occupied`, on `admissions_patient_active_uniq` → `patient_admitted`) · `23P01` → 409 `slot_taken` (on `appointments_no_overlap_excl`; other exclusion constraints → `conflict`) · `23503` → 404 `not_found` (insert/update) or 409 `conflict` (delete of a referenced row) · `23514`, `23502`, `22P02`, `22003`, `22007`, `22008`, `22021` (e.g. a NUL character in text), `22P05` → 400 `invalid` · `42501` from a row-level security policy → 404 `not_found` · `40001`, `40P01`, `55P03` → 409 `conflict` · anything else → 500 `internal`.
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

## Staff and setup
| Method | Path | Roles | Body → Response | Status |
|---|---|---|---|---|
| GET | `/staff` | owner, admin | → `{ items: Staff[] }` (all users of the clinic except patients, newest first; not paginated) | implemented (T2.3) |
| POST | `/staff` | owner, admin | `{ fullName, email, role, phone?, password }` → `201 Staff` · 409 email in use | implemented (T2.3) |
| PATCH | `/staff/:id` | owner, admin | `{ role?, isActive? }` → `200 Staff` | implemented (T2.3) |
| GET | `/departments` | staff | → `{ items: Department[] }` (by name) | implemented (T2.3) |
| POST | `/departments` | owner, admin | `{ name, description? }` → `201 Department` · 409 name in use | implemented (T2.3) |
| GET | `/doctors?departmentId=` | staff | → `{ items: Doctor[] }` (by name; active and inactive) | implemented (T2.3) |
| POST | `/doctors` | owner, admin | `{ fullName, email, password, phone?, departmentId, medicalRegNo, qualification, consultationFee: "500.00", slotMinutes, roomLabel?, experienceYears? }` → `201 Doctor` (user + doctor row in one transaction) · 409 email or registration no. in use · 404 department | implemented (T2.3) |
| GET | `/doctors/:id` | staff | → `Doctor` · 404 | implemented (T2.3) |
| PATCH | `/doctors/:id` | owner, admin | any of `{ fullName, phone, departmentId, qualification, consultationFee, slotMinutes, roomLabel, experienceYears, isActive }` → `200 Doctor` | implemented (T2.3) |
| PUT | `/doctors/:id/schedule` | owner, admin | `{ blocks: [{ weekday, startTime: "09:30", endTime: "13:00" }] }` replaces the weekly schedule → `200 { blocks }` · 409 overlapping blocks | implemented (T2.3) |
| GET | `/doctors/:id/leaves` | staff | → `{ items: [{ id, leaveDate, reason }] }` (today onward, by date) | implemented (T2.3) |
| POST | `/doctors/:id/leaves` | owner, admin | `{ leaveDate, reason? }` → `201 { id, leaveDate, reason }` · 409 already on leave that day | implemented (T2.3) |
| DELETE | `/doctors/:id/leaves/:leaveId` | owner, admin | → `204` · 404 | implemented (T2.3) |
| GET | `/doctors/:id/slots?date=YYYY-MM-DD` | staff, patient | → `{ doctorId, date, onLeave, slotMinutes, slots: [{ start, end, available }] }` | implemented (T2.3) |

Shapes:
- `Staff`: `{ id, fullName, email, phone, role, isActive, lastLoginAt, createdAt }` (`phone` and `lastLoginAt` may be null).
- `Department`: `{ id, name, description, doctorCount }`.
- `Doctor`: `{ id, fullName, email, phone, isActive, departmentId, departmentName, medicalRegNo, qualification, consultationFee, slotMinutes, roomLabel, experienceYears, schedule: [{ weekday, startTime, endTime }] }`. `id` is the doctor's user id (the id used in appointments).

Rules:
- `/staff` manages `admin` and `receptionist` accounts. Doctors are created through `/doctors`; there is one `owner` (from sign-up), and patients are not staff. Only the owner may create an admin or change an admin; nobody can change their own role or deactivate themselves; the owner account cannot be changed here. Breaking one of these → `403 forbidden`. A role outside `admin | receptionist` → `400`.
- `password`: 8–72 characters. `email` lower-cased. `phone`: `^[6-9][0-9]{9}$`.
- `slotMinutes`: one of 10, 15, 20, 30. `consultationFee`: a decimal string with up to 2 decimals, ≥ 0. `weekday`: 0 = Sunday … 6 = Saturday. Times `HH:MM` (24 h), `endTime` after `startTime`.
- Slots are generated in the clinic's timezone from the schedule blocks for that weekday, stepping by `slotMinutes`; a slot is unavailable if it has started already or overlaps a live appointment (any status except `cancelled` and `no_show`). On a leave day `onLeave` is true and `slots` is empty. A date with no schedule gives `slots: []`.
- Another clinic's doctor, department, staff member or leave → `404` on every route.

## Patients (staff; doctors read-only)
| Method | Path | Roles | Body → Response | Status |
|---|---|---|---|---|
| GET | `/patients?q=&limit=&cursor=` | staff | → `{ items: PatientListItem[], nextCursor }` (search rules below) | implemented (T2.4) |
| POST | `/patients` | owner, admin, receptionist | `{ fullName, gender, dateOfBirth, phone, email?, addressLine?, city?, pincode?, bloodGroup?, emergencyContactName?, emergencyContactPhone?, allergies?: [{ allergen, severity, notes? }] }` → `201 Patient` with the generated `mrn` (patient + allergies in one transaction) | implemented (T2.4) |
| GET | `/patients/:id` | staff | → `Patient` · 404 | implemented (T2.4) |
| PATCH | `/patients/:id` | owner, admin, receptionist | any of the POST fields → `200 Patient`. Optional text fields may be `null` to clear them. `allergies`, when sent, **replaces** the whole list (`[]` clears it) | implemented (T2.4) |
| GET | `/patients/:id/timeline?limit=&cursor=` | staff | → `{ items: TimelineEntry[], nextCursor }` newest first · 404 | implemented (T2.4) |

Shapes (examples: `contracts/examples/patients.get.json`, `contracts/examples/patients.timeline.json`):
- `PatientListItem`: `{ id, mrn, fullName, gender, dateOfBirth, phone, city, match }`. `match` says why the row was found: `"mrn" | "phone" | "name" | "similar"`, or `null` when `q` is empty.
- `Patient`: `{ id, mrn, fullName, gender, dateOfBirth, phone, email, addressLine, city, pincode, bloodGroup, emergencyContactName, emergencyContactPhone, createdAt, allergies: [{ allergen, severity, notes }], summary: { visits, lastVisit, totalBilled, outstanding } }`. Optional fields are `null` when not set. `summary.visits` counts completed appointments, `lastVisit` is a date or `null`, and `totalBilled` / `outstanding` are money strings over issued, partially paid and paid invoices.
- `TimelineEntry`: `{ kind, id, at, title, status, detail }`, with `kind` one of `appointment | prescription | lab_order | invoice | admission`. `id` is the id of that record (unique only within its kind). `at` is when it happened: the slot start, prescription time, result time (or order time), issue time (or creation time for a draft), or admission time.
  - `appointment.detail`: `{ doctorName, tokenNo, chiefComplaint, diagnosis }` (`chiefComplaint` / `diagnosis` are `null` before the consultation; `diagnosis` is the primary ICD code and title)
  - `prescription.detail`: `{ doctorName, items: [{ medicine, dose, frequency, durationDays }], advice }`
  - `lab_order.detail`: `{ tests: [{ code, name, result, unit, isAbnormal }] }`
  - `invoice.detail`: `{ invoiceNo, total, paid }` (money strings)
  - `admission.detail`: `{ bedCode, wardName, dischargedAt }`

Rules:
- Search `q` (trimmed). The first matching rule decides:
  1. An MRN like `OPD-000123` (any case) matches that MRN exactly.
  2. A 10-digit mobile number (spaces, dashes and a leading `+91` / `91` are ignored) matches that phone exactly. Family members can share a number, so this may return several patients.
  3. Otherwise, at least 2 characters are a **name** search: names containing the text (case-insensitive), best trigram similarity first (`match: "name"`).
  4. If no name contains the text, names whose trigram similarity is at least 0.3 are returned instead (typo tolerance, `match: "similar"`). Example: `ananya kulkrni` finds "Ananya Kulkarni".
  - An empty `q` lists the clinic's patients, newest first. A 1-character `q` returns no items.
- `limit`: 1–50, default 25. `nextCursor` is opaque; send it back with the **same** `q` to get the next page (keyset pagination: no rows are skipped or repeated while new patients are added). A malformed cursor → `400 invalid`.
- `fullName` 2–120 chars · `gender` `female | male | other | undisclosed` · `dateOfBirth` `YYYY-MM-DD`, from 1900-01-01 to today · `phone` and `emergencyContactPhone` `^[6-9][0-9]{9}$` · `email` lower-cased · `pincode` `^[1-9][0-9]{5}$` · `bloodGroup` `A+ A- B+ B- AB+ AB- O+ O-` · `addressLine` ≤ 200 chars, `city` and `emergencyContactName` ≤ 120 chars · `allergies` at most 20, `allergen` 1–80 chars and unique within the list (case-insensitive), `severity` `mild | moderate | severe`, `notes` ≤ 200 chars.
- The MRN is assigned by the database (`OPD-000001`, `OPD-000002`, … per clinic, gap-free) and cannot be changed. Patients are never deleted.
- Another clinic's patient → `404` on every route. A doctor session may read but not write (`403`). Patient sessions use the portal routes, not these (`403`).

## Appointments and queue
| Method | Path | Roles | Notes | Status |
|---|---|---|---|---|
| GET | `/appointments?date=&doctorId=&status=` | staff | day list → `{ items: Appointment[] }` ordered by doctor name, then token (not paginated: one day). `date` defaults to today in the clinic's timezone; `status` may repeat or be comma-separated (`status=booked,checked_in`) | implemented (T2.5) |
| POST | `/appointments` | staff, patient | `{ patientId, doctorId, slotStart, source, reason? }` → `201 Appointment` · 400 `slot_in_past` / `slot_misaligned` / `outside_schedule` · 404 doctor or patient · 409 `slot_taken` / `doctor_on_leave` | implemented (T2.5) |
| POST | `/appointments/:id/status` | owner, admin, receptionist, doctor | `{ status }` → `200 Appointment`; legal transitions only, else 409 `invalid_transition` | implemented (T2.5) |
| GET | `/queue/today?doctorId=` | staff | → `{ doctors: QueueDoctor[] }`: every active doctor of the clinic (or just `doctorId`), by name, for today in the clinic's timezone | implemented (T2.6) |
| POST | `/queue/:doctorId/call-next` | owner, admin, receptionist, doctor | no body → `200 Appointment` (the next checked-in patient, now `in_consultation`) · 404 doctor · 409 `already_serving` · 409 `queue_empty` | implemented (T2.6) |
| GET | `/queue/stream` | staff | **SSE** (`text/event-stream`): `event: queue`, `data: QueueEvent` | implemented (T2.6) |

`Appointment = { id, patient: { id, fullName, mrn }, doctor: { id, fullName, room }, slotStart, slotEnd, visitDate, tokenNo, status, source, reason, checkedInAt, calledAt, completedAt, cancelledAt }` (example: `contracts/examples/appointments.create.json`). `room` and `reason` may be null; the `…At` times are null until that step happens.

Rules (appointments):
- Booking runs the database function `book_appointment`: the doctor and patient must be in the session's clinic, `slotStart` (ISO 8601 with offset) must be in the future, inside one of the doctor's schedule blocks for that weekday (clinic timezone), on a slot boundary (`slotMinutes` steps from the block start, whole minutes), and not on a leave day. `slotEnd` = `slotStart` + the doctor's `slotMinutes`. The token is the next number for that doctor that day.
- Two bookings for an overlapping slot of the same doctor: exactly one succeeds, the others get `409 slot_taken` (the doctor row is locked during booking and the exclusion constraint `appointments_no_overlap_excl` decides). A `cancelled` or `no_show` appointment frees its slot.
- `source`: `walk_in | phone | online`. `reason` ≤ 300 chars.
- **Patient sessions** book only for themselves: `patientId` may be left out (the patient linked to the login is used); any other id → `403 forbidden`. A patient login with no linked patient record → `403`. `source` is always recorded as `online`, whatever is sent.
- Status state machine (`set_appointment_status`): `booked → checked_in | cancelled | no_show` · `checked_in → in_consultation | cancelled | no_show` · `in_consultation → completed`. `completed`, `cancelled`, `no_show` are final. Each step stamps its time (`checkedInAt`, `calledAt`, `completedAt`, `cancelledAt`).
- A **doctor** session may change the status only of its own appointments; another doctor's appointment → `404`. Another clinic's appointment → `404` for everyone.

Queue shapes (example: `contracts/examples/queue.today.json`):
- `QueueDoctor`: `{ doctorId, name, room, nowServing: { appointmentId, tokenNo, patientName, since } | null, waiting: [{ appointmentId, tokenNo, patientName, checkedInAt }], bookedCount, completedCount, avgWaitMinutes }`. `waiting` is the checked-in patients in token order. `bookedCount` is today's visits not arrived yet, `completedCount` today's finished visits. `avgWaitMinutes` is the average of (called in − checked in) over today's visits that were called, rounded to whole minutes, or `null` before the first call.
- `QueueEvent`: `{ appointmentId, doctorId, status, tokenNo, visitDate }`, sent whenever an appointment of the clinic is created or changes status (a booking sends `booked`). It carries ids and the new status only; fetch `/queue/today` or `/appointments` for the details.

Queue rules:
- Call-next serves one doctor at a time: while that doctor has a patient `in_consultation`, call-next answers `409 already_serving` (complete that visit first). With nobody checked in it answers `409 queue_empty`. Only today's visits (clinic timezone) are considered, in token order.
- Two desks pressing call-next together: the doctor's row is locked, so exactly one call succeeds and the others get `409 already_serving`. Inside the lock the next patient is picked with `FOR UPDATE SKIP LOCKED`, so a visit being cancelled at that moment is skipped instead of blocking the desk.
- A **doctor** session may call next only for its own queue (another doctor's id → `404`).
- The stream authenticates with the session cookie (`new EventSource(url, { withCredentials: true })`) and carries the session's clinic only. The server sends `: connected` as soon as the clinic's channel is being listened to (act after you see it, or you can miss an event), then a comment line (`: ping`) every 25 seconds so proxies keep the connection open and `retry: 3000` so the browser reconnects after 3 seconds. Each user may hold at most 10 open streams (the 11th → `429 rate_limited`). The stream sends events from the moment it is connected. If the server loses its database connection it reconnects and sends `event: resync` (data `{}`): reload `/queue/today` when you get it, and also after your own browser reconnects.

## Consultations, prescriptions, lab
| Method | Path | Roles | Notes | Status |
|---|---|---|---|---|
| GET | `/consultations/by-appointment/:appointmentId` | staff (a doctor: own appointments only) | → `ConsultationView`: the appointment, the consultation or `null`, the patient with allergies, the last 3 completed visits | implemented (T2.7) |
| PUT | `/consultations/by-appointment/:appointmentId` | doctor (own appointment) | upsert `{ chiefComplaint, notes?, vitals?: {...}, diagnoses: [{ icdCode, isPrimary }], followUpDate? }` → `200 Consultation` | implemented (T2.7) |
| PUT | `/consultations/:id/prescription` | doctor (own appointment) | `{ advice?, items: [{ medicineId, dose, frequency, durationDays, timing, instructions? }] }` replaces the prescription → `200 Prescription` | implemented (T2.7) |
| POST | `/consultations/:id/lab-orders` | doctor (own appointment) | `{ labTestIds: ["3","7"] }` → `201 LabOrder` (prices copied at order time) | implemented (T2.7) |
| POST | `/consultations/:id/complete` | doctor (own appointment) | the visit becomes `completed` and the OPD invoice is issued → `200 { invoiceId, invoiceNo, total }` | implemented (T2.7) |
| GET | `/catalog/icd?q=` | staff | ICD-10 search by code or title → `{ items: [{ code, title }] }` (max 20) | implemented (T2.7) |
| GET | `/catalog/medicines?q=` | staff | search by brand or generic name → `{ items: [{ id, genericName, brandName, form, strength }] }` (max 20) | implemented (T2.7) |
| GET | `/lab-tests` | staff | the clinic's active tests → `{ items: [{ id, code, name, price, sampleType, unit, referenceRange, turnaroundHours }] }` | implemented (T2.7) |
| GET | `/lab-orders?status=` | staff | worklist, newest first (max 100) → `{ items: LabOrderRow[] }` | implemented (T2.7) |
| PATCH | `/lab-orders/:id/items/:testId` | staff | `{ resultValue, isAbnormal }` → `200 LabOrderRow` | implemented (T2.7) |

Shapes (example: `contracts/examples/consultations.get.json`):
- `Consultation`: `{ id, appointmentId, chiefComplaint, notes, vitals: { bpSystolic, bpDiastolic, pulse, temperatureC, weightKg, spo2 }, followUpDate, diagnoses: [{ icdCode, title, isPrimary }], prescription: Prescription | null, labOrders: LabOrder[] }`. Vitals are numbers or `null`; `temperatureC` and `weightKg` have one decimal.
- `Prescription`: `{ id, advice, items: [{ lineNo, medicineId, medicine, dose, frequency, durationDays, timing, instructions }] }`, `medicine` being a display text like "Dolo 650 (Paracetamol 650 mg)", `lineNo` 1…n in the order sent.
- `LabOrder`: `{ id, status, orderedAt, items: [{ labTestId, code, name, priceAtOrder, resultValue, isAbnormal }] }` with `priceAtOrder` a money string.
- `LabOrderRow`: a `LabOrder` plus `{ appointmentId, patient: { id, fullName, mrn }, doctorName }`; items also carry `unit` and `referenceRange`.
- `ConsultationView`: `{ appointment: Appointment, consultation: Consultation | null, patient: { id, fullName, mrn, dateOfBirth, gender, bloodGroup, allergies: [{ allergen, severity, notes }] }, history: [{ appointmentId, visitDate, doctorName, chiefComplaint, diagnosis }] }` where `diagnosis` is the primary ICD code and title or `null`.

Rules:
- Writing (consultation, prescription, lab orders, complete) needs a **doctor** session and **its own** appointment: another doctor's appointment, or one of another clinic, → `404`; reception, admin and owner → `403`. Reading is allowed to all staff, except that a doctor reads only its own appointments (`404` otherwise).
- The visit must be open for writing: its appointment is `in_consultation` (called in with call-next or "Call in"). A visit that has not been called in, or one that is already `completed`, `cancelled` or `no_show` → `409 consultation_not_open`. Completing a visit that is not in consultation → `409 invalid_transition`.
- `PUT …/by-appointment/:id` is an upsert: the first call creates the consultation, later calls replace its fields. `chiefComplaint` 2–500 chars; `notes` ≤ 4000. Vitals ranges (the database checks them too): `bpSystolic` 60–260 and above `bpDiastolic` 30–160, `pulse` 20–250, `temperatureC` 30–45, `weightKg` 0.5–400, `spo2` 50–100. Diagnoses: at most 20, ICD codes unique and known (`400` with `fields.diagnoses` otherwise), and when the list is not empty exactly one has `isPrimary: true`. The consultation and its diagnoses are written in one transaction.
- The prescription is replaced as a whole (old lines deleted, new lines numbered 1…n, in one transaction). At most 20 items; `frequency` like `1-0-1` (digits or ½ for morning-noon-night), `timing` `before_food | after_food | any`, `durationDays` 1–365, `dose` 1–40 chars, `instructions` ≤ 200; an unknown `medicineId` → `400` with `fields.items`. An empty `items` list clears the lines and keeps the advice.
- A lab order takes 1–20 distinct active test ids of the clinic (`400` with `fields.labTestIds` otherwise). Each line copies the test's current price into `priceAtOrder`, so a later price change does not change the bill.
- Completing: in one transaction the visit goes `in_consultation → completed` (stamping `completedAt`) and `generate_opd_invoice` issues the invoice (consultation fee plus one line per lab test of non-cancelled orders). Completing twice → `409 invalid_transition` (the second call changes nothing and creates no second invoice).
- Lab results: `resultValue` 1–200 chars, `isAbnormal` boolean. The first result moves an `ordered` order to `sample_collected`; when every test of the order has a result it becomes `resulted` (stamping `resultedAt`). A cancelled order → `409 conflict`. Entering a result again replaces it.
- Catalog search: `q` is optional (empty returns the first 20 by name) and matches case-insensitively anywhere in the code or title (ICD) or in brand or generic name (medicines). The ICD and medicine catalogs are shared by every clinic; lab tests belong to one clinic.

## Beds and admissions
| Method | Path | Notes | Status |
|---|---|---|---|
| GET | `/wards` | staff | ward map → `{ items: [Ward] }` (wards by name, beds by code; inactive beds left out) | implemented (T2.8) |
| POST | `/admissions` | owner, admin, receptionist, doctor | `{ patientId, bedId, admittingDoctorId, reason? }` → `201 Admission` · 409 `bed_occupied` / `patient_admitted` | implemented (T2.8) |
| POST | `/admissions/:id/discharge` | owner, admin, receptionist | → `{ invoiceId, invoiceNo, days, total }` (`discharge_patient()`, one transaction) · 409 `already_discharged` | implemented (T2.8) |

- `Ward`: `{ id, name, wardType, dailyRate, beds: [Bed], total, occupied, free }`. `wardType` is `general | semi_private | private | icu`; `dailyRate` is a money string.
- `Bed`: `{ id, bedCode, admission: Admission | null }`. `admission` is the open admission on that bed (a LEFT JOIN on `discharged_at is null`), or null when the bed is free.
- `Admission`: `{ id, patient: { id, fullName, mrn }, bedId, bedCode, wardName, admittingDoctor: { id, fullName }, admittedAt, reason, daysSoFar }`. `daysSoFar` = whole days started since admission (at least 1), the number a discharge right now would bill.
- Rules: `reason` 1–300 chars when given. The bed must be active (`409 bed_inactive`). A bed holds one open admission and a patient lies in one bed at a time; the partial unique indexes decide, so two parallel admissions to one bed give one 201 and one 409 `bed_occupied`. A patient, bed or doctor of another clinic → 404.
- Discharge stamps `discharged_at = now()`, frees the bed, and issues one invoice with a single `bed` line of `days × ward daily rate`, where `days = greatest(1, ceil(hours / 24))`. All three steps commit together or not at all. Discharging twice → `409 already_discharged`; an unknown admission → 404. Doctors may admit but not discharge (discharge creates a bill).

## Billing (owner, admin, receptionist)
| Method | Path | Notes | Status |
|---|---|---|---|
| GET | `/invoices?status=&from=&to=&limit=&cursor=` | list, newest first → `{ items: InvoiceRow[], nextCursor }` | implemented (T2.9) |
| GET | `/invoices/:id` | → `Invoice`: items, payments, `amountPaid`, `amountDue` | implemented (T2.9) |
| POST | `/invoices/:id/items` | `{ itemType, description, quantity, unitPrice }` adds a line (draft only) → `201 Invoice` · 409 `invoice_locked` | implemented (T2.9) |
| POST | `/invoices/:id/issue` | draft → issued → `200 Invoice` · 409 `invalid_transition` / `invoice_empty` | implemented (T2.9) |
| POST | `/invoices/:id/payments` | `{ amount, method, reference? }` → `201 Invoice` · 409 `overpayment` / `invoice_not_payable` | implemented (T2.9) |
| GET | `/invoices/:id/pdf` | `application/pdf` (inline) | implemented (T2.9) |

Shapes (example: `contracts/examples/invoices.get.json`):
- `InvoiceRow`: `{ id, invoiceNo, status, patient: { id, fullName, mrn }, total, amountPaid, amountDue, issuedAt, createdAt }`.
- `Invoice`: `{ id, invoiceNo, status, patient, appointmentId, admissionId, items: [{ lineNo, itemType, description, quantity, unitPrice, amount }], subtotal, discount, tax, total, amountPaid, amountDue, payments: [{ id, amount, method, reference, paidAt, receivedBy }], issuedAt, createdAt, notes }`. Every amount is a money string with 2 decimals (`quantity` too); `amountPaid` and `amountDue` are summed by the database, never by the browser. `payments` are oldest first.

Rules:
- Billing routes are for **owner, admin and receptionist** (a doctor or patient session → `403`); another clinic's invoice → `404`.
- `status` filter: `draft | issued | partially_paid | paid | void`; `from` / `to` are dates (`YYYY-MM-DD`, inclusive, in the clinic's timezone) on the issue date (the creation date for a draft); a bad value → `400`. `limit` 1–50 (default 25); `nextCursor` is opaque and is sent back with the same filters (keyset on the invoice id).
- Invoices are created by the system: the OPD invoice when a consultation is completed (T2.7) and the admission invoice at discharge. A draft only exists for such flows; adding lines is allowed **only while it is a draft** (`409 invoice_locked` otherwise). `itemType` is `consultation | lab | bed | procedure | medicine | other`; `description` 1–200 chars; `quantity` 0.01–99999 with up to 2 decimals; `unitPrice` ≥ 0 with up to 2 decimals. The database computes `amount = quantity × unitPrice` and the invoice totals.
- Issuing needs at least one line (`409 invoice_empty`) and a draft (`409 invalid_transition`); it stamps `issuedAt`.
- A payment needs an `issued` or `partially_paid` invoice (`409 invoice_not_payable`), `amount` > 0 with up to 2 decimals, and must not push the paid total above the invoice total (`409 overpayment`, and nothing is stored). The database locks the invoice, so two cashiers paying at once cannot both slip under the total. When the paid total equals the total the invoice becomes `paid`, otherwise `partially_paid`. `method` is `cash | upi | card | insurance`; `reference` ≤ 80 chars. `receivedBy` is the signed-in user.
- The PDF shows the clinic (name, city, phone, GSTIN when set), the invoice number and date, the patient, the lines, totals, payments, and the amount due, with rupee amounts in Indian grouping, and the footer "Computer-generated invoice". Fonts are embedded (IBM Plex, SIL Open Font Licence).

## Analytics (`owner`, `admin`)
All routes are `GET`, for **owner and admin** only (any other role → `403`), and read the signed-in clinic only. Parameters: `from` and `to` (`YYYY-MM-DD`, inclusive, clinic timezone; default: the last 30 days ending today), optional `doctorId` and `departmentId`. `to` before `from`, or more than 366 days, or a bad id / date → `400 invalid`. Money is a string with 2 decimals; rates are percentages as numbers with one decimal (`null` when there is nothing to divide); counts are integers.

| Path | Response | Source |
|---|---|---|
| `/analytics/kpis` | `{ period: { from, to }, previous: { from, to }, revenue, revenuePrev, visits, visitsPrev, noShowRate, noShowRatePrev, avgWaitMinutes, bedOccupancy }` | `payments`, `appointments`, `v_bed_occupancy` |
| `/analytics/revenue-trend` | `{ points: [{ date, invoiced, collected }], previous: [{ date, invoiced, collected }] }` | `v_daily_revenue` |
| `/analytics/doctor-load` | `{ rows: [{ doctorId, name, department, booked, completed, noShows, avgConsultMinutes, avgWaitMinutes }] }` | `v_doctor_load` |
| `/analytics/no-show-heatmap` | `{ cells: [{ weekday, hour, rate, total, noShows }] }` (`weekday` 1 = Monday … 7 = Sunday) | `appointments` |
| `/analytics/top-diagnoses` | `{ rows: [{ icdCode, title, count, rank }] }` (top 10; equal counts share a rank) | consultation tables |
| `/analytics/bed-occupancy` | `{ wards: [{ wardId, name, wardType, beds, occupied, free, rate }] }` | `v_bed_occupancy` |
| `/analytics/outstanding` | `{ rows: [{ invoiceId, invoiceNo, patientName, mrn, status, due, daysOverdue }] }` (oldest first, at most 100) | `v_outstanding_invoices` |
| `/analytics/export.csv?report=` | CSV download (`revenue`, `doctor-load`, `diagnoses` or `outstanding`) with a header row | same queries |

Definitions:
- `previous` is the period of equal length that ends the day before `from`. `revenue` is the money **collected** (sum of payments whose date falls in the period); `visits` counts **completed** visits dated in the period; `noShowRate` = no-shows ÷ (completed + no-shows) of visits dated in the period; `avgWaitMinutes` is the average of (called in − checked in) over visits of the period that were called, in whole minutes; `bedOccupancy` is the share of active beds with an open admission **now** (it ignores the period).
- `revenue-trend` has one point per day of the period (days without activity are `0.00`), and `previous` has one per day of the previous period, in the same order, so a chart can overlay them by position. `invoiced` is by issue date, `collected` by payment date.
- `doctor-load`: one row per doctor with visits in the period, summed over the days, most completed first; `booked` excludes cancelled visits.
- Filters: `doctorId` and `departmentId` narrow `visits`, `noShowRate`, `avgWaitMinutes`, `doctor-load`, `no-show-heatmap` and `top-diagnoses`. Revenue, bed occupancy and outstanding invoices are **clinic-wide** (payments are not tied to a doctor) and ignore them. A doctor or department of another clinic gives empty results, never another clinic's numbers.
- `outstanding` lists invoices that are issued or partly paid with money still due, as of now (the period is ignored); `daysOverdue` counts whole days since issue.
- The CSV streams rows as they are read (no buffering of the whole result), uses `,` separators, quotes text that needs it, and sends `Content-Disposition: attachment; filename="<report>-<from>-<to>.csv"`. A text value starting with `=`, `+`, `-` or `@` is prefixed with a single quote so spreadsheet programs do not run it as a formula. An unknown `report` → `400`.

## Ask OPDesk (`owner`, `admin`)
| Method | Path | Notes | Status |
|---|---|---|---|
| POST | `/ask` | `{ question }` (3–300 chars) → `200 { sql, columns: [{ name, type }], rows: [[...]], chart: { kind: "line"\|"bar"\|"table"\|"number", x?, y? }, summary, mode: "mock"\|"live" }` · `400 rejected` with a plain reason · `429 rate_limited` (20 questions per 10 minutes per user) | implemented (T7.1) |
| GET | `/ask/history` | → `{ items: [{ id, question, status, rowCount, createdAt }] }` the signed-in user's last 20 | implemented (T7.1) |
| GET | `/ask/suggestions` | → `{ items: string[] }` 6 starter questions | implemented (T7.1) |

Rules:
- The question becomes ONE read-only SELECT over the `ai_*` views, which carry no names, phones or addresses. The server checks the SQL itself before it runs (one statement, SELECT / WITH only, only `ai_*` relations, no comments, no functions that read files or settings, `LIMIT` ≤ 500, added when missing) and then runs it as the database role `opdesk_ai` (read-only, `ai_*` views only, 3-second statement timeout, 500-row limit) inside a transaction that is always rolled back. A statement that fails the check is `400 rejected` and is never run. Every question and the SQL written for it is logged in `ai_query_log` with the outcome.
- `AI_MODE=mock` (default) answers the 6 suggested questions and a few close variants with prepared SQL and needs no key; any other question is `400 rejected` ("In demo mode I can answer the suggested questions"). `AI_MODE=live` sends the question to the model named in `ANTHROPIC_MODEL` with the view schemas; the SQL it returns goes through the same check.
- `summary` is a one-sentence plain description built from the returned rows. `chart.kind`: one date column + numbers → `line`; one text column + numbers → `bar`; a single number → `number`; anything else → `table`.

## Patient portal (`patient`)
`GET /portal/me` · `GET /portal/appointments` · `POST /portal/appointments` (same rules as staff booking, source=`online`) · `GET /portal/prescriptions` · `GET /portal/invoices` · `GET /portal/invoices/:id/pdf`. Each returns only the logged-in patient's rows (RLS + `patients.user_id` check).

## Audit and DBMS demo
Owner only, and only when the server runs with `DEMO_MODE=true` (otherwise `403 forbidden` "Demos are turned off"). A demo runs one at a time (`409 conflict` if another is running). Every demo works on the signed-in clinic's own data through the normal app role, so row-level security applies.
| Method | Path | Notes | Status |
|---|---|---|---|
| GET | `/dbms/overview` | → `{ tables: [{ name, rows }], views: [{ name, sql }], triggers: [{ name, table, sql }], functions: [{ name, sql }], indexes: [{ name, table, sql }] }`; `rows` counts the signed-in clinic's rows (shared catalogs: all rows) | implemented (T6.2) |
| POST | `/dbms/demo/concurrency` | 20 parallel bookings of ONE future slot → `{ attempts, succeeded, rejected, errors: { slot_taken: 19 }, slot: { doctor, start }, cleanedUp }`. The single booking that wins is cancelled afterwards (cancelled visits free their slot), so exactly one cancelled row "DBMS demo" remains | implemented (T6.2) |
| POST | `/dbms/demo/rollback` | a discharge that fails, then one that succeeds, both rolled back → `{ before, afterFailedAttempt, insideSuccessfulAttempt, after, failure: { code, message }, rolledBack: true }` (each of `before` / … is `{ openAdmissions, invoices }`) | implemented (T6.2) |
| POST | `/dbms/demo/explain` | `{ queryId: "day-list" \| "payments-range" }` → `{ queryId, sql, planBefore, planAfter, msBefore, msAfter }` (before = index scans switched off for the transaction, after = normal planning) | implemented (T6.2) |
| POST | `/dbms/demo/rls` | the same counts under several tenant contexts → `{ rows: [{ context, patients, appointments }] }` | implemented (T6.2) |

## Health
`GET /health` → `200 { ok: true, db: "up", version }` · `503 { ok: false, db: "down", version }` when `select 1` fails (public, outside `/api/v1`). Every response carries an `X-Request-Id` header. · implemented (T0.3)

Any unknown path → `404 { error: { code: "not_found", message } }`; malformed JSON body → `400 invalid`.

## Changelog
- v1 draft: initial contract (scaffold).
- T0.3: `/health` 503 shape and `X-Request-Id` header added.
- T2.4: Patients section filled in (shapes, search order MRN → phone → name → similar, keyset cursor, timeline kinds); `emergencyContact*` and allergy `notes` fields added.
- T2.5: Appointments: roles, rules, error list and `cancelledAt` added; patient self-booking rules; doctors change status only on their own appointments; `status` filter accepts several values.
- T2.6: Queue: `/queue/today` shape, call-next rules and errors, SSE stream shape, heartbeat and connection cap.
- T2.7: Consultations, prescriptions, lab orders, completion with the OPD invoice, catalogs and the lab worklist: shapes, rules and the `consultation_not_open` code.
- T2.9: Billing: list, detail, add line, issue, pay, PDF; amounts summed by the database; roles owner/admin/receptionist; `invoice_empty`.
- T2.10: Analytics: exact definitions, previous-period rule, which filters apply, CSV rules.
- T6.2: DBMS overview and four live demos (owner + DEMO_MODE).
- T7.1: Ask OPDesk: guarded SQL over ai_* views, mock and live mode, history, suggestions, `rejected`.
