# OPDesk

**A clinic management and analytics platform for small clinics and nursing homes.**
Patients, appointments, a live token queue, consultations and prescriptions, lab orders, beds, billing, and an owner dashboard where you can ask questions about your clinic in plain English.

> Built as a DBMS project: a PostgreSQL-first design with about 28 normalized tables, views, triggers, stored procedures, Row-Level Security for multi-tenancy, and a concurrency-safe booking engine.

_Status: in development. See [plan/PROGRESS.md](plan/PROGRESS.md)._

## Features (planned)
- **Multi-clinic (multi-tenant):** each clinic's data is isolated by PostgreSQL Row-Level Security
- **Four roles:** owner/admin, receptionist, doctor, patient
- **Booking engine:** an exclusion constraint plus a stored procedure make double-booking impossible, even with simultaneous requests
- **Live token queue:** Postgres `LISTEN/NOTIFY` → Server-Sent Events → a TV board in the waiting room
- **Consultations:** vitals, ICD-10 diagnoses, prescription builder, lab orders
- **Beds and admissions:** ward map, admit/discharge, auto-billing of bed days
- **Billing:** auto-totalled invoices (triggers), partial payments, PDF invoices
- **Analytics:** revenue, no-show rate, peak hours, doctor load and bed occupancy, all from SQL views
- **Ask your data:** natural language → SQL on a read-only role over privacy-safe views
- **Audit log:** a trigger-based history of who changed what
- **"Under the hood" page:** live demos of normalization, transactions, concurrency, indexes and RLS

## Tech
PostgreSQL 17 · Node.js + Express 5 + TypeScript (raw SQL via `pg`) · Next.js + Tailwind CSS v4 · Motion · Recharts · Claude API

## Run locally
See [START-HERE.md](START-HERE.md).

## Project docs
[Architecture](docs/ARCHITECTURE.md) · [Data model and ER diagram](docs/DATA-MODEL.md) · [Normalization](docs/NORMALIZATION.md) · [DBMS concept coverage](docs/DBMS-COVERAGE.md) · [API contract](contracts/API.md) · [Security](docs/SECURITY.md)
