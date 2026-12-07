// Analytics: contracts/API.md "Analytics" (T2.10): seven JSON reports and the CSV export, owner and admin only.
//
// Clinic A gets a small fixture whose answers were worked out by hand (table below); clinic B gets a different
// one, so every number also proves isolation. Everything is inserted directly as the app role in the clinic's
// context (doctors, departments and sign-up go through the API). Dates are fixed in 2025 so the answers do not
// move with the clock; only "as of now" reports (outstanding, beds) and the default period use today's date,
// and those expectations are built from the clinic's own "today" in plain JS date arithmetic.
//
// PERIOD P = 2025-03-03 (Mon) .. 2025-03-09 (Sun), 7 days.  PREVIOUS Q = 2025-02-24 (Mon) .. 2025-03-02 (Sun).
// Clinic timezone Asia/Kolkata (UTC+05:30). Alpha = Dr. Alpha (dept Medicine), Beta = Dr. Beta (dept Paediatrics).
//
// ---- Visits, clinic A (status; times are IST) -------------------------------------------------------------
//  id  doctor date        slot   status     in     called done   notes
//  a1  Alpha  Mon 03-03   09:00  completed  08:50  09:00  09:20  wait 10, consult 20
//  a2  Alpha  Mon 03-03   09:15  no_show
//  a3  Alpha  Tue 03-04   10:00  completed  09:40  10:00  10:10  wait 20, consult 10
//  a4  Alpha  Tue 03-04   10:15  cancelled                       (counts nowhere except "not booked")
//  a5  Alpha  Wed 03-05   00:30  no_show                         slot_start = 03-04 19:00Z: UTC weekday would be Tue 19
//  a6  Alpha  Sun 03-09   11:00  booked                          booked only
//  b1  Beta   Mon 03-03   09:00  completed
//  b2  Beta   Mon 03-03   09:15  completed
//  b3  Beta   Thu 03-06   14:00  no_show
//  b4  Beta   Thu 03-06   14:30  completed
//  b5  Beta   Sat 03-08   09:00  cancelled
//  p1,p2 Alpha Tue 02-25 09:00/09:15 completed; p3 Alpha Wed 02-26 10:00 no_show; p4 Beta Sun 03-02 10:00 completed  (previous)
//  o1  Alpha  Mon 03-10  completed (after P);  o2 Alpha Sun 02-23 completed (before Q)                              (outside)
//
// ---- Expected answers, clinic A ---------------------------------------------------------------------------
//  kpis (all)        revenue 1700.00 | revenuePrev 250.00 | visits 5 (a1 a3 b1 b2 b4) | visitsPrev 3 (p1 p2 p4)
//                    noShowRate 37.5 = 3/(3+5) (a2 a5 b3) | noShowRatePrev 25.0 = 1/(1+3) | avgWait 15 = (10+20)/2
//                    bedOccupancy 60.0 = 3 occupied / 5 active beds
//  kpis doctor=Alpha visits 2 | prev 2 | noShowRate 50.0 (2/4) | prev 33.3 (1/3) | wait 15 | revenue and beds unchanged
//  kpis doctor=Beta  visits 3 | prev 1 | noShowRate 25.0 (1/4) | prev 0.0 (0/1) | wait null (nobody was called)
//  doctor-load       Beta  booked 4 completed 3 noShows 1 consult null wait null   (most completed first)
//                    Alpha booked 5 completed 2 noShows 2 consult 15 (20,10) wait 15 (10,20)
//  heatmap (IST)     (Mon,9) 4 visits 1 no-show 25.0 | (Tue,10) 1/0 0.0 | (Wed,0) 1/1 100.0 | (Thu,14) 2/1 50.0
//  diagnoses         Y91.1 = 3 (a1 a3 b4) rank 1 | Y91.2 = 2 (a1 b1) rank 2 | Y91.3 = 2 (b1 b2) rank 2 | Y91.4 = 1 (b4) rank 4
//                    (consultations of p1 and o1 also carry Y91.4 / Y91.1: they are outside P and must not count)
//
// ---- Money, clinic A ---------------------------------------------------------------------------------------
//  invoice  total  issued (IST)     payments (IST)
//  inv1     1000   03-03 10:00      300 @ 03-03 10:30, 300 @ 03-03 18:00, 400 @ 03-04 00:15 (= 03-03 18:45Z: UTC day is wrong)
//  inv2      500   03-05 09:00      500 @ 03-05 09:30
//  inv3      800   03-06 12:00      200 @ 03-06 12:30, 100 @ 03-11 10:00 (after P)       -> partially_paid, due 500.00
//  inv4      250   02-26 11:00      250 @ 02-26 11:30                                    (previous period)
//  inv5      120   02-20 10:00      120 @ 02-20 10:30                                    (before the previous period)
//  day      03-03          03-04         03-05         03-06         03-07..03-09
//  invoiced 1000.00        0.00          500.00        800.00        0.00
//  collected 600.00        400.00        500.00        200.00        0.00         -> revenue 1700.00 (inv1 is counted once)
//  previous (02-24..03-02): 02-26 invoiced 250.00 collected 250.00, the other six days 0.00/0.00
//
// ---- As of now, clinic A (today = clinic's today; "N days ago" at 12:00 IST) ---------------------------------
//  outstanding, oldest first: inv3 (500.00 partially_paid) | o1 40 days ago 300.00 issued, patient "=1+1"
//                             | o2 10 days ago 400 total, 100 paid -> 300.00 partially_paid | o3 3 days ago 90.00 issued
//                             (a draft, a void invoice and the paid invoices never appear)
//  o2's 100.00 payment is made now, so the DEFAULT period (last 30 days) has revenue 100.00
//  beds (by ward name): Empty Ward 0 beds | General Ward 3 active beds, 1 occupied (G-01), 1 discharged (G-02), 1 free (G-03),
//                       plus an inactive bed G-04 with an open admission that must not count -> 3/1/2 33.3
//                       | ICU Ward 2 beds both occupied -> 2/2/0 100.0
//
// ---- Clinic B (different numbers) -----------------------------------------------------------------------------
//  Dr. Gamma (Surgery): c1 Mon 03-03 09:00 completed (in 08:20, called 09:00, done 09:30), c2 09:15 completed (in 08:35,
//  called 09:15, done 09:40), c3 09:30 no_show. Diagnosis Y91.1 on c1 and c2. Invoice 7000.00 issued 03-03 14:00, paid
//  7000.00 @ 03-03 14:30. Outstanding: 70.00 issued 5 days ago. Ward "Surgical Ward" 1 bed, occupied.
//  kpis: revenue 7000.00, prev 0.00, visits 2, prev 0, noShowRate 33.3, prev null, wait 40, beds 100.0
//  doctor-load: Gamma booked 3 completed 2 noShows 1 consult 27.5 (30, 25) wait 40
//  heatmap: (Mon,9) 3 visits 1 no-show 33.3. diagnoses: Y91.1 count 2 rank 1.
import bcrypt from 'bcryptjs';
import request from 'supertest';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app/app.js';
import { closePools } from '../../app/db/pool.js';
import { SESSION_COOKIE } from '../../app/lib/session.js';
import { appClient, inClinic, ownerClient } from '../helpers/db.js';

const run = Date.now().toString(36);
const PASSWORD = 'Correct#Horse9';
const app = createApp();
const SLOW = 120_000;
let db: pg.Client;

interface Session { clinicId: string; userId: string; cookie: string; slug: string }
let A: Session;
let B: Session;
let adminA: Session;
let deskA: Session;
let patientA: Session;
let docLoginA: Session; // Alpha, logged in
let alpha = '';
let beta = '';
let gamma = '';
let deptMed = '';
let deptPaed = '';
let deptSurg = '';
let todayA = '';
let todayB = '';
const wardIds: Record<string, string> = {};
const titles: Record<string, string> = {};
const outstandingIds: Record<string, { id: string; no: string; mrn: string }> = {};
const P = { from: '2025-03-03', to: '2025-03-09' };
const PQ = `from=${P.from}&to=${P.to}`;

function cookieOf(res: request.Response): string {
  const c = ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((x) => x.startsWith(`${SESSION_COOKIE}=`));
  if (!c) throw new Error(`no cookie (status ${res.status})`);
  return c.split(';')[0]!;
}
async function signup(tag: string): Promise<Session> {
  const slug = `ana-${tag}-${run}`;
  const res = await request(app).post('/api/v1/auth/signup-clinic').send({
    clinic: { name: `Clinic ${tag}`, slug, city: 'Pune', state: 'Maharashtra' },
    owner: { fullName: `Owner ${tag}`, email: `owner@${tag}-ana-${run}.example.in`, password: PASSWORD },
  });
  if (res.status !== 201) throw new Error(`signup ${tag}: ${res.status} ${JSON.stringify(res.body)}`);
  return { clinicId: res.body.clinic.id, userId: res.body.user.id, cookie: cookieOf(res), slug };
}
async function login(o: Session, email: string): Promise<Session> {
  const res = await request(app).post('/api/v1/auth/login').send({ clinicSlug: o.slug, email, password: PASSWORD });
  return { clinicId: o.clinicId, userId: res.body.user.id, cookie: cookieOf(res), slug: o.slug };
}
async function userWithRole(o: Session, role: string, tag: string): Promise<Session> {
  const email = `${tag}@${o.clinicId}-ana-${run}.example.in`;
  const hash = await bcrypt.hash(PASSWORD, 4);
  await inClinic(db, o.clinicId, () =>
    db.query(`insert into users (clinic_id, email, password_hash, full_name, role) values ($1, $2, $3, 'Test User', $4)`,
      [o.clinicId, email, hash, role]));
  return login(o, email);
}
/** One GET; `s` undefined sends no cookie at all. */
const get = (s: Session | undefined, url: string): request.Test => {
  const r = request(app).get(`/api/v1${url}`);
  return s ? r.set('Cookie', s.cookie) : r;
};
const ok = async (s: Session, url: string) => {
  const res = await get(s, url);
  expect(res.status, `GET ${url}: ${res.status} ${res.text.slice(0, 300)}`).toBe(200);
  return res.body;
};
/** The database client does one thing at a time, so never Promise.all these. */
const rows = <T extends pg.QueryResultRow>(o: Session, text: string, params: unknown[] = []) =>
  inClinic(db, o.clinicId, async () => (await db.query<T>(text, params)).rows);
const q = (o: Session, text: string, params: unknown[] = []) => inClinic(db, o.clinicId, () => db.query(text, params));

// ---- dates ---------------------------------------------------------------------------------------
const ist = (date: string, hhmm: string) => `${date}T${hhmm}:00+05:30`;
function shift(date: string, days: number): string {
  const t = new Date(`${date}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + days);
  return t.toISOString().slice(0, 10);
}
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
const todayOf = async (o: Session) =>
  (await rows<{ d: string }>(o, `select (now() at time zone timezone)::date::text as d from clinics`))[0]!.d;

// ---- fixture builders ----------------------------------------------------------------------------
let docSeq = 0;
async function makeDoctor(o: Session, dept: string, fullName: string): Promise<{ id: string; email: string }> {
  const tag = `d${++docSeq}`;
  const email = `${tag}.${o.clinicId}@${run}.example.in`;
  const res = await request(app).post('/api/v1/doctors').set('Cookie', o.cookie).send({
    fullName, email, password: PASSWORD, departmentId: dept, medicalRegNo: `MMC-${o.clinicId}-${tag}-${run}`,
    qualification: 'MBBS', consultationFee: '500', slotMinutes: 15,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { id: res.body.id, email };
}
async function makeDept(o: Session, name: string): Promise<string> {
  const res = await request(app).post('/api/v1/departments').set('Cookie', o.cookie).send({ name });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.id;
}
async function makePatient(o: Session, fullName: string): Promise<{ id: string; mrn: string }> {
  return (await rows<{ id: string; mrn: string }>(o,
    `insert into patients (clinic_id, full_name, gender, date_of_birth, phone)
     values ($1, $2, 'female', '1990-01-01', '9822012345') returning id::text, mrn`, [o.clinicId, fullName]))[0]!;
}
interface Times { inAt?: string; called?: string; done?: string }
const tokens = new Map<string, number>();
/** A visit of `doctor` on `date` at `hhmm` IST (15 minutes). Tokens count up per doctor and date. */
async function visit(o: Session, doctor: string, patient: string, date: string, hhmm: string, status: string, t: Times = {}): Promise<string> {
  const key = `${doctor}|${date}`;
  const token = (tokens.get(key) ?? 0) + 1;
  tokens.set(key, token);
  const start = ist(date, hhmm);
  const at = (x: string | undefined) => (x ? ist(date, x) : null);
  return (await rows<{ id: string }>(o,
    `insert into appointments (clinic_id, patient_id, doctor_id, slot_start, slot_end, visit_date, token_no, status, source,
                               checked_in_at, called_at, completed_at)
     values ($1, $2, $3, $4::timestamptz, $4::timestamptz + interval '15 minutes', $5, $6, $7::appointment_status, 'walk_in', $8, $9, $10)
     returning id::text`,
    [o.clinicId, patient, doctor, start, date, token, status, at(t.inAt), at(t.called), at(t.done)]))[0]!.id;
}
async function consult(o: Session, appointmentId: string, codes: string[]): Promise<void> {
  const cid = (await rows<{ id: string }>(o,
    `insert into consultations (clinic_id, appointment_id, chief_complaint) values ($1, $2, 'Cough and fever') returning id::text`,
    [o.clinicId, appointmentId]))[0]!.id;
  for (const [i, code] of codes.entries()) {
    await q(o, `insert into consultation_diagnoses (consultation_id, icd_code, clinic_id, is_primary) values ($1, $2, $3, $4)`,
      [cid, code, o.clinicId, i === 0]);
  }
}
/** An invoice with one line of `total`, taken to `status`. Lines go in while it is a draft, as in production. */
async function invoice(o: Session, patient: string, total: string, status: string, issuedIso: string | null): Promise<string> {
  const id = (await rows<{ id: string }>(o,
    `insert into invoices (clinic_id, patient_id, status) values ($1, $2, 'draft') returning id::text`, [o.clinicId, patient]))[0]!.id;
  await q(o, `insert into invoice_items (invoice_id, line_no, clinic_id, item_type, description, quantity, unit_price)
              values ($1, 1, $2, 'other', 'Charge', 1, $3)`, [id, o.clinicId, total]);
  if (status !== 'draft') {
    await q(o, `update invoices set status = $2::invoice_status, issued_at = $3::timestamptz where id = $1`, [id, status === 'void' ? 'void' : 'issued', issuedIso]);
  }
  return id;
}
async function payment(o: Session, invoiceId: string, amount: string, paidIso: string | null): Promise<void> {
  await q(o, `insert into payments (clinic_id, invoice_id, amount, method, paid_at, received_by)
              values ($1, $2, $3, 'cash', coalesce($4::timestamptz, now()), $5)`, [o.clinicId, invoiceId, amount, paidIso, o.userId]);
}
async function ward(o: Session, name: string, type: string, beds: [code: string, active: boolean][]): Promise<Record<string, string>> {
  wardIds[`${o.clinicId}:${name}`] = (await rows<{ id: string }>(o,
    `insert into wards (clinic_id, name, ward_type, daily_rate) values ($1, $2, $3::ward_type, 1000) returning id::text`,
    [o.clinicId, name, type]))[0]!.id;
  const out: Record<string, string> = {};
  for (const [code, active] of beds) {
    out[code] = (await rows<{ id: string }>(o,
      `insert into beds (clinic_id, ward_id, bed_code, is_active) values ($1, $2, $3, $4) returning id::text`,
      [o.clinicId, wardIds[`${o.clinicId}:${name}`], code, active]))[0]!.id;
  }
  return out;
}
async function admit(o: Session, patient: string, bed: string, doctor: string, from: string, to: string | null): Promise<void> {
  await q(o, `insert into admissions (clinic_id, patient_id, bed_id, admitting_doctor_id, admitted_at, discharged_at)
              values ($1, $2, $3, $4, $5::timestamptz, $6::timestamptz)`, [o.clinicId, patient, bed, doctor, from, to]);
}

beforeAll(async () => {
  db = await appClient();
  A = await signup('a');
  B = await signup('b');
  adminA = await userWithRole(A, 'admin', 'admin');
  deskA = await userWithRole(A, 'receptionist', 'desk');
  patientA = await userWithRole(A, 'patient', 'pat');
  deptMed = await makeDept(A, 'Medicine');
  deptPaed = await makeDept(A, 'Paediatrics');
  deptSurg = await makeDept(B, 'Surgery');
  const dA = await makeDoctor(A, deptMed, 'Dr. Alpha');
  const dB = await makeDoctor(A, deptPaed, 'Dr. Beta');
  const dG = await makeDoctor(B, deptSurg, 'Dr. Gamma');
  alpha = dA.id; beta = dB.id; gamma = dG.id;
  docLoginA = await login(A, dA.email);
  todayA = await todayOf(A);
  todayB = await todayOf(B);

  // ICD codes are a global catalog: the owner loads them. Titles are read back (another file may have inserted the code).
  const owner = await ownerClient();
  try {
    for (const n of [1, 2, 3, 4]) {
      await owner.query(`insert into icd_codes (code, title, chapter) values ($1, $2, 'Test') on conflict do nothing`, [`Y91.${n}`, `Analytics test diagnosis ${n}`]);
    }
    for (const r of (await owner.query<{ code: string; title: string }>(`select code, title from icd_codes where code like 'Y91.%'`)).rows) titles[r.code] = r.title;
  } finally {
    await owner.end();
  }

  // ---- clinic A visits ----
  const pat = await makePatient(A, 'Visit Patient');
  const v = (d: string, date: string, hhmm: string, status: string, t?: Times) => visit(A, d, pat.id, date, hhmm, status, t);
  const a1 = await v(alpha, '2025-03-03', '09:00', 'completed', { inAt: '08:50', called: '09:00', done: '09:20' });
  await v(alpha, '2025-03-03', '09:15', 'no_show');
  const a3 = await v(alpha, '2025-03-04', '10:00', 'completed', { inAt: '09:40', called: '10:00', done: '10:10' });
  await v(alpha, '2025-03-04', '10:15', 'cancelled');
  await v(alpha, '2025-03-05', '00:30', 'no_show');
  await v(alpha, '2025-03-09', '11:00', 'booked');
  const b1 = await v(beta, '2025-03-03', '09:00', 'completed');
  const b2 = await v(beta, '2025-03-03', '09:15', 'completed');
  await v(beta, '2025-03-06', '14:00', 'no_show');
  const b4 = await v(beta, '2025-03-06', '14:30', 'completed');
  await v(beta, '2025-03-08', '09:00', 'cancelled');
  const p1 = await v(alpha, '2025-02-25', '09:00', 'completed');
  await v(alpha, '2025-02-25', '09:15', 'completed');
  await v(alpha, '2025-02-26', '10:00', 'no_show');
  await v(beta, '2025-03-02', '10:00', 'completed');
  const o1 = await v(alpha, '2025-03-10', '09:00', 'completed');
  await v(alpha, '2025-02-23', '09:00', 'completed');
  await consult(A, a1, ['Y91.1', 'Y91.2']);
  await consult(A, a3, ['Y91.1']);
  await consult(A, b1, ['Y91.3', 'Y91.2']);
  await consult(A, b2, ['Y91.3']);
  await consult(A, b4, ['Y91.4', 'Y91.1']);
  await consult(A, p1, ['Y91.4', 'Y91.1']); // previous period
  await consult(A, o1, ['Y91.4']); // after the period

  // ---- clinic A money ----
  const inv1 = await invoice(A, pat.id, '1000.00', 'issued', ist('2025-03-03', '10:00'));
  await payment(A, inv1, '300.00', ist('2025-03-03', '10:30'));
  await payment(A, inv1, '300.00', ist('2025-03-03', '18:00'));
  await payment(A, inv1, '400.00', ist('2025-03-04', '00:15'));
  const inv2 = await invoice(A, pat.id, '500.00', 'issued', ist('2025-03-05', '09:00'));
  await payment(A, inv2, '500.00', ist('2025-03-05', '09:30'));
  const comma = await makePatient(A, 'Sharma, "Raj" Kumar');
  const inv3 = await invoice(A, comma.id, '800.00', 'issued', ist('2025-03-06', '12:00'));
  await payment(A, inv3, '200.00', ist('2025-03-06', '12:30'));
  await payment(A, inv3, '100.00', ist('2025-03-11', '10:00'));
  const inv4 = await invoice(A, pat.id, '250.00', 'issued', ist('2025-02-26', '11:00'));
  await payment(A, inv4, '250.00', ist('2025-02-26', '11:30'));
  const inv5 = await invoice(A, pat.id, '120.00', 'issued', ist('2025-02-20', '10:00'));
  await payment(A, inv5, '120.00', ist('2025-02-20', '10:30'));
  const formula = await makePatient(A, '=1+1');
  const plain2 = await makePatient(A, 'Plain Patient Two');
  const plain3 = await makePatient(A, 'Plain Patient Three');
  const ago = (n: number) => ist(shift(todayA, -n), '12:00');
  const o1inv = await invoice(A, formula.id, '300.00', 'issued', ago(40));
  const o2inv = await invoice(A, plain2.id, '400.00', 'issued', ago(10));
  await payment(A, o2inv, '100.00', null); // now
  const o3inv = await invoice(A, plain3.id, '90.00', 'issued', ago(3));
  await invoice(A, pat.id, '60.00', 'draft', null);
  await invoice(A, pat.id, '45.00', 'void', ago(20));
  for (const [k, id, p] of [['inv3', inv3, comma], ['o1', o1inv, formula], ['o2', o2inv, plain2], ['o3', o3inv, plain3]] as const) {
    const r = (await rows<{ invoice_no: string }>(A, `select invoice_no from invoices where id = $1`, [id]))[0]!;
    outstandingIds[k] = { id, no: r.invoice_no, mrn: p.mrn };
  }

  // ---- clinic A beds ----
  await ward(A, 'Empty Ward', 'general', []);
  const g = await ward(A, 'General Ward', 'general', [['G-01', true], ['G-02', true], ['G-03', true], ['G-04', false]]);
  const icu = await ward(A, 'ICU Ward', 'icu', [['I-01', true], ['I-02', true]]);
  const adm = async (name: string, bed: string, open: boolean) => admit(A, (await makePatient(A, name)).id, bed, alpha,
    '2025-02-01T10:00:00+05:30', open ? null : '2025-02-03T10:00:00+05:30');
  await adm('Bed Patient 1', g['G-01']!, true);
  await adm('Bed Patient 2', g['G-02']!, false);
  await adm('Bed Patient 3', g['G-04']!, true);
  await adm('Bed Patient 4', icu['I-01']!, true);
  await adm('Bed Patient 5', icu['I-02']!, true);

  // ---- clinic B ----
  const bp = await makePatient(B, 'B Visit Patient');
  const c1 = await visit(B, gamma, bp.id, '2025-03-03', '09:00', 'completed', { inAt: '08:20', called: '09:00', done: '09:30' });
  const c2 = await visit(B, gamma, bp.id, '2025-03-03', '09:15', 'completed', { inAt: '08:35', called: '09:15', done: '09:40' });
  await visit(B, gamma, bp.id, '2025-03-03', '09:30', 'no_show');
  await consult(B, c1, ['Y91.1']);
  await consult(B, c2, ['Y91.1']);
  const binv = await invoice(B, bp.id, '7000.00', 'issued', ist('2025-03-03', '14:00'));
  await payment(B, binv, '7000.00', ist('2025-03-03', '14:30'));
  const bo = await invoice(B, bp.id, '70.00', 'issued', ist(shift(todayB, -5), '12:00'));
  outstandingIds['b'] = { id: bo, no: (await rows<{ invoice_no: string }>(B, `select invoice_no from invoices where id = $1`, [bo]))[0]!.invoice_no, mrn: bp.mrn };
  const sb = await ward(B, 'Surgical Ward', 'private', [['S-01', true]]);
  await admit(B, bp.id, sb['S-01']!, gamma, '2025-03-01T10:00:00+05:30', null);
}, SLOW);

afterAll(async () => {
  await db.end();
  await closePools();
});

const ENDPOINTS = ['kpis', 'revenue-trend', 'doctor-load', 'no-show-heatmap', 'top-diagnoses', 'bed-occupancy', 'outstanding'] as const;
const expectedDiagnoses = [
  { icdCode: 'Y91.1', count: 3, rank: 1 },
  { icdCode: 'Y91.2', count: 2, rank: 2 },
  { icdCode: 'Y91.3', count: 2, rank: 2 },
  { icdCode: 'Y91.4', count: 1, rank: 4 },
];
const diag = (rowsIn: { icdCode: string; count: number; rank: number }[]) =>
  rowsIn.map((r) => ({ icdCode: r.icdCode, title: titles[r.icdCode], count: r.count, rank: r.rank }));

// =============================================================================================
describe('GET /analytics/kpis', () => {
  it('returns the hand-computed numbers for the period and the previous period', async () => {
    const body = await ok(A, `/analytics/kpis?${PQ}`);
    expect(body).toEqual({
      period: { from: '2025-03-03', to: '2025-03-09' },
      previous: { from: '2025-02-24', to: '2025-03-02' },
      revenue: '1700.00',
      revenuePrev: '250.00',
      visits: 5,
      visitsPrev: 3,
      noShowRate: 37.5,
      noShowRatePrev: 25,
      avgWaitMinutes: 15,
      bedOccupancy: 60,
    });
    expect(typeof body.revenue).toBe('string');
  });

  it('does not count an invoice with three payments three times (revenue = sum of payments by day)', async () => {
    const body = await ok(A, `/analytics/kpis?from=2025-03-03&to=2025-03-04`);
    expect(body.revenue).toBe('1000.00'); // 300 + 300 + 400, not 3 x 1000 and not 1000 x anything else
    expect(body.period).toEqual({ from: '2025-03-03', to: '2025-03-04' });
    expect(body.previous).toEqual({ from: '2025-03-01', to: '2025-03-02' });
  });

  it('puts a payment at 00:15 IST on the IST day, not the UTC day, and excludes payments after the period', async () => {
    expect((await ok(A, `/analytics/kpis?from=2025-03-03&to=2025-03-03`)).revenue).toBe('600.00');
    expect((await ok(A, `/analytics/kpis?from=2025-03-04&to=2025-03-04`)).revenue).toBe('400.00');
    // inv3's 100.00 on 03-11 is outside P
    expect((await ok(A, `/analytics/kpis?from=2025-03-06&to=2025-03-10`)).revenue).toBe('200.00');
    // the payment before the previous period (inv5, 02-20) is in neither number
    expect((await ok(A, `/analytics/kpis?from=2025-02-20&to=2025-02-20`)).revenue).toBe('120.00');
  });

  it('uses the last 30 days ending today in the clinic timezone by default', async () => {
    const body = await ok(A, '/analytics/kpis');
    expect(body.period).toEqual({ from: shift(todayA, -29), to: todayA });
    expect(body.previous).toEqual({ from: shift(todayA, -59), to: shift(todayA, -30) });
    expect(body.revenue).toBe('100.00'); // only o2's payment, made now
    expect(body.visits).toBe(0);
    expect(body.noShowRate).toBeNull(); // nothing to divide
    expect(body.avgWaitMinutes).toBeNull();
  });

  it('narrows visits, rates and wait by doctor but not revenue or beds', async () => {
    const al = await ok(A, `/analytics/kpis?${PQ}&doctorId=${alpha}`);
    expect(al).toMatchObject({ visits: 2, visitsPrev: 2, noShowRate: 50, noShowRatePrev: 33.3, avgWaitMinutes: 15, revenue: '1700.00', revenuePrev: '250.00', bedOccupancy: 60 });
    const be = await ok(A, `/analytics/kpis?${PQ}&doctorId=${beta}`);
    expect(be).toMatchObject({ visits: 3, visitsPrev: 1, noShowRate: 25, noShowRatePrev: 0, avgWaitMinutes: null, revenue: '1700.00', revenuePrev: '250.00', bedOccupancy: 60 });
  });

  it('narrows by department the same way, and doctor + the other department gives nothing', async () => {
    expect(await ok(A, `/analytics/kpis?${PQ}&departmentId=${deptMed}`)).toMatchObject({ visits: 2, visitsPrev: 2, noShowRate: 50, avgWaitMinutes: 15, revenue: '1700.00' });
    expect(await ok(A, `/analytics/kpis?${PQ}&departmentId=${deptPaed}`)).toMatchObject({ visits: 3, visitsPrev: 1, noShowRate: 25, avgWaitMinutes: null, revenue: '1700.00' });
    expect(await ok(A, `/analytics/kpis?${PQ}&doctorId=${alpha}&departmentId=${deptPaed}`))
      .toMatchObject({ visits: 0, visitsPrev: 0, noShowRate: null, noShowRatePrev: null, avgWaitMinutes: null, revenue: '1700.00' });
  });

  it("another clinic's doctor or department id gives empty visits and never clinic B's numbers", async () => {
    for (const filter of [`doctorId=${gamma}`, `departmentId=${deptSurg}`]) {
      const body = await ok(A, `/analytics/kpis?${PQ}&${filter}`);
      expect(body).toMatchObject({ visits: 0, visitsPrev: 0, noShowRate: null, noShowRatePrev: null, avgWaitMinutes: null });
      expect(body.revenue, filter).toBe('1700.00'); // clinic A's money, not 7000.00 and not 8700.00
      expect(body.bedOccupancy).toBe(60);
    }
  });

  it("clinic B sees only its own numbers", async () => {
    expect(await ok(B, `/analytics/kpis?${PQ}`)).toEqual({
      period: { from: '2025-03-03', to: '2025-03-09' },
      previous: { from: '2025-02-24', to: '2025-03-02' },
      revenue: '7000.00', revenuePrev: '0.00', visits: 2, visitsPrev: 0,
      noShowRate: 33.3, noShowRatePrev: null, avgWaitMinutes: 40, bedOccupancy: 100,
    });
  });

  it('works for an admin', async () => {
    expect((await ok(adminA, `/analytics/kpis?${PQ}`)).visits).toBe(5);
  });
});

// =============================================================================================
describe('GET /analytics/revenue-trend', () => {
  const zero = { invoiced: '0.00', collected: '0.00' };
  it('has one point per day incl. zero days, and a previous series of the same length in the same order', async () => {
    const body = await ok(A, `/analytics/revenue-trend?${PQ}`);
    expect(Object.keys(body).sort()).toEqual(['points', 'previous']);
    expect(body.points).toEqual([
      { date: '2025-03-03', invoiced: '1000.00', collected: '600.00' },
      { date: '2025-03-04', invoiced: '0.00', collected: '400.00' },
      { date: '2025-03-05', invoiced: '500.00', collected: '500.00' },
      { date: '2025-03-06', invoiced: '800.00', collected: '200.00' },
      { date: '2025-03-07', ...zero },
      { date: '2025-03-08', ...zero },
      { date: '2025-03-09', ...zero },
    ]);
    expect(body.previous).toEqual([
      { date: '2025-02-24', ...zero },
      { date: '2025-02-25', ...zero },
      { date: '2025-02-26', invoiced: '250.00', collected: '250.00' },
      { date: '2025-02-27', ...zero },
      { date: '2025-02-28', ...zero },
      { date: '2025-03-01', ...zero },
      { date: '2025-03-02', ...zero },
    ]);
  });

  it('collected over the points equals the KPI revenue (one number, two endpoints)', async () => {
    const body = await ok(A, `/analytics/revenue-trend?${PQ}`);
    const cents = (body.points as { collected: string }[]).reduce((s, p) => s + Math.round(Number(p.collected) * 100), 0);
    expect(cents).toBe(170_000);
  });

  it('defaults to 30 daily points ending today, and accepts exactly 366 days', async () => {
    const d = await ok(A, '/analytics/revenue-trend');
    expect(d.points).toHaveLength(30);
    expect(d.previous).toHaveLength(30);
    expect(d.points[0].date).toBe(shift(todayA, -29));
    expect(d.points[29]).toEqual({ date: todayA, invoiced: '0.00', collected: '100.00' });
    const max = await ok(A, '/analytics/revenue-trend?from=2024-01-01&to=2024-12-31');
    expect(max.points).toHaveLength(366);
    expect(max.previous).toHaveLength(366);
  });

  it('ignores the doctor and department filters (revenue is clinic-wide) and shows only the signed-in clinic', async () => {
    const plain = await ok(A, `/analytics/revenue-trend?${PQ}`);
    expect(await ok(A, `/analytics/revenue-trend?${PQ}&doctorId=${alpha}`)).toEqual(plain);
    expect(await ok(A, `/analytics/revenue-trend?${PQ}&departmentId=${deptPaed}`)).toEqual(plain);
    expect(await ok(A, `/analytics/revenue-trend?${PQ}&doctorId=${gamma}`)).toEqual(plain);
    const b = await ok(B, `/analytics/revenue-trend?${PQ}`);
    expect(b.points[0]).toEqual({ date: '2025-03-03', invoiced: '7000.00', collected: '7000.00' });
    expect(b.points.slice(1).every((p: { invoiced: string; collected: string }) => p.invoiced === '0.00' && p.collected === '0.00')).toBe(true);
    expect(b.previous.every((p: { invoiced: string; collected: string }) => p.invoiced === '0.00' && p.collected === '0.00')).toBe(true);
  });
});

// =============================================================================================
describe('GET /analytics/doctor-load', () => {
  it('has one row per doctor, most completed first, with exact averages (not an average of averages)', async () => {
    const body = await ok(A, `/analytics/doctor-load?${PQ}`);
    expect(body).toEqual({
      rows: [
        { doctorId: beta, name: 'Dr. Beta', department: 'Paediatrics', booked: 4, completed: 3, noShows: 1, avgConsultMinutes: null, avgWaitMinutes: null },
        { doctorId: alpha, name: 'Dr. Alpha', department: 'Medicine', booked: 5, completed: 2, noShows: 2, avgConsultMinutes: 15, avgWaitMinutes: 15 },
      ],
    });
  });

  it('filters by doctor and by department; a foreign id gives no rows', async () => {
    const onlyAlpha = (await ok(A, `/analytics/doctor-load?${PQ}&doctorId=${alpha}`)).rows;
    expect(onlyAlpha.map((r: { doctorId: string }) => r.doctorId)).toEqual([alpha]);
    expect(onlyAlpha[0]).toMatchObject({ booked: 5, completed: 2, noShows: 2 });
    expect((await ok(A, `/analytics/doctor-load?${PQ}&departmentId=${deptPaed}`)).rows.map((r: { doctorId: string }) => r.doctorId)).toEqual([beta]);
    expect((await ok(A, `/analytics/doctor-load?${PQ}&doctorId=${alpha}&departmentId=${deptPaed}`)).rows).toEqual([]);
    expect((await ok(A, `/analytics/doctor-load?${PQ}&doctorId=${gamma}`)).rows).toEqual([]);
    expect((await ok(A, `/analytics/doctor-load?${PQ}&departmentId=${deptSurg}`)).rows).toEqual([]);
  });

  it('only counts visits dated in the period', async () => {
    const body = await ok(A, `/analytics/doctor-load?from=2025-03-10&to=2025-03-10`);
    expect(body.rows).toEqual([{ doctorId: alpha, name: 'Dr. Alpha', department: 'Medicine', booked: 1, completed: 1, noShows: 0, avgConsultMinutes: null, avgWaitMinutes: null }]);
    expect((await ok(A, `/analytics/doctor-load?from=2025-04-01&to=2025-04-30`)).rows).toEqual([]);
  });

  it("clinic B sees only its own doctor", async () => {
    expect(await ok(B, `/analytics/doctor-load?${PQ}`)).toEqual({
      rows: [{ doctorId: gamma, name: 'Dr. Gamma', department: 'Surgery', booked: 3, completed: 2, noShows: 1, avgConsultMinutes: 27.5, avgWaitMinutes: 40 }],
    });
  });
});

// =============================================================================================
describe('GET /analytics/no-show-heatmap', () => {
  it('groups by ISO weekday (1 = Monday) and hour in the clinic timezone, incl. a slot that crosses midnight UTC vs IST', async () => {
    const body = await ok(A, `/analytics/no-show-heatmap?${PQ}`);
    expect(body).toEqual({
      cells: [
        { weekday: 1, hour: 9, rate: 25, total: 4, noShows: 1 },
        { weekday: 2, hour: 10, rate: 0, total: 1, noShows: 0 },
        { weekday: 3, hour: 0, rate: 100, total: 1, noShows: 1 }, // a5: 00:30 IST Wednesday (Tuesday 19:00 in UTC)
        { weekday: 4, hour: 14, rate: 50, total: 2, noShows: 1 },
      ],
    });
  });

  it('counts only visits with a known outcome (booked and cancelled never appear)', async () => {
    const body = await ok(A, `/analytics/no-show-heatmap?${PQ}`);
    const total = (body.cells as { total: number }[]).reduce((s, c) => s + c.total, 0);
    expect(total).toBe(8); // 5 completed + 3 no-shows
    expect(body.cells.find((c: { weekday: number; hour: number }) => c.weekday === 7)).toBeUndefined(); // a6 is only booked
    expect(body.cells.find((c: { weekday: number; hour: number }) => c.weekday === 6)).toBeUndefined(); // b5 is cancelled
  });

  it('filters by doctor and department; a foreign id gives no cells', async () => {
    expect((await ok(A, `/analytics/no-show-heatmap?${PQ}&doctorId=${alpha}`)).cells).toEqual([
      { weekday: 1, hour: 9, rate: 50, total: 2, noShows: 1 },
      { weekday: 2, hour: 10, rate: 0, total: 1, noShows: 0 },
      { weekday: 3, hour: 0, rate: 100, total: 1, noShows: 1 },
    ]);
    expect((await ok(A, `/analytics/no-show-heatmap?${PQ}&departmentId=${deptPaed}`)).cells).toEqual([
      { weekday: 1, hour: 9, rate: 0, total: 2, noShows: 0 },
      { weekday: 4, hour: 14, rate: 50, total: 2, noShows: 1 },
    ]);
    expect((await ok(A, `/analytics/no-show-heatmap?${PQ}&doctorId=${gamma}`)).cells).toEqual([]);
    expect((await ok(A, `/analytics/no-show-heatmap?${PQ}&departmentId=${deptSurg}`)).cells).toEqual([]);
  });

  it('clinic B sees only its own cell', async () => {
    expect((await ok(B, `/analytics/no-show-heatmap?${PQ}`)).cells).toEqual([{ weekday: 1, hour: 9, rate: 33.3, total: 3, noShows: 1 }]);
  });
});

// =============================================================================================
describe('GET /analytics/top-diagnoses', () => {
  it('ranks by count with ties sharing a rank (1, 2, 2, 4) and ignores consultations outside the period', async () => {
    const body = await ok(A, `/analytics/top-diagnoses?${PQ}`);
    expect(body).toEqual({ rows: diag(expectedDiagnoses) });
  });

  it('filters by doctor and by department; a foreign id gives no rows', async () => {
    expect((await ok(A, `/analytics/top-diagnoses?${PQ}&doctorId=${alpha}`)).rows).toEqual(diag([
      { icdCode: 'Y91.1', count: 2, rank: 1 }, { icdCode: 'Y91.2', count: 1, rank: 2 },
    ]));
    const beta3 = diag([
      { icdCode: 'Y91.3', count: 2, rank: 1 }, { icdCode: 'Y91.1', count: 1, rank: 2 },
      { icdCode: 'Y91.2', count: 1, rank: 2 }, { icdCode: 'Y91.4', count: 1, rank: 2 },
    ]);
    // equal counts are ordered by code, so Y91.1 comes before Y91.2 and Y91.4
    expect((await ok(A, `/analytics/top-diagnoses?${PQ}&doctorId=${beta}`)).rows).toEqual(beta3);
    expect((await ok(A, `/analytics/top-diagnoses?${PQ}&departmentId=${deptPaed}`)).rows).toEqual(beta3);
    expect((await ok(A, `/analytics/top-diagnoses?${PQ}&doctorId=${gamma}`)).rows).toEqual([]);
    expect((await ok(A, `/analytics/top-diagnoses?${PQ}&departmentId=${deptSurg}`)).rows).toEqual([]);
  });

  it('counts the previous period on its own dates', async () => {
    expect((await ok(A, `/analytics/top-diagnoses?from=2025-02-24&to=2025-03-02`)).rows).toEqual(diag([
      { icdCode: 'Y91.1', count: 1, rank: 1 }, { icdCode: 'Y91.4', count: 1, rank: 1 },
    ]));
  });

  it("clinic B sees only its own diagnosis counts", async () => {
    expect((await ok(B, `/analytics/top-diagnoses?${PQ}`)).rows).toEqual(diag([{ icdCode: 'Y91.1', count: 2, rank: 1 }]));
  });
});

// =============================================================================================
describe('GET /analytics/bed-occupancy', () => {
  it('lists wards by name with beds, occupied, free and rate (inactive beds and discharged admissions do not count; no beds = null)', async () => {
    const body = await ok(A, '/analytics/bed-occupancy');
    expect(body).toEqual({
      wards: [
        { wardId: wardIds[`${A.clinicId}:Empty Ward`], name: 'Empty Ward', wardType: 'general', beds: 0, occupied: 0, free: 0, rate: null },
        { wardId: wardIds[`${A.clinicId}:General Ward`], name: 'General Ward', wardType: 'general', beds: 3, occupied: 1, free: 2, rate: 33.3 },
        { wardId: wardIds[`${A.clinicId}:ICU Ward`], name: 'ICU Ward', wardType: 'icu', beds: 2, occupied: 2, free: 0, rate: 100 },
      ],
    });
  });

  it('ignores the period and every filter', async () => {
    const plain = await ok(A, '/analytics/bed-occupancy');
    expect(await ok(A, `/analytics/bed-occupancy?from=2020-01-01&to=2020-01-31&doctorId=${alpha}&departmentId=${deptPaed}`)).toEqual(plain);
    expect(await ok(A, `/analytics/bed-occupancy?doctorId=${gamma}`)).toEqual(plain);
  });

  it("clinic B sees only its own ward", async () => {
    expect(await ok(B, '/analytics/bed-occupancy')).toEqual({
      wards: [{ wardId: wardIds[`${B.clinicId}:Surgical Ward`], name: 'Surgical Ward', wardType: 'private', beds: 1, occupied: 1, free: 0, rate: 100 }],
    });
  });
});

// =============================================================================================
describe('GET /analytics/outstanding', () => {
  const o = outstandingIds;
  it('lists issued and partly paid invoices with money due, oldest first, with whole days since issue', async () => {
    const body = await ok(A, '/analytics/outstanding');
    expect(body).toEqual({
      rows: [
        { invoiceId: o.inv3!.id, invoiceNo: o.inv3!.no, patientName: 'Sharma, "Raj" Kumar', mrn: o.inv3!.mrn, status: 'partially_paid', due: '500.00', daysOverdue: daysBetween('2025-03-06', todayA) },
        { invoiceId: o.o1!.id, invoiceNo: o.o1!.no, patientName: '=1+1', mrn: o.o1!.mrn, status: 'issued', due: '300.00', daysOverdue: 40 },
        { invoiceId: o.o2!.id, invoiceNo: o.o2!.no, patientName: 'Plain Patient Two', mrn: o.o2!.mrn, status: 'partially_paid', due: '300.00', daysOverdue: 10 },
        { invoiceId: o.o3!.id, invoiceNo: o.o3!.no, patientName: 'Plain Patient Three', mrn: o.o3!.mrn, status: 'issued', due: '90.00', daysOverdue: 3 },
      ],
    });
    expect(body.rows).toHaveLength(4); // paid, draft and void invoices are absent
  });

  it('ignores the period and every filter', async () => {
    const plain = await ok(A, '/analytics/outstanding');
    expect(await ok(A, `/analytics/outstanding?from=2020-01-01&to=2020-01-31&doctorId=${alpha}&departmentId=${deptPaed}`)).toEqual(plain);
    expect(await ok(A, `/analytics/outstanding?doctorId=${gamma}`)).toEqual(plain);
  });

  it("clinic B sees only its own unpaid invoice", async () => {
    expect(await ok(B, '/analytics/outstanding')).toEqual({
      rows: [{ invoiceId: o.b!.id, invoiceNo: o.b!.no, patientName: 'B Visit Patient', mrn: o.b!.mrn, status: 'issued', due: '70.00', daysOverdue: 5 }],
    });
  });
});

// =============================================================================================
describe('validation (400 invalid)', () => {
  const bad: [string, string, string][] = [
    ['to before from', 'from=2025-03-10&to=2025-03-01', 'to'],
    ['more than 366 days', 'from=2024-01-01&to=2025-01-01', 'from'],
    ['date in the wrong format', 'from=2025-3-1', 'from'],
    ['date that does not exist', 'to=2025-02-30', 'to'],
    ['date that is not a date', 'from=yesterday', 'from'],
    ['doctor id that is not an id', 'doctorId=abc', 'doctorId'],
    ['doctor id 0', 'doctorId=0', 'doctorId'],
    ['negative department id', 'departmentId=-1', 'departmentId'],
    ['department id with trailing text', 'departmentId=12x', 'departmentId'],
  ];
  for (const endpoint of ENDPOINTS) {
    it.each(bad)(`${endpoint}: %s`, async (_name, qs, field) => {
      const res = await get(A, `/analytics/${endpoint}?${qs}`);
      expect(res.status, res.text).toBe(400);
      expect(res.body.error.code).toBe('invalid');
      expect(Object.keys(res.body.error.fields)).toContain(field);
    });
  }
  it('the 366-day limit is inclusive: 366 days pass, 367 do not', async () => {
    expect((await get(A, '/analytics/kpis?from=2024-01-01&to=2024-12-31')).status).toBe(200);
    expect((await get(A, '/analytics/kpis?from=2024-01-01&to=2025-01-01')).status).toBe(400);
  });
  it('one day (from = to) is valid', async () => {
    expect((await ok(A, '/analytics/kpis?from=2025-03-03&to=2025-03-03')).period).toEqual({ from: '2025-03-03', to: '2025-03-03' });
  });
});

// =============================================================================================
describe('auth and roles', () => {
  const urls = [...ENDPOINTS.map((e) => `/analytics/${e}`), '/analytics/export.csv?report=revenue'];
  it.each(urls)('%s: no cookie is 401', async (url) => {
    const res = await get(undefined, url);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('unauthenticated');
  });
  for (const [label, who] of [['receptionist', () => deskA], ['doctor', () => docLoginA], ['patient', () => patientA]] as const) {
    it.each(urls)(`%s: ${label} is 403`, async (url) => {
      const res = await get(who(), url);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('forbidden');
      expect(JSON.stringify(res.body)).not.toMatch(/revenue|visits/);
    });
  }
  it('a role is checked before the query, so a forbidden role with bad parameters still gets 403', async () => {
    expect((await get(deskA, '/analytics/kpis?from=garbage')).status).toBe(403);
  });
  it('owner and admin both get 200 on every report', async () => {
    for (const s of [A, adminA]) for (const url of urls) expect((await get(s, url)).status, url).toBe(200);
  });
});

// =============================================================================================
/** RFC 4180 reader: quoted cells, doubled quotes, CRLF. */
function parseCsv(text: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\r' && text[i + 1] === '\n') { row.push(cell); out.push(row); row = []; cell = ''; i++; }
    else cell += ch;
  }
  if (cell !== '' || row.length > 0) { row.push(cell); out.push(row); }
  return out;
}
const csvOf = async (s: Session, qs: string) => {
  const res = await get(s, `/analytics/export.csv?${qs}`);
  expect(res.status, res.text.slice(0, 300)).toBe(200);
  return res;
};

describe('GET /analytics/export.csv', () => {
  it('revenue: header row, headers, and one row per day matching the JSON points', async () => {
    const res = await csvOf(A, `report=revenue&${PQ}`);
    expect(res.headers['content-type']).toMatch(/^text\/csv; charset=utf-8/);
    expect(res.headers['content-disposition']).toBe('attachment; filename="revenue-2025-03-03-2025-03-09.csv"');
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.text.endsWith('\r\n')).toBe(true);
    const table = parseCsv(res.text);
    expect(table[0]).toEqual(['date', 'invoiced', 'collected']);
    const json = (await ok(A, `/analytics/revenue-trend?${PQ}`)).points as { date: string; invoiced: string; collected: string }[];
    expect(table.slice(1)).toEqual(json.map((p) => [p.date, p.invoiced, p.collected]));
    expect(table).toHaveLength(8);
    expect(table[1]).toEqual(['2025-03-03', '1000.00', '600.00']);
  });

  it('doctor-load: rows match the JSON, nulls are empty cells, the doctor filter applies', async () => {
    const table = parseCsv((await csvOf(A, `report=doctor-load&${PQ}`)).text);
    expect(table[0]).toEqual(['doctorId', 'name', 'department', 'booked', 'completed', 'noShows', 'avgConsultMinutes', 'avgWaitMinutes']);
    expect(table.slice(1)).toEqual([
      [beta, 'Dr. Beta', 'Paediatrics', '4', '3', '1', '', ''],
      [alpha, 'Dr. Alpha', 'Medicine', '5', '2', '2', '15', '15'],
    ]);
    const only = parseCsv((await csvOf(A, `report=doctor-load&${PQ}&doctorId=${alpha}`)).text);
    expect(only).toHaveLength(2);
    expect(only[1]![0]).toBe(alpha);
    expect(parseCsv((await csvOf(A, `report=doctor-load&${PQ}&doctorId=${gamma}`)).text)).toHaveLength(1); // header only
  });

  it('diagnoses: rows match the JSON incl. ranks', async () => {
    const res = await csvOf(A, `report=diagnoses&${PQ}`);
    expect(res.headers['content-disposition']).toBe('attachment; filename="diagnoses-2025-03-03-2025-03-09.csv"');
    const table = parseCsv(res.text);
    expect(table[0]).toEqual(['icdCode', 'title', 'count', 'rank']);
    expect(table.slice(1)).toEqual(expectedDiagnoses.map((d) => [d.icdCode, titles[d.icdCode]!, String(d.count), String(d.rank)]));
  });

  it('outstanding: rows match the JSON; a name with a comma and a quote is quoted; a leading = gets a single quote', async () => {
    const res = await csvOf(A, 'report=outstanding');
    expect(res.headers['content-disposition']).toMatch(new RegExp(`^attachment; filename="outstanding-${shift(todayA, -29)}-${todayA}\\.csv"$`));
    // raw text: the exact quoting rules
    expect(res.text).toContain(',"Sharma, ""Raj"" Kumar",');
    expect(res.text).toContain(",'=1+1,"); // not quoted (no comma or quote), but neutralised
    expect(res.text).not.toContain(',=1+1,');
    // parsed text: the same rows as the JSON
    const json = (await ok(A, '/analytics/outstanding')).rows as Record<string, string | number>[];
    const table = parseCsv(res.text);
    expect(table[0]).toEqual(['invoiceId', 'invoiceNo', 'patientName', 'mrn', 'status', 'due', 'daysOverdue']);
    expect(table.slice(1)).toEqual(json.map((r) => {
      const name = r.patientName === '=1+1' ? "'=1+1" : (r.patientName as string);
      return [r.invoiceId, r.invoiceNo, name, r.mrn, r.status, r.due, String(r.daysOverdue)] as string[];
    }));
    expect(table[1]![2]).toBe('Sharma, "Raj" Kumar');
    expect(table[2]![2]).toBe("'=1+1");
  });

  it("clinic B's export contains none of clinic A's rows", async () => {
    const rev = await csvOf(B, `report=revenue&${PQ}`);
    expect(parseCsv(rev.text)[1]).toEqual(['2025-03-03', '7000.00', '7000.00']);
    const out = (await csvOf(B, 'report=outstanding')).text;
    expect(out).toContain(outstandingIds.b!.no);
    expect(out).not.toContain(outstandingIds.inv3!.no);
    expect(out).not.toContain('Sharma');
    expect((await csvOf(B, `report=doctor-load&${PQ}`)).text).not.toContain('Dr. Alpha');
  });

  it('an unknown or missing report is a JSON 400, and bad dates are a JSON 400 too (not a half-written CSV)', async () => {
    for (const qs of ['report=patients', 'report=', '', `report=revenue&from=2025-03-10&to=2025-03-01`, 'report=revenue&doctorId=abc']) {
      const res = await get(A, `/analytics/export.csv?${qs}`);
      expect(res.status, qs).toBe(400);
      expect(res.headers['content-type'], qs).toMatch(/json/);
      expect(res.body.error.code).toBe('invalid');
    }
    expect((await get(A, '/analytics/export.csv?report=revenue&from=2024-01-01&to=2025-01-01')).status).toBe(400);
  });
});

// =============================================================================================
describe('reads only', () => {
  it('calling every report changes no rows (payments, invoices, appointments are the same afterwards)', async () => {
    const snap = async () => (await rows<{ n: string }>(A, `
      select (select count(*) from payments)::text || '/' || (select count(*) from invoices)::text || '/' ||
             (select count(*) from appointments)::text || '/' || (select count(*) from admissions)::text || '/' ||
             (select coalesce(sum(amount), 0) from payments)::text as n`))[0]!.n;
    const before = await snap();
    for (const e of ENDPOINTS) await ok(A, `/analytics/${e}?${PQ}`);
    await csvOf(A, `report=revenue&${PQ}`);
    expect(await snap()).toBe(before);
  });
});
