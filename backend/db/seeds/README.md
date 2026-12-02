# Seed data and demo logins

`npm run db:seed` (from `backend/`) fills an **empty, migrated** database with three demo clinics and about a year of OPD activity. Add `-- --test` to seed `opdesk_test` instead of `opdesk`.

```powershell
cd backend
npm run db:reset      # only allowed on *_test, or on opdesk when NODE_ENV=development
npm run db:migrate
npm run db:seed       # about 90 seconds
```

It uses a fixed Faker seed (`en_IN` locale), so every run generates the same people. The dates are relative to the day you run it: the history covers the last 365 days up to now, and the coming week is booked through `book_appointment()`. **Re-seed on the morning of a demo** so "today" has a live queue.

## Demo logins (fake accounts)
These accounts exist only in seeded local or demo databases. They belong to no real person, and the password is public on purpose. **Every account's password is `Demo@1234`.**

| Clinic (login slug) | Owner | Admin | Reception | Doctors | Patient portal |
|---|---|---|---|---|---|
| Sanjeevani Clinic, Pune (`sanjeevani-pune`) | `owner@sanjeevani.demo` | `admin@sanjeevani.demo` | `reception1@sanjeevani.demo`, `reception2@sanjeevani.demo` | `doctor1@` … `doctor10@sanjeevani.demo` | `patient1@` … `patient3@sanjeevani.demo` |
| Narmada Nursing Home, Indore (`narmada-indore`) | `owner@narmada.demo` | `admin@narmada.demo` | `reception1@narmada.demo`, `reception2@narmada.demo` | `doctor1@` … `doctor8@narmada.demo` | `patient1@` … `patient3@narmada.demo` |
| Periyar Family Clinic, Kochi (`periyar-kochi`) | `owner@periyar.demo` | `admin@periyar.demo` | `reception1@periyar.demo`, `reception2@periyar.demo` | `doctor1@` … `doctor7@periyar.demo` | `patient1@` … `patient3@periyar.demo` |

Doctors are numbered in department order:
- **Sanjeevani:** 1–3 General Medicine, 4–5 Paediatrics, 6 Orthopaedics, 7 Gynaecology, 8 Dermatology, 9 ENT, 10 Cardiology.
- **Narmada:** 1–3 General Medicine, 4 Paediatrics, 5 Orthopaedics, 6–7 Gynaecology, 8 Ophthalmology.
- **Periyar:** 1–2 General Medicine, 3 Paediatrics, 4 Dermatology, 5 ENT, 6 Ophthalmology, 7 Orthopaedics.

Patient-portal logins `patient1`–`patient3` belong to MRNs `OPD-000001`–`OPD-000003` of each clinic.

## What gets generated
| | Per run (3 clinics) |
|---|---|
| Patients | 6,000 (Pune 2,600 · Indore 2,000 · Kochi 1,400); ~20 % children, ~15 % over 65; ~12 % have an allergy |
| Doctors | 25 in 8 departments; Mon–Sat 10:00–13:00, ~70 % also 17:00–20:00; 6 leave days each in the past year |
| Appointments | ~43,000 over 12 months + ~1,000 in the coming week; ~11 % no-shows (more for online bookings and before 11:00), ~2 % cancelled |
| Patterns | Monday +35 %, Saturday +15 %, day after a holiday +50 %, monsoon (Jul–Sep) +25 %, winter +15 %, Apr–May −15 %; peaks 10:00–12:30 and 17:00–19:30; fevers and infections in the monsoon |
| Clinical | consultation for every completed visit (vitals, ICD-10 diagnosis, ~25 % with a second one), prescriptions on ~92 % (1–4 medicines), lab tests on ~30 % |
| Billing | invoice per completed visit and per finished admission; ~3 % unpaid, ~8 % part-paid; payments ~55 % UPI, 30 % cash, 12 % card, 3 % insurance; lab prices rose ~10 % half-way through the year (older orders keep the old `price_at_order`) |
| In-patient | 2 wards (8 general beds, 4 private rooms) per clinic, past stays of 1–6 days, 3 patients in bed now |

## Files
| File | What it is |
|---|---|
| `icd_codes.csv` | 179 common OPD ICD-10 codes with WHO titles and a chapter label |
| `medicines.csv` | 232 common Indian brands with generic name, form and strength |
| `history.sql` | Set-based SQL that generates one clinic's year (run by `app/scripts/seed.ts`; header comments explain each step) |
