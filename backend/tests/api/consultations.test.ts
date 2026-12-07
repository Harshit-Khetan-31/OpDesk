// Consultations, prescriptions, lab orders, completion with the OPD invoice, catalogs and the lab worklist:
// contracts/API.md "Consultations, prescriptions, lab" (T2.7). Clinics A and B sign up through the API.
// Visits are inserted directly as the app role with the status each test needs (booking refuses past slots and
// the call-in flow is covered by queue.test.ts); everything under test goes through HTTP, and the database is read
// back after each write. The global catalogs (icd_codes, medicines) are loaded as the OWNER (the app role may only
// read them); lab tests belong to a clinic and are inserted as the app role in the clinic's context.
import bcrypt from 'bcryptjs';
import request from 'supertest';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app/app.js';
import { closePools } from '../../app/db/pool.js';
import { SESSION_COOKIE } from '../../app/lib/session.js';
import { appClient, inClinic, ownerClient } from '../helpers/db.js';
import { insertAppointment } from '../helpers/fixtures.js';

const run = Date.now().toString(36);
const PASSWORD = 'Correct#Horse9';
const app = createApp();
let db: pg.Client;

interface Session { clinicId: string; userId: string; cookie: string; slug: string }
let A: Session; // owner of clinic A
let B: Session; // owner of clinic B
let deskA: Session;
let adminA: Session;
let patientLoginA: Session;
let deptA: string;
let deptB: string;
let todayA = '';
let docA: Doctor; // fee 500, logged in
let docA2: Doctor; // another doctor of clinic A, logged in
let docB: Doctor; // doctor of clinic B, logged in

const med: Record<string, string> = {}; // brand -> medicine id
const lab: Record<string, string> = {}; // clinic A test code -> id
const labB: Record<string, string> = {}; // clinic B test code -> id

function cookieOf(res: request.Response): string {
  const c = ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((x) => x.startsWith(`${SESSION_COOKIE}=`));
  if (!c) throw new Error(`no cookie (status ${res.status})`);
  return c.split(';')[0]!;
}
async function signup(tag: string): Promise<Session> {
  const slug = `cons-${tag}-${run}`;
  const res = await request(app).post('/api/v1/auth/signup-clinic').send({
    clinic: { name: `Clinic ${tag}`, slug, city: 'Pune', state: 'Maharashtra' },
    owner: { fullName: `Owner ${tag}`, email: `owner@${tag}-cons-${run}.example.in`, password: PASSWORD },
  });
  return { clinicId: res.body.clinic.id, userId: res.body.user.id, cookie: cookieOf(res), slug };
}
async function login(o: Session, email: string): Promise<Session> {
  const res = await request(app).post('/api/v1/auth/login').send({ clinicSlug: o.slug, email, password: PASSWORD });
  return { clinicId: o.clinicId, userId: res.body.user.id, cookie: cookieOf(res), slug: o.slug };
}
async function userWithRole(o: Session, role: string, tag: string): Promise<Session> {
  const email = `${tag}@${o.clinicId}-cons-${run}.example.in`;
  const hash = await bcrypt.hash(PASSWORD, 4);
  await inClinic(db, o.clinicId, () =>
    db.query(`insert into users (clinic_id, email, password_hash, full_name, role) values ($1, $2, $3, 'Test User', $4)`,
      [o.clinicId, email, hash, role]));
  return login(o, email);
}

type Verb = 'get' | 'put' | 'post' | 'patch';
/** One request; `s` undefined sends no cookie at all. */
function call(s: Session | undefined, verb: Verb, url: string, body?: object): request.Test {
  let r = request(app)[verb](`/api/v1${url}`);
  if (s) r = r.set('Cookie', s.cookie);
  return body === undefined ? r : r.send(body);
}
const as = (s: Session) => ({
  get: (url: string) => call(s, 'get', url),
  put: (url: string, body?: object) => call(s, 'put', url, body),
  post: (url: string, body?: object) => call(s, 'post', url, body),
  patch: (url: string, body?: object) => call(s, 'patch', url, body),
});
const expectStatus = (res: request.Response, status: number) =>
  expect(res.status, `got ${res.status} ${JSON.stringify(res.body)}`).toBe(status);

// ---- fixtures ---------------------------------------------------------------------------------
let docSeq = 0;
interface Doctor { id: string; fullName: string; email: string; session: Session }
async function makeDoctor(o: Session, dept: string): Promise<Doctor> {
  const tag = `c${++docSeq}`;
  const fullName = `Dr. Consult ${tag}`;
  const email = `${tag}.${o.clinicId}@${run}.example.in`;
  const res = await as(o).post('/doctors', {
    fullName, email, password: PASSWORD, departmentId: dept, medicalRegNo: `MMC-${o.clinicId}-${tag}-${run}`,
    qualification: 'MBBS', consultationFee: '500', slotMinutes: 15,
  });
  expect(res.status).toBe(201);
  return { id: res.body.id, fullName, email, session: await login(o, email) };
}
let phoneSeq = Number(Date.now() % 100_000_000);
const nextPhone = () => `7${String(++phoneSeq % 1_000_000_000).padStart(9, '0')}`;
let patSeq = 0;
interface Patient { id: string; fullName: string; mrn: string }
async function makePatient(o: Session, extra: object = {}): Promise<Patient> {
  const fullName = `Cons Patient ${++patSeq}`;
  const res = await as(o).post('/patients', { fullName, gender: 'male', dateOfBirth: '1988-03-02', phone: nextPhone(), ...extra });
  expect(res.status).toBe(201);
  return { id: res.body.id, fullName, mrn: res.body.mrn };
}
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** A 15-minute slot at `hh:mm` IST on `day` (distinct slots avoid the overlap exclusion constraint). */
const slot = (day: string, hh: number, mm: number) => {
  const s = new Date(`${day}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+05:30`);
  return { start: s.toISOString(), end: new Date(s.getTime() + 15 * 60_000).toISOString() };
};
/** Inserts a visit for `day` with the given token and status; returns its id. */
async function visit(o: Session, doctorId: string, patientId: string, day: string, token: number, status: string): Promise<string> {
  const { start, end } = slot(day, 9 + Math.floor(token / 4), (token % 4) * 15);
  return inClinic(db, o.clinicId, async () => {
    const id = await insertAppointment(db, o.clinicId, { patientId, doctorId, start, end, visitDate: day, tokenNo: token, status });
    if (status !== 'booked') await db.query('update appointments set checked_in_at = now() where id = $1', [id]);
    return id;
  });
}
/** Next free token of a doctor on today or the following days (40 tokens a day), so tests never collide. */
const used = new Map<string, number>();
function openVisit(o: Session, doc: Doctor, patient: Patient, status: string): Promise<string> {
  const n = used.get(doc.id) ?? 0;
  used.set(doc.id, n + 1);
  return visit(o, doc.id, patient.id, addDays(todayA, Math.floor(n / 40)), (n % 40) + 1, status);
}
interface Scenario { patient: Patient; appt: string; doc: Doctor }
async function scenario(status = 'in_consultation', doc: Doctor = docA, o: Session = A, extra: object = {}): Promise<Scenario> {
  const patient = await makePatient(o, extra);
  return { patient, appt: await openVisit(o, doc, patient, status), doc };
}

const CONSULT = { chiefComplaint: 'Cough and fever', diagnoses: [{ icdCode: 'R50.9', isPrimary: true }] };
const T_FEVER = 'Fever, unspecified';
const T_URI = 'Acute upper respiratory infection, unspecified';
const T_DM = 'Type 2 diabetes mellitus without complications';
const rxItem = (medicineId: string, over: object = {}) => ({ medicineId, dose: '1 tab', frequency: '1-0-1', durationDays: 5, timing: 'after_food', ...over });

/** The doctor of the scenario writes the consultation; returns the consultation id. */
async function startConsult(sc: Scenario, body: object = CONSULT): Promise<string> {
  const res = await as(sc.doc.session).put(`/consultations/by-appointment/${sc.appt}`, body);
  expectStatus(res, 200);
  return res.body.id;
}
const orderLab = (sc: Scenario, cid: string, ids: string[]) => as(sc.doc.session).post(`/consultations/${cid}/lab-orders`, { labTestIds: ids });

/** A consultation row inserted directly (for visits that are not open, where the API refuses to write). */
async function seedConsultation(o: Session, apptId: string, complaint: string, diags: [string, boolean][] = []): Promise<string> {
  return inClinic(db, o.clinicId, async () => {
    const id = (await db.query<{ id: string }>(
      `insert into consultations (clinic_id, appointment_id, chief_complaint) values ($1, $2, $3) returning id::text`,
      [o.clinicId, apptId, complaint])).rows[0]!.id;
    for (const [code, primary] of diags) {
      await db.query(`insert into consultation_diagnoses (clinic_id, consultation_id, icd_code, is_primary) values ($1, $2, $3, $4)`,
        [o.clinicId, id, code, primary]);
    }
    return id;
  });
}
let labSeq = 0;
async function addLabTest(o: Session, price: string, active = true): Promise<string> {
  return inClinic(db, o.clinicId, async () =>
    (await db.query<{ id: string }>(
      `insert into lab_tests (clinic_id, code, name, price, is_active) values ($1, $2, $3, $4, $5) returning id::text`,
      [o.clinicId, `PX${++labSeq}`, `Extra test ${labSeq}`, price, active])).rows[0]!.id);
}
/** Runs one read in a clinic's context. The shared client does one thing at a time, so never Promise.all these. */
const rows = <T extends pg.QueryResultRow>(o: Session, text: string, params: unknown[] = []) =>
  inClinic(db, o.clinicId, async () => (await db.query<T>(text, params)).rows);

/** Everything the consultation endpoints may write for one appointment, counted straight from the tables. */
async function snapshot(apptId: string) {
  return (await rows<{
    status: string; consultations: number; complaint: string | null; diagnoses: number; prescriptions: number;
    rx_items: number; lab_orders: number; lab_items: number; invoices: number;
  }>(A, `
    select a.status::text as status,
      (select count(*)::int from consultations c where c.appointment_id = a.id) as consultations,
      (select string_agg(c.chief_complaint, '|') from consultations c where c.appointment_id = a.id) as complaint,
      (select count(*)::int from consultation_diagnoses cd join consultations c on c.id = cd.consultation_id where c.appointment_id = a.id) as diagnoses,
      (select count(*)::int from prescriptions p join consultations c on c.id = p.consultation_id where c.appointment_id = a.id) as prescriptions,
      (select count(*)::int from prescription_items pi join prescriptions p on p.id = pi.prescription_id
         join consultations c on c.id = p.consultation_id where c.appointment_id = a.id) as rx_items,
      (select count(*)::int from lab_orders lo join consultations c on c.id = lo.consultation_id where c.appointment_id = a.id) as lab_orders,
      (select count(*)::int from lab_order_items i join lab_orders lo on lo.id = i.lab_order_id
         join consultations c on c.id = lo.consultation_id where c.appointment_id = a.id) as lab_items,
      (select count(*)::int from invoices i where i.appointment_id = a.id) as invoices
      from appointments a where a.id = $1`, [apptId]))[0]!;
}

beforeAll(async () => {
  db = await appClient();
  A = await signup('a');
  B = await signup('b');
  deskA = await userWithRole(A, 'receptionist', 'desk');
  adminA = await userWithRole(A, 'admin', 'admin');
  patientLoginA = await userWithRole(A, 'patient', 'pat-cons');
  deptA = (await as(A).post('/departments', { name: 'General Medicine' })).body.id;
  deptB = (await as(B).post('/departments', { name: 'General Medicine' })).body.id;
  todayA = await inClinic(db, A.clinicId, async () =>
    (await db.query<{ d: string }>('select (now() at time zone timezone)::date::text as d from clinics')).rows[0]!.d);
  docA = await makeDoctor(A, deptA);
  docA2 = await makeDoctor(A, deptA);
  docB = await makeDoctor(B, deptB);

  // Global catalogs: the owner loads them, the app role only reads (other test files insert the same rows: do nothing on conflict).
  const owner = await ownerClient();
  try {
    await owner.query(`
      insert into icd_codes (code, title, chapter) values
        ('J06.9', 'Acute upper respiratory infection, unspecified', 'Respiratory'),
        ('R50.9', 'Fever, unspecified', 'Symptoms'),
        ('E11.9', 'Type 2 diabetes mellitus without complications', 'Endocrine'),
        ('I10',   'Essential (primary) hypertension', 'Circulatory'),
        ('W01.1', 'Wild 100% marker', 'Test'),
        ('W02.2', 'Wild_under marker', 'Test')
      on conflict do nothing`);
    await owner.query(
      `insert into icd_codes (code, title, chapter) select 'Q' || n::text, 'Zqmark condition ' || n::text, 'Test' from generate_series(10, 34) as n on conflict do nothing`);
    await owner.query(`
      insert into medicines (generic_name, brand_name, form, strength) values
        ('Zolparacet', 'Zolmed',    'tablet',  '500 mg'),
        ('Amoxidex',   'Amoxil-T',  'capsule', '250 mg'),
        ('Cetriz',     'Cetrizo',   'syrup',   '5 mg/5 ml'),
        ('Pct%gen',    'Wildmed%',  'other',   '1 %'),
        ('Under_gen',  'Under_med', 'other',   '1 _')
      on conflict do nothing`);
    await owner.query(
      `insert into medicines (generic_name, brand_name, form, strength) select 'Bulkgen', 'Bulkmed', 'tablet', n::text || ' mg' from generate_series(1, 25) as n on conflict do nothing`);
  } finally {
    await owner.end();
  }
  for (const m of (await db.query<{ id: string; brand_name: string }>(
    `select id::text, brand_name from medicines where brand_name in ('Zolmed', 'Amoxil-T', 'Cetrizo')`)).rows) med[m.brand_name] = m.id;

  // Lab tests are per clinic.
  await inClinic(db, A.clinicId, async () => {
    await db.query(`
      insert into lab_tests (clinic_id, code, name, price, sample_type, turnaround_hours, reference_range, unit, is_active) values
        ($1, 'CBC',   'Complete blood count',  300.00, 'Blood', 6,  '13.0-17.0', 'g/dL', true),
        ($1, 'LFT',   'Liver function test',   450.00, 'Blood', 24, '7-56',      'U/L',  true),
        ($1, 'HBA1C', 'Glycated haemoglobin',  250.50, 'Blood', 12, '4.0-5.6',   '%',    true),
        ($1, 'OLD',   'Retired panel',         100.00, 'Blood', 12, null,        null,   false)`, [A.clinicId]);
    for (const r of (await db.query<{ id: string; code: string }>(`select id::text, code from lab_tests`)).rows) lab[r.code] = r.id;
  });
  await inClinic(db, B.clinicId, async () => {
    await db.query(`
      insert into lab_tests (clinic_id, code, name, price) values
        ($1, 'CBC',    'Complete blood count (B)', 99.00),
        ($1, 'BONLY',  'Only clinic B offers this', 120.00)`, [B.clinicId]);
    for (const r of (await db.query<{ id: string; code: string }>(`select id::text, code from lab_tests`)).rows) labB[r.code] = r.id;
  });
});

afterAll(async () => {
  await db.end();
  await closePools();
});

// =============================================================================================
describe('PUT /consultations/by-appointment/:id', () => {
  it('creates the consultation (exact shape), then a second call replaces its fields and diagnoses on the same row', async () => {
    const sc = await scenario();
    const first = await as(docA.session).put(`/consultations/by-appointment/${sc.appt}`, {
      chiefComplaint: 'Fever for 3 days',
      notes: 'Throat congested',
      vitals: { bpSystolic: 120, bpDiastolic: 80, pulse: 92, temperatureC: 38.6, weightKg: 64.5, spo2: 98 },
      diagnoses: [{ icdCode: 'j06.9', isPrimary: false }, { icdCode: 'R50.9', isPrimary: true }], // lower case is accepted, primary comes first
      followUpDate: '2026-12-14',
    });
    expectStatus(first, 200);
    expect(first.body).toEqual({
      id: expect.stringMatching(/^\d+$/),
      appointmentId: sc.appt,
      chiefComplaint: 'Fever for 3 days',
      notes: 'Throat congested',
      vitals: { bpSystolic: 120, bpDiastolic: 80, pulse: 92, temperatureC: 38.6, weightKg: 64.5, spo2: 98 },
      followUpDate: '2026-12-14',
      diagnoses: [
        { icdCode: 'R50.9', title: T_FEVER, isPrimary: true },
        { icdCode: 'J06.9', title: T_URI, isPrimary: false },
      ],
      prescription: null,
      labOrders: [],
    });
    const id = first.body.id as string;
    expect(typeof first.body.vitals.temperatureC).toBe('number');

    // second call: different fields, only one vital, one diagnosis, no notes, no follow-up
    const second = await as(docA.session).put(`/consultations/by-appointment/${sc.appt}`, {
      chiefComplaint: 'Fever resolved, review sugar',
      vitals: { pulse: 80 },
      diagnoses: [{ icdCode: 'E11.9', isPrimary: true }],
    });
    expectStatus(second, 200);
    expect(second.body).toEqual({
      id, appointmentId: sc.appt, chiefComplaint: 'Fever resolved, review sugar', notes: null,
      vitals: { bpSystolic: null, bpDiastolic: null, pulse: 80, temperatureC: null, weightKg: null, spo2: null },
      followUpDate: null,
      diagnoses: [{ icdCode: 'E11.9', title: T_DM, isPrimary: true }],
      prescription: null, labOrders: [],
    });
    expect(await rows(A, `select id::text, chief_complaint, notes, bp_systolic, temperature_c::text, follow_up_date::text from consultations where appointment_id = $1`, [sc.appt]))
      .toEqual([{ id, chief_complaint: 'Fever resolved, review sugar', notes: null, bp_systolic: null, temperature_c: null, follow_up_date: null }]);
    expect(await rows(A, `select icd_code, is_primary from consultation_diagnoses where consultation_id = $1`, [id]))
      .toEqual([{ icd_code: 'E11.9', is_primary: true }]);

    // third call: an empty list is allowed and clears the diagnoses
    const third = await as(docA.session).put(`/consultations/by-appointment/${sc.appt}`, { chiefComplaint: 'Review done', diagnoses: [] });
    expectStatus(third, 200);
    expect(third.body.id).toBe(id);
    expect(third.body.diagnoses).toEqual([]);
    expect((await snapshot(sc.appt))).toMatchObject({ consultations: 1, diagnoses: 0, complaint: 'Review done' });

    // the read endpoint returns what was stored
    const view = await as(docA.session).get(`/consultations/by-appointment/${sc.appt}`);
    expectStatus(view, 200);
    expect(view.body.consultation).toEqual(third.body);
  });

  const bad = (over: object) => ({ ...CONSULT, ...over });
  const manyCodes = Array.from({ length: 21 }, (_, i) => ({ icdCode: `Q${10 + i}`, isPrimary: i === 0 }));
  it.each<[string, object, string]>([
    ['a one-character chief complaint', bad({ chiefComplaint: 'a' }), 'chiefComplaint'],
    ['a blank chief complaint', bad({ chiefComplaint: '   ' }), 'chiefComplaint'],
    ['notes over 4000 characters', bad({ notes: 'x'.repeat(4001) }), 'notes'],
    ['systolic below diastolic', bad({ vitals: { bpSystolic: 80, bpDiastolic: 90 } }), 'vitals.bpSystolic'],
    ['systolic equal to diastolic', bad({ vitals: { bpSystolic: 90, bpDiastolic: 90 } }), 'vitals.bpSystolic'],
    ['temperature 50', bad({ vitals: { temperatureC: 50 } }), 'vitals.temperatureC'],
    ['temperature with two decimals', bad({ vitals: { temperatureC: 36.55 } }), 'vitals.temperatureC'],
    ['spo2 120', bad({ vitals: { spo2: 120 } }), 'vitals.spo2'],
    ['pulse 10', bad({ vitals: { pulse: 10 } }), 'vitals.pulse'],
    ['weight 0', bad({ vitals: { weightKg: 0 } }), 'vitals.weightKg'],
    ['two primary diagnoses', bad({ diagnoses: [{ icdCode: 'R50.9', isPrimary: true }, { icdCode: 'J06.9', isPrimary: true }] }), 'diagnoses'],
    ['no primary diagnosis in a non-empty list', bad({ diagnoses: [{ icdCode: 'R50.9', isPrimary: false }] }), 'diagnoses'],
    ['the same ICD code twice (case-insensitive)', bad({ diagnoses: [{ icdCode: 'R50.9', isPrimary: true }, { icdCode: 'r50.9', isPrimary: false }] }), 'diagnoses'],
    ['a malformed ICD code', bad({ diagnoses: [{ icdCode: 'FEVER', isPrimary: true }] }), 'diagnoses.0.icdCode'],
    ['a well-formed but unknown ICD code', bad({ diagnoses: [{ icdCode: 'Z99.99', isPrimary: true }] }), 'diagnoses'],
    ['one unknown code among known ones', bad({ diagnoses: [{ icdCode: 'R50.9', isPrimary: true }, { icdCode: 'Z98.98', isPrimary: false }] }), 'diagnoses'],
    ['21 diagnoses', bad({ diagnoses: manyCodes }), 'diagnoses'],
    ['a missing diagnoses list', { chiefComplaint: 'Cough' }, 'diagnoses'],
    ['a follow-up date in the wrong format', bad({ followUpDate: '14/12/2026' }), 'followUpDate'],
    ['a follow-up date that does not exist', bad({ followUpDate: '2026-02-30' }), 'followUpDate'],
  ])('answers 400 for %s and writes nothing', async (_name, body, field) => {
    const sc = await scenario();
    const res = await as(docA.session).put(`/consultations/by-appointment/${sc.appt}`, body);
    expectStatus(res, 400);
    expect(res.body.error.code).toBe('invalid');
    expect(res.body.error.fields).toHaveProperty([field]);
    expect(await snapshot(sc.appt)).toMatchObject({ consultations: 0, diagnoses: 0, status: 'in_consultation' });
  });

  it('names the unknown code in fields.diagnoses', async () => {
    const sc = await scenario();
    const res = await as(docA.session).put(`/consultations/by-appointment/${sc.appt}`, bad({ diagnoses: [{ icdCode: 'Z99.99', isPrimary: true }] }));
    expectStatus(res, 400);
    expect(res.body.error.fields.diagnoses).toContain('Z99.99');
  });

  it('is atomic: a rejected replacement leaves the earlier consultation and its diagnoses untouched', async () => {
    const sc = await scenario();
    const id = await startConsult(sc, {
      chiefComplaint: 'Original complaint', notes: 'Original notes', vitals: { pulse: 70 },
      diagnoses: [{ icdCode: 'R50.9', isPrimary: true }, { icdCode: 'I10', isPrimary: false }],
    });
    const before = await snapshot(sc.appt);
    const res = await as(docA.session).put(`/consultations/by-appointment/${sc.appt}`, {
      chiefComplaint: 'Changed complaint', notes: 'Changed notes', vitals: { pulse: 99 },
      diagnoses: [{ icdCode: 'E11.9', isPrimary: true }, { icdCode: 'Z98.98', isPrimary: false }],
    });
    expectStatus(res, 400);
    expect(await snapshot(sc.appt)).toEqual(before);
    const view = await as(docA.session).get(`/consultations/by-appointment/${sc.appt}`);
    expect(view.body.consultation).toMatchObject({
      id, chiefComplaint: 'Original complaint', notes: 'Original notes', vitals: expect.objectContaining({ pulse: 70 }),
      diagnoses: [{ icdCode: 'R50.9', title: T_FEVER, isPrimary: true }, { icdCode: 'I10', title: 'Essential (primary) hypertension', isPrimary: false }],
    });
  });

  it('answers 404 for an appointment that does not exist and 400 for an id that is not a number', async () => {
    expect((await as(docA.session).put('/consultations/by-appointment/999999999', CONSULT)).status).toBe(404);
    const res = await as(docA.session).put('/consultations/by-appointment/abc', CONSULT);
    expect(res.status).toBe(400);
    expect(res.body.error.fields).toHaveProperty('appointmentId');
  });
});

// =============================================================================================
describe('roles and tenancy', () => {
  /** The four writes plus the read, aimed at one consultation. */
  const requests = (apptId: string, cid: string): [string, Verb, string, object | undefined][] => [
    ['PUT consultation', 'put', `/consultations/by-appointment/${apptId}`, { ...CONSULT, chiefComplaint: 'Hijacked complaint' }],
    ['PUT prescription', 'put', `/consultations/${cid}/prescription`, { advice: 'Hijacked', items: [rxItem(med['Zolmed']!)] }],
    ['POST lab-orders', 'post', `/consultations/${cid}/lab-orders`, { labTestIds: [lab['CBC']!] }],
    ['POST complete', 'post', `/consultations/${cid}/complete`, undefined],
    ['GET by-appointment', 'get', `/consultations/by-appointment/${apptId}`, undefined],
  ];
  const WRITES = 4;

  it("another doctor of the same clinic gets 404 on every write and on the read, and nothing is written", async () => {
    const sc = await scenario();
    const cid = await startConsult(sc, { ...CONSULT, chiefComplaint: 'Original complaint' });
    const before = await snapshot(sc.appt);
    for (const [name, verb, url, body] of requests(sc.appt, cid)) {
      const res = await call(docA2.session, verb, url, body);
      expect(res.status, name).toBe(404);
      expect(res.body.error.code, name).toBe('not_found');
    }
    expect(await snapshot(sc.appt)).toEqual(before);
    expect(before).toMatchObject({ status: 'in_consultation', complaint: 'Original complaint', prescriptions: 0, lab_orders: 0, invoices: 0 });

    // and the visit's own doctor may read it
    expect((await as(docA.session).get(`/consultations/by-appointment/${sc.appt}`)).status).toBe(200);

    // an appointment with no consultation yet: another doctor's PUT creates nothing
    const fresh = await scenario();
    expect((await as(docA2.session).put(`/consultations/by-appointment/${fresh.appt}`, CONSULT)).status).toBe(404);
    expect((await snapshot(fresh.appt)).consultations).toBe(0);
  });

  it.each<[string, () => Session]>([
    ['receptionist', () => deskA],
    ['admin', () => adminA],
    ['owner', () => A],
  ])('%s gets 403 on every write (nothing written) but may read', async (_role, who) => {
    const s = who();
    const sc = await scenario();
    const cid = await startConsult(sc, { ...CONSULT, chiefComplaint: 'Original complaint' });
    const fresh = await scenario();
    const before = await snapshot(sc.appt);
    const reqs = requests(sc.appt, cid);
    for (const [name, verb, url, body] of reqs.slice(0, WRITES)) {
      const res = await call(s, verb, url, body);
      expect(res.status, name).toBe(403);
      expect(res.body.error.code, name).toBe('forbidden');
    }
    expect((await as(s).put(`/consultations/by-appointment/${fresh.appt}`, CONSULT)).status).toBe(403);
    expect(await snapshot(sc.appt)).toEqual(before);
    expect((await snapshot(fresh.appt)).consultations).toBe(0);

    const [, verb, url] = reqs[WRITES]!;
    const read = await call(s, verb, url);
    expectStatus(read, 200);
    expect(read.body.consultation.id).toBe(cid);
  });

  it('a patient login gets 403 on the read and on the writes', async () => {
    const sc = await scenario();
    const cid = await startConsult(sc);
    const before = await snapshot(sc.appt);
    for (const [name, verb, url, body] of requests(sc.appt, cid)) {
      expect((await call(patientLoginA, verb, url, body)).status, name).toBe(403);
    }
    expect(await snapshot(sc.appt)).toEqual(before);
  });

  it('answers 401 without a session cookie on every route', async () => {
    const sc = await scenario();
    const cid = await startConsult(sc);
    const before = await snapshot(sc.appt);
    for (const [name, verb, url, body] of requests(sc.appt, cid)) {
      const res = await call(undefined, verb, url, body);
      expect(res.status, name).toBe(401);
      expect(res.body.error.code, name).toBe('unauthenticated');
    }
    expect(await snapshot(sc.appt)).toEqual(before);
  });

  it("clinic B (its doctor, and its owner for the read) gets 404 on clinic A's ids and nothing is written", async () => {
    const sc = await scenario();
    const cid = await startConsult(sc, { ...CONSULT, chiefComplaint: 'Original complaint' });
    const before = await snapshot(sc.appt);
    for (const [name, verb, url, body] of requests(sc.appt, cid)) {
      const res = await call(docB.session, verb, url, body);
      expect(res.status, `doctor B ${name}`).toBe(404);
      expect(res.body.error.code, name).toBe('not_found');
    }
    const ownerRead = await as(B).get(`/consultations/by-appointment/${sc.appt}`);
    expect(ownerRead.status).toBe(404);
    expect(ownerRead.body.error.code).toBe('not_found');
    expect(await snapshot(sc.appt)).toEqual(before);

    // the other way round: clinic A's doctor on a clinic B visit
    const patB = await makePatient(B);
    const apptB = await openVisit(B, docB, patB, 'in_consultation');
    expect((await as(docA.session).put(`/consultations/by-appointment/${apptB}`, CONSULT)).status).toBe(404);
    expect(await rows(B, `select count(*)::int as n from consultations where appointment_id = $1`, [apptB])).toEqual([{ n: 0 }]);
  });
});

// =============================================================================================
describe('a visit that is not open for writing', () => {
  const cases: [string, RegExp][] = [
    ['booked', /not been checked in/],
    ['checked_in', /Call the patient in/],
    ['completed', /already completed/],
    ['cancelled', /cancelled/],
    ['no_show', /no-show/],
  ];
  it.each(cases)('%s: consultation, prescription and lab order answer 409 consultation_not_open, complete answers 409 invalid_transition', async (status, message) => {
    const sc = await scenario(status);
    const cid = await seedConsultation(A, sc.appt, 'Seeded complaint', [['R50.9', true]]);
    const before = await snapshot(sc.appt);
    expect(before).toMatchObject({ status, consultations: 1, complaint: 'Seeded complaint', invoices: 0 });

    const put = await as(docA.session).put(`/consultations/by-appointment/${sc.appt}`, { ...CONSULT, chiefComplaint: 'Changed' });
    expect(put.status).toBe(409);
    expect(put.body.error.code).toBe('consultation_not_open');
    expect(put.body.error.message).toMatch(message);

    const rx = await as(docA.session).put(`/consultations/${cid}/prescription`, { advice: 'x', items: [rxItem(med['Zolmed']!)] });
    expect(rx.status).toBe(409);
    expect(rx.body.error.code).toBe('consultation_not_open');
    expect(rx.body.error.message).toMatch(message);

    const order = await orderLab(sc, cid, [lab['CBC']!]);
    expect(order.status).toBe(409);
    expect(order.body.error.code).toBe('consultation_not_open');
    expect(order.body.error.message).toMatch(message);

    const done = await as(docA.session).post(`/consultations/${cid}/complete`);
    expect(done.status).toBe(409);
    expect(done.body.error.code).toBe('invalid_transition');

    expect(await snapshot(sc.appt)).toEqual(before); // no prescription, no lab order, no invoice, status unchanged
  });

  it('each status has its own message', async () => {
    const seen = new Set<string>();
    for (const [status] of cases) {
      const sc = await scenario(status);
      const res = await as(docA.session).put(`/consultations/by-appointment/${sc.appt}`, CONSULT);
      expect(res.status).toBe(409);
      seen.add(res.body.error.message);
    }
    expect(seen.size).toBe(cases.length);
  });
});

// =============================================================================================
describe('PUT /consultations/:id/prescription', () => {
  it('creates the prescription: lines numbered 1..n in the order sent, exact shape, rows in the database', async () => {
    const sc = await scenario();
    const cid = await startConsult(sc);
    const [m1, m2, m3] = [med['Zolmed']!, med['Amoxil-T']!, med['Cetrizo']!];
    expect(Number(m1) < Number(m2) && Number(m2) < Number(m3)).toBe(true); // so the order sent differs from id order
    const res = await as(docA.session).put(`/consultations/${cid}/prescription`, {
      advice: 'Rest for two days',
      items: [
        rxItem(m3, { dose: '5 ml', frequency: '0-0-1', durationDays: 7, timing: 'before_food', instructions: 'Shake well' }),
        rxItem(m1),
        rxItem(m2, { dose: '1 cap', frequency: '½-½-½', durationDays: 3, timing: 'any' }),
      ],
    });
    expectStatus(res, 200);
    expect(res.body).toEqual({
      id: expect.stringMatching(/^\d+$/),
      advice: 'Rest for two days',
      items: [
        { lineNo: 1, medicineId: m3, medicine: 'Cetrizo (Cetriz 5 mg/5 ml)', dose: '5 ml', frequency: '0-0-1', durationDays: 7, timing: 'before_food', instructions: 'Shake well' },
        { lineNo: 2, medicineId: m1, medicine: 'Zolmed (Zolparacet 500 mg)', dose: '1 tab', frequency: '1-0-1', durationDays: 5, timing: 'after_food', instructions: null },
        { lineNo: 3, medicineId: m2, medicine: 'Amoxil-T (Amoxidex 250 mg)', dose: '1 cap', frequency: '½-½-½', durationDays: 3, timing: 'any', instructions: null },
      ],
    });
    expect(await rows(A, `
      select p.advice, i.line_no::int, i.medicine_id::text, i.dose, i.frequency, i.duration_days::int, i.timing, i.instructions
        from prescriptions p join prescription_items i on i.prescription_id = p.id
       where p.consultation_id = $1 order by i.line_no`, [cid])).toEqual([
      { advice: 'Rest for two days', line_no: 1, medicine_id: m3, dose: '5 ml', frequency: '0-0-1', duration_days: 7, timing: 'before_food', instructions: 'Shake well' },
      { advice: 'Rest for two days', line_no: 2, medicine_id: m1, dose: '1 tab', frequency: '1-0-1', duration_days: 5, timing: 'after_food', instructions: null },
      { advice: 'Rest for two days', line_no: 3, medicine_id: m2, dose: '1 cap', frequency: '½-½-½', duration_days: 3, timing: 'any', instructions: null },
    ]);
    const view = await as(docA.session).get(`/consultations/by-appointment/${sc.appt}`);
    expect(view.body.consultation.prescription).toEqual(res.body);
  });

  it('a second PUT replaces the whole prescription: old lines gone, numbering restarts at 1, header id unchanged; an empty list clears the lines and keeps the advice', async () => {
    const sc = await scenario();
    const cid = await startConsult(sc);
    const [m1, m2, m3] = [med['Zolmed']!, med['Amoxil-T']!, med['Cetrizo']!];
    const first = await as(docA.session).put(`/consultations/${cid}/prescription`, { advice: 'First advice', items: [rxItem(m1), rxItem(m2), rxItem(m3)] });
    expectStatus(first, 200);

    const second = await as(docA.session).put(`/consultations/${cid}/prescription`, { advice: 'Second advice', items: [rxItem(m2, { dose: '2 tabs' })] });
    expectStatus(second, 200);
    expect(second.body.id).toBe(first.body.id);
    expect(second.body.advice).toBe('Second advice');
    expect(second.body.items).toEqual([expect.objectContaining({ lineNo: 1, medicineId: m2, dose: '2 tabs' })]);
    expect(second.body.items).toHaveLength(1);
    expect(await rows(A, `select count(*)::int as n from prescriptions where consultation_id = $1`, [cid])).toEqual([{ n: 1 }]);
    expect(await rows(A, `select line_no::int, medicine_id::text, dose from prescription_items where prescription_id = $1 order by line_no`, [first.body.id]))
      .toEqual([{ line_no: 1, medicine_id: m2, dose: '2 tabs' }]);

    const cleared = await as(docA.session).put(`/consultations/${cid}/prescription`, { advice: 'Only advice', items: [] });
    expectStatus(cleared, 200);
    expect(cleared.body).toEqual({ id: first.body.id, advice: 'Only advice', items: [] });
    expect(await rows(A, `select p.advice, (select count(*)::int from prescription_items i where i.prescription_id = p.id) as lines from prescriptions p where p.consultation_id = $1`, [cid]))
      .toEqual([{ advice: 'Only advice', lines: 0 }]);
  });

  const tooMany = Array.from({ length: 21 }, () => rxItem(med['Zolmed']!));
  it.each<[string, () => object, string]>([
    ["frequency '2-2'", () => ({ items: [rxItem(med['Zolmed']!, { frequency: '2-2' })] }), 'items.0.frequency'],
    ["frequency '1-0-x'", () => ({ items: [rxItem(med['Zolmed']!, { frequency: '1-0-x' })] }), 'items.0.frequency'],
    ['durationDays 0', () => ({ items: [rxItem(med['Zolmed']!, { durationDays: 0 })] }), 'items.0.durationDays'],
    ['durationDays 366', () => ({ items: [rxItem(med['Zolmed']!, { durationDays: 366 })] }), 'items.0.durationDays'],
    ['a fractional durationDays', () => ({ items: [rxItem(med['Zolmed']!, { durationDays: 1.5 })] }), 'items.0.durationDays'],
    ["timing 'whenever'", () => ({ items: [rxItem(med['Zolmed']!, { timing: 'whenever' })] }), 'items.0.timing'],
    ['an empty dose', () => ({ items: [rxItem(med['Zolmed']!, { dose: '' })] }), 'items.0.dose'],
    ['a 41-character dose', () => ({ items: [rxItem(med['Zolmed']!, { dose: 'd'.repeat(41) })] }), 'items.0.dose'],
    ['instructions over 200 characters', () => ({ items: [rxItem(med['Zolmed']!, { instructions: 'i'.repeat(201) })] }), 'items.0.instructions'],
    ['a medicineId that is not a number', () => ({ items: [rxItem('abc')] }), 'items.0.medicineId'],
    ['an unknown medicineId', () => ({ items: [rxItem(med['Zolmed']!), rxItem('999999999')] }), 'items'],
    ['21 items', () => ({ items: tooMany }), 'items'],
    ['a missing items list', () => ({ advice: 'x' }), 'items'],
    ['advice over 1000 characters', () => ({ advice: 'a'.repeat(1001), items: [] }), 'advice'],
  ])('answers 400 with fields for %s and leaves the existing prescription unchanged', async (_name, body, field) => {
    const sc = await scenario();
    const cid = await startConsult(sc);
    const ok = await as(docA.session).put(`/consultations/${cid}/prescription`, { advice: 'Keep me', items: [rxItem(med['Zolmed']!), rxItem(med['Cetrizo']!)] });
    expectStatus(ok, 200);
    const before = await snapshot(sc.appt);
    expect(before).toMatchObject({ prescriptions: 1, rx_items: 2 });

    const res = await as(docA.session).put(`/consultations/${cid}/prescription`, body());
    expectStatus(res, 400);
    expect(res.body.error.code).toBe('invalid');
    expect(res.body.error.fields).toHaveProperty([field]);
    expect(await snapshot(sc.appt)).toEqual(before);
    const view = await as(docA.session).get(`/consultations/by-appointment/${sc.appt}`);
    expect(view.body.consultation.prescription).toEqual(ok.body);
  });

  it('a rejected first prescription leaves no prescription row at all', async () => {
    const sc = await scenario();
    const cid = await startConsult(sc);
    const res = await as(docA.session).put(`/consultations/${cid}/prescription`, { advice: 'x', items: [rxItem('999999999')] });
    expectStatus(res, 400);
    expect(res.body.error.fields).toHaveProperty('items');
    expect(await snapshot(sc.appt)).toMatchObject({ prescriptions: 0, rx_items: 0 });
  });

  it('answers 404 for a consultation that does not exist', async () => {
    expect((await as(docA.session).put('/consultations/999999999/prescription', { items: [] })).status).toBe(404);
  });
});

// =============================================================================================
describe('POST /consultations/:id/lab-orders', () => {
  it('answers 201 with the exact shape and copies the current price into priceAtOrder', async () => {
    const sc = await scenario();
    const cid = await startConsult(sc);
    const res = await orderLab(sc, cid, [lab['LFT']!, lab['CBC']!]);
    expectStatus(res, 201);
    expect(res.body).toEqual({
      id: expect.stringMatching(/^\d+$/),
      status: 'ordered',
      orderedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
      items: [
        { labTestId: lab['CBC'], code: 'CBC', name: 'Complete blood count', priceAtOrder: '300.00', resultValue: null, isAbnormal: null },
        { labTestId: lab['LFT'], code: 'LFT', name: 'Liver function test', priceAtOrder: '450.00', resultValue: null, isAbnormal: null },
      ],
    });
    expect(await rows(A, `select lab_test_id::text, price_at_order::text, result_value from lab_order_items where lab_order_id = $1 order by lab_test_id`, [res.body.id]))
      .toEqual([
        { lab_test_id: lab['CBC'], price_at_order: '300.00', result_value: null },
        { lab_test_id: lab['LFT'], price_at_order: '450.00', result_value: null },
      ]);
    expect(await rows(A, `select status::text, collected_at, resulted_at from lab_orders where id = $1`, [res.body.id]))
      .toEqual([{ status: 'ordered', collected_at: null, resulted_at: null }]);
    const view = await as(docA.session).get(`/consultations/by-appointment/${sc.appt}`);
    expect(view.body.consultation.labOrders).toEqual([res.body]);
  });

  it('a later price change does not touch an existing order, a new order uses the new price, and the invoice bills what was ordered', async () => {
    const sc = await scenario();
    const cid = await startConsult(sc);
    const px = await addLabTest(A, '100.00');
    const o1 = await orderLab(sc, cid, [px]);
    expectStatus(o1, 201);
    expect(o1.body.items[0].priceAtOrder).toBe('100.00');

    await inClinic(db, A.clinicId, () => db.query(`update lab_tests set price = 175.50 where id = $1`, [px]));
    expect(await rows(A, `select price::text from lab_tests where id = $1`, [px])).toEqual([{ price: '175.50' }]);

    const o2 = await orderLab(sc, cid, [px]);
    expectStatus(o2, 201);
    expect(o2.body.items[0].priceAtOrder).toBe('175.50');

    expect(await rows(A, `select lab_order_id::text as id, price_at_order::text as price from lab_order_items where lab_order_id = any ($1::bigint[]) order by lab_order_id`, [[o1.body.id, o2.body.id]]))
      .toEqual([{ id: o1.body.id, price: '100.00' }, { id: o2.body.id, price: '175.50' }]);
    const view = await as(docA.session).get(`/consultations/by-appointment/${sc.appt}`);
    expect(view.body.consultation.labOrders.map((o: { items: { priceAtOrder: string }[] }) => o.items[0]!.priceAtOrder)).toEqual(['100.00', '175.50']);

    const done = await as(docA.session).post(`/consultations/${cid}/complete`);
    expectStatus(done, 200);
    expect(done.body.total).toBe('775.50'); // 500.00 + 100.00 + 175.50
    expect(await rows(A, `select line_no::int, unit_price::text from invoice_items where invoice_id = $1 order by line_no`, [done.body.invoiceId]))
      .toEqual([{ line_no: 1, unit_price: '500.00' }, { line_no: 2, unit_price: '100.00' }, { line_no: 3, unit_price: '175.50' }]);
  });

  it.each<[string, () => Promise<string[]>]>([
    ['an unknown test id', async () => ['999999999']],
    ["another clinic's test id", async () => [labB['BONLY']!]],
    ['an inactive test', async () => [lab['OLD']!]],
    ['one valid and one unknown id', async () => [lab['CBC']!, '999999999']],
    ['one valid and one inactive test', async () => [lab['CBC']!, lab['OLD']!]],
    ['one valid and one test of another clinic', async () => [lab['CBC']!, labB['BONLY']!]],
    ['a test id equal to another clinic\'s test with the same code', async () => [labB['CBC']!]],
  ])('answers 400 with fields.labTestIds for %s and leaves no lab order behind', async (_name, ids) => {
    const sc = await scenario();
    const cid = await startConsult(sc);
    const res = await orderLab(sc, cid, await ids());
    expectStatus(res, 400);
    expect(res.body.error.code).toBe('invalid');
    expect(res.body.error.fields).toHaveProperty('labTestIds');
    expect(await snapshot(sc.appt)).toMatchObject({ lab_orders: 0, lab_items: 0 });
  });

  it.each<[string, () => string[]]>([
    ['duplicate ids', () => [lab['CBC']!, lab['CBC']!]],
    ['an empty list', () => []],
    ['21 ids', () => Array.from({ length: 21 }, (_, i) => String(i + 1))],
  ])('answers 400 with fields.labTestIds for %s and leaves no lab order behind', async (_name, ids) => {
    const sc = await scenario();
    const cid = await startConsult(sc);
    const res = await orderLab(sc, cid, ids());
    expectStatus(res, 400);
    expect(res.body.error.fields).toHaveProperty('labTestIds');
    expect(await snapshot(sc.appt)).toMatchObject({ lab_orders: 0, lab_items: 0 });
  });

  it('answers 400 for a malformed id and a missing list, 404 for an unknown consultation', async () => {
    const sc = await scenario();
    const cid = await startConsult(sc);
    const bad = await orderLab(sc, cid, ['abc']);
    expect(bad.status).toBe(400);
    expect(bad.body.error.fields).toHaveProperty(['labTestIds.0']);
    const missing = await as(docA.session).post(`/consultations/${cid}/lab-orders`, {});
    expect(missing.status).toBe(400);
    expect(missing.body.error.fields).toHaveProperty('labTestIds');
    expect((await as(docA.session).post('/consultations/999999999/lab-orders', { labTestIds: [lab['CBC']!] })).status).toBe(404);
    expect(await snapshot(sc.appt)).toMatchObject({ lab_orders: 0 });
  });
});

// =============================================================================================
describe('POST /consultations/:id/complete', () => {
  const lines = (invoiceId: string) =>
    rows(A, `select line_no::int, item_type::text, description, quantity::text, unit_price::text, amount::text
               from invoice_items where invoice_id = $1 order by line_no`, [invoiceId]);

  it('completes the visit and issues the invoice: the fee, then one line per lab test at price_at_order, exact total', async () => {
    const sc = await scenario();
    const cid = await startConsult(sc);
    expectStatus(await orderLab(sc, cid, [lab['LFT']!, lab['CBC']!]), 201);
    expectStatus(await orderLab(sc, cid, [lab['HBA1C']!]), 201);

    const res = await as(docA.session).post(`/consultations/${cid}/complete`);
    expectStatus(res, 200);
    expect(Object.keys(res.body).sort()).toEqual(['invoiceId', 'invoiceNo', 'total']);
    expect(res.body).toEqual({ invoiceId: expect.stringMatching(/^\d+$/), invoiceNo: expect.stringMatching(/^INV-\d{4}-\d{6,}$/), total: '1500.50' });

    expect(await rows(A, `select status::text, completed_at is not null as stamped from appointments where id = $1`, [sc.appt]))
      .toEqual([{ status: 'completed', stamped: true }]);

    expect(await rows(A, `select invoice_no, status::text, subtotal::text, discount::text, tax::text, total::text, issued_at is not null as issued, patient_id::text, appointment_id::text
                            from invoices where id = $1`, [res.body.invoiceId]))
      .toEqual([{ invoice_no: res.body.invoiceNo, status: 'issued', subtotal: '1500.50', discount: '0.00', tax: '0.00', total: '1500.50', issued: true, patient_id: sc.patient.id, appointment_id: sc.appt }]);
    expect(await lines(res.body.invoiceId)).toEqual([
      { line_no: 1, item_type: 'consultation', description: 'OPD consultation', quantity: '1.00', unit_price: '500.00', amount: '500.00' },
      { line_no: 2, item_type: 'lab', description: 'Complete blood count (CBC)', quantity: '1.00', unit_price: '300.00', amount: '300.00' },
      { line_no: 3, item_type: 'lab', description: 'Liver function test (LFT)', quantity: '1.00', unit_price: '450.00', amount: '450.00' },
      { line_no: 4, item_type: 'lab', description: 'Glycated haemoglobin (HBA1C)', quantity: '1.00', unit_price: '250.50', amount: '250.50' },
    ]);

    // the visit is closed for writing now
    const late = await as(docA.session).put(`/consultations/${cid}/prescription`, { items: [] });
    expect(late.status).toBe(409);
    expect(late.body.error.code).toBe('consultation_not_open');
    const view = await as(docA.session).get(`/consultations/by-appointment/${sc.appt}`);
    expect(view.body.appointment).toMatchObject({ status: 'completed', completedAt: expect.any(String) });
  });

  it('does not bill the tests of a cancelled lab order', async () => {
    const sc = await scenario();
    const cid = await startConsult(sc);
    const cancelled = await orderLab(sc, cid, [lab['CBC']!, lab['HBA1C']!]);
    expectStatus(cancelled, 201);
    expectStatus(await orderLab(sc, cid, [lab['LFT']!]), 201);
    await inClinic(db, A.clinicId, () => db.query(`update lab_orders set status = 'cancelled' where id = $1`, [cancelled.body.id]));

    const res = await as(docA.session).post(`/consultations/${cid}/complete`);
    expectStatus(res, 200);
    expect(res.body.total).toBe('950.00'); // 500.00 + 450.00
    expect(await lines(res.body.invoiceId)).toEqual([
      { line_no: 1, item_type: 'consultation', description: 'OPD consultation', quantity: '1.00', unit_price: '500.00', amount: '500.00' },
      { line_no: 2, item_type: 'lab', description: 'Liver function test (LFT)', quantity: '1.00', unit_price: '450.00', amount: '450.00' },
    ]);
  });

  it('a visit with no lab orders is billed the consultation fee alone', async () => {
    const sc = await scenario();
    const cid = await startConsult(sc);
    const res = await as(docA.session).post(`/consultations/${cid}/complete`);
    expectStatus(res, 200);
    expect(res.body.total).toBe('500.00');
    expect(await lines(res.body.invoiceId)).toHaveLength(1);
  });

  it('completing twice answers 409 invalid_transition and leaves exactly one invoice', async () => {
    const sc = await scenario();
    const cid = await startConsult(sc);
    const first = await as(docA.session).post(`/consultations/${cid}/complete`);
    expectStatus(first, 200);
    const second = await as(docA.session).post(`/consultations/${cid}/complete`);
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('invalid_transition');
    expect(await rows(A, `select id::text, total::text from invoices where appointment_id = $1`, [sc.appt])).toEqual([{ id: first.body.invoiceId, total: '500.00' }]);
    expect(await snapshot(sc.appt)).toMatchObject({ status: 'completed', invoices: 1 });
  });

  it('5 parallel completes: exactly one 200 and four 409 invalid_transition, one invoice', async () => {
    const sc = await scenario();
    const cid = await startConsult(sc);
    expectStatus(await orderLab(sc, cid, [lab['CBC']!]), 201);
    const results = await Promise.all(Array.from({ length: 5 }, () => as(docA.session).post(`/consultations/${cid}/complete`)));
    const tally: Record<number, number> = {};
    for (const r of results) tally[r.status] = (tally[r.status] ?? 0) + 1;
    expect(tally, JSON.stringify(results.map((r) => [r.status, r.body]))).toEqual({ 200: 1, 409: 4 });
    expect(new Set(results.filter((r) => r.status === 409).map((r) => r.body.error.code))).toEqual(new Set(['invalid_transition']));
    const winner = results.find((r) => r.status === 200)!;
    expect(winner.body.total).toBe('800.00');
    expect(await rows(A, `select id::text, status::text, total::text from invoices where appointment_id = $1`, [sc.appt]))
      .toEqual([{ id: winner.body.invoiceId, status: 'issued', total: '800.00' }]);
    expect(await snapshot(sc.appt)).toMatchObject({ status: 'completed', invoices: 1 });
  });

  it('answers 404 for a consultation that does not exist', async () => {
    expect((await as(docA.session).post('/consultations/999999999/complete')).status).toBe(404);
  });
});

// =============================================================================================
describe('GET /consultations/by-appointment/:id', () => {
  it('before any write: consultation null, the appointment, the patient with allergies sorted, and an empty history', async () => {
    const sc = await scenario('in_consultation', docA, A, {
      bloodGroup: 'O+',
      allergies: [
        { allergen: 'Sulfa', severity: 'severe' },
        { allergen: 'Penicillin', severity: 'moderate', notes: 'Rash' },
        { allergen: 'Aspirin', severity: 'mild' },
      ],
    });
    const res = await as(docA.session).get(`/consultations/by-appointment/${sc.appt}`);
    expectStatus(res, 200);
    expect(Object.keys(res.body).sort()).toEqual(['appointment', 'consultation', 'history', 'patient']);
    expect(res.body.consultation).toBeNull();
    expect(res.body.history).toEqual([]);
    expect(res.body.appointment).toMatchObject({
      id: sc.appt, status: 'in_consultation', patient: { id: sc.patient.id, fullName: sc.patient.fullName, mrn: sc.patient.mrn },
      doctor: { id: docA.id, fullName: docA.fullName, room: null },
    });
    expect(res.body.patient).toEqual({
      id: sc.patient.id, fullName: sc.patient.fullName, mrn: sc.patient.mrn, dateOfBirth: '1988-03-02', gender: 'male', bloodGroup: 'O+',
      allergies: [
        { allergen: 'Aspirin', severity: 'mild', notes: null },
        { allergen: 'Penicillin', severity: 'moderate', notes: 'Rash' },
        { allergen: 'Sulfa', severity: 'severe', notes: null },
      ],
    });
  });

  it("history is the patient's last 3 completed visits, newest first, without the current visit, other patients, or visits that were not completed", async () => {
    const p = await makePatient(A);
    const other = await makePatient(A);
    const d = (k: number) => addDays(todayA, -k);
    const h5 = await visit(A, docA.id, p.id, d(5), 1, 'completed'); // the oldest: dropped by the limit
    const h4 = await visit(A, docA2.id, p.id, d(4), 1, 'completed'); // another doctor
    const h3 = await visit(A, docA.id, p.id, d(3), 1, 'completed');
    const h2 = await visit(A, docA.id, p.id, d(2), 1, 'completed');
    const cancelled = await visit(A, docA.id, p.id, d(1), 1, 'cancelled');
    const noShow = await visit(A, docA.id, p.id, d(1), 2, 'no_show');
    await visit(A, docA.id, other.id, d(1), 3, 'completed'); // another patient
    await seedConsultation(A, h5, 'Oldest complaint', [['J06.9', true]]);
    await seedConsultation(A, h4, 'Third complaint', [['J06.9', false], ['E11.9', true]]); // only the primary is shown
    await seedConsultation(A, h3, 'Second complaint', []); // no diagnosis at all
    await seedConsultation(A, h2, 'Newest complaint', [['R50.9', true]]);
    await seedConsultation(A, cancelled, 'Cancelled complaint', [['R50.9', true]]);
    await seedConsultation(A, noShow, 'No-show complaint', [['R50.9', true]]);
    // the visit being looked at is itself completed and has a consultation: it still must not list itself
    const current = await openVisit(A, docA, p, 'completed');
    await seedConsultation(A, current, 'Today complaint', [['I10', true]]);

    const res = await as(docA.session).get(`/consultations/by-appointment/${current}`);
    expectStatus(res, 200);
    expect(res.body.consultation).toMatchObject({ appointmentId: current, chiefComplaint: 'Today complaint' });
    expect(res.body.history).toEqual([
      { appointmentId: h2, visitDate: d(2), doctorName: docA.fullName, chiefComplaint: 'Newest complaint', diagnosis: `R50.9 ${T_FEVER}` },
      { appointmentId: h3, visitDate: d(3), doctorName: docA.fullName, chiefComplaint: 'Second complaint', diagnosis: null },
      { appointmentId: h4, visitDate: d(4), doctorName: docA2.fullName, chiefComplaint: 'Third complaint', diagnosis: `E11.9 ${T_DM}` },
    ]);
    expect(res.body.history.map((h: { appointmentId: string }) => h.appointmentId)).not.toContain(h5);
  });

  it('a completed earlier visit without a consultation still appears, with null complaint and diagnosis', async () => {
    const p = await makePatient(A);
    const earlier = await visit(A, docA.id, p.id, addDays(todayA, -7), 1, 'completed');
    const sc = { patient: p, appt: await openVisit(A, docA, p, 'in_consultation'), doc: docA };
    const res = await as(docA.session).get(`/consultations/by-appointment/${sc.appt}`);
    expectStatus(res, 200);
    expect(res.body.history).toEqual([{ appointmentId: earlier, visitDate: addDays(todayA, -7), doctorName: docA.fullName, chiefComplaint: null, diagnosis: null }]);
  });

  it('answers 404 for an unknown appointment and 400 for a malformed id', async () => {
    expect((await as(deskA).get('/consultations/by-appointment/999999999')).status).toBe(404);
    expect((await as(deskA).get('/consultations/by-appointment/abc')).status).toBe(400);
  });
});

// =============================================================================================
describe('catalogs', () => {
  const get = (s: Session | undefined, url: string) => call(s, 'get', url);
  const enc = encodeURIComponent;

  describe('GET /catalog/icd', () => {
    it('matches code or title, case-insensitively, as items { code, title }', async () => {
      const byCode = await get(deskA, '/catalog/icd?q=j06');
      expectStatus(byCode, 200);
      expect(Object.keys(byCode.body)).toEqual(['items']);
      expect(byCode.body.items).toContainEqual({ code: 'J06.9', title: T_URI });
      expect(byCode.body.items.every((i: { code: string; title: string }) => /j06/i.test(i.code) || /j06/i.test(i.title))).toBe(true);

      for (const q of ['FEVER', 'fever', 'FeVeR, UnSp']) {
        const res = await get(deskA, `/catalog/icd?q=${enc(q)}`);
        expectStatus(res, 200);
        expect(res.body.items, q).toContainEqual({ code: 'R50.9', title: T_FEVER });
      }
      const inTitle = await get(A, `/catalog/icd?q=${enc('unspecified')}`);
      expect(inTitle.body.items.map((i: { code: string }) => i.code)).toEqual(expect.arrayContaining(['J06.9', 'R50.9']));
      expect(inTitle.body.items.every((i: { title: string }) => /unspecified/i.test(i.title))).toBe(true);

      // an exact code comes first
      expect((await get(deskA, '/catalog/icd?q=i10')).body.items[0]).toEqual({ code: 'I10', title: 'Essential (primary) hypertension' });
      expect((await get(deskA, `/catalog/icd?q=${enc('zzzz-no-such-thing')}`)).body).toEqual({ items: [] });
    });

    it('returns at most 20 rows, and an empty q returns the first 20 by code', async () => {
      const many = await get(deskA, '/catalog/icd?q=zqmark');
      expect(many.body.items).toHaveLength(20);
      expect(many.body.items.every((i: { title: string }) => /zqmark/i.test(i.title))).toBe(true);
      expect((await get(deskA, '/catalog/icd?q=ZQMARK')).body.items).toEqual(many.body.items);

      const first20 = (await rows<{ code: string }>(A, `select code from icd_codes order by code limit 20`)).map((r) => r.code);
      for (const url of ['/catalog/icd', '/catalog/icd?q=', `/catalog/icd?q=${enc('   ')}`]) {
        const res = await get(deskA, url);
        expectStatus(res, 200);
        expect(res.body.items.map((i: { code: string }) => i.code), url).toEqual(first20);
      }
    });

    it("'%' and '_' match literally and do not return everything", async () => {
      const total = (await rows<{ n: number }>(A, `select count(*)::int as n from icd_codes`))[0]!.n;
      expect(total).toBeGreaterThan(20);
      for (const [q, marker] of [['%', 'Wild 100% marker'], ['_', 'Wild_under marker']] as const) {
        const expected = (await rows<{ code: string }>(A, `select code from icd_codes where position($1 in code) > 0 or position($1 in title) > 0 order by code`, [q])).map((r) => r.code);
        expect(expected.length).toBeGreaterThan(0);
        expect(expected.length).toBeLessThan(total);
        const res = await get(deskA, `/catalog/icd?q=${enc(q)}`);
        expectStatus(res, 200);
        expect(res.body.items.map((i: { code: string }) => i.code).sort(), q).toEqual(expected);
        expect(res.body.items.map((i: { title: string }) => i.title), q).toContain(marker);
        expect(res.body.items.every((i: { code: string; title: string }) => i.code.includes(q) || i.title.includes(q)), q).toBe(true);
      }
    });

    it('answers 400 for a q over 80 characters, 401 without a session, 403 for a patient login', async () => {
      const long = await get(deskA, `/catalog/icd?q=${'a'.repeat(81)}`);
      expect(long.status).toBe(400);
      expect(long.body.error.fields).toHaveProperty('q');
      expect((await get(undefined, '/catalog/icd?q=fever')).status).toBe(401);
      expect((await get(patientLoginA, '/catalog/icd?q=fever')).status).toBe(403);
    });
  });

  describe('GET /catalog/medicines', () => {
    it('matches brand or generic name case-insensitively, with the contract shape', async () => {
      const byBrand = await get(deskA, '/catalog/medicines?q=ZOLMED');
      expectStatus(byBrand, 200);
      expect(byBrand.body.items).toEqual([{ id: med['Zolmed'], genericName: 'Zolparacet', brandName: 'Zolmed', form: 'tablet', strength: '500 mg' }]);
      const byGeneric = await get(docA.session, '/catalog/medicines?q=amoxidex');
      expect(byGeneric.body.items).toEqual([{ id: med['Amoxil-T'], genericName: 'Amoxidex', brandName: 'Amoxil-T', form: 'capsule', strength: '250 mg' }]);
      const partial = await get(deskA, '/catalog/medicines?q=oxil');
      expect(partial.body.items.map((i: { brandName: string }) => i.brandName)).toContain('Amoxil-T');
      expect((await get(deskA, `/catalog/medicines?q=${enc('zzzz-no-such-drug')}`)).body).toEqual({ items: [] });
    });

    it('returns at most 20 rows, and an empty q returns the first 20 by brand', async () => {
      const many = await get(deskA, '/catalog/medicines?q=bulkmed');
      expect(many.body.items).toHaveLength(20);
      expect(many.body.items.every((i: { brandName: string }) => i.brandName === 'Bulkmed')).toBe(true);
      const first20 = (await rows<{ brand_name: string; strength: string }>(A, `select brand_name, strength from medicines order by brand_name, strength limit 20`))
        .map((r) => `${r.brand_name}|${r.strength}`);
      const res = await get(deskA, '/catalog/medicines');
      expectStatus(res, 200);
      expect(res.body.items.map((i: { brandName: string; strength: string }) => `${i.brandName}|${i.strength}`)).toEqual(first20);
    });

    it("'%' and '_' match literally and do not return everything", async () => {
      const total = (await rows<{ n: number }>(A, `select count(*)::int as n from medicines`))[0]!.n;
      expect(total).toBeGreaterThan(20);
      for (const q of ['%', '_']) {
        const expected = (await rows<{ id: string }>(A, `select id::text from medicines where position($1 in brand_name) > 0 or position($1 in generic_name) > 0`, [q])).map((r) => r.id).sort();
        expect(expected.length).toBeGreaterThan(0);
        expect(expected.length).toBeLessThan(total);
        const res = await get(deskA, `/catalog/medicines?q=${enc(q)}`);
        expectStatus(res, 200);
        expect(res.body.items.map((i: { id: string }) => i.id).sort(), q).toEqual(expected);
      }
    });

    it('answers 401 without a session and 403 for a patient login', async () => {
      expect((await get(undefined, '/catalog/medicines?q=zol')).status).toBe(401);
      expect((await get(patientLoginA, '/catalog/medicines?q=zol')).status).toBe(403);
    });
  });

  describe('GET /lab-tests', () => {
    it("lists only the session clinic's active tests, with the price as a string", async () => {
      const res = await get(deskA, '/lab-tests');
      expectStatus(res, 200);
      expect(Object.keys(res.body)).toEqual(['items']);
      const items = res.body.items as { id: string; code: string; price: string }[];
      expect(items.find((t) => t.code === 'CBC')).toEqual({
        id: lab['CBC'], code: 'CBC', name: 'Complete blood count', price: '300.00', sampleType: 'Blood', unit: 'g/dL', referenceRange: '13.0-17.0', turnaroundHours: 6,
      });
      expect(items.find((t) => t.code === 'HBA1C')!.price).toBe('250.50');
      expect(items.every((t) => typeof t.price === 'string')).toBe(true);
      expect(items.map((t) => t.code)).not.toContain('OLD');
      expect(items.map((t) => t.code)).not.toContain('BONLY');
      expect(items.map((t) => t.id)).not.toContain(labB['CBC']);
      const expected = (await rows<{ id: string }>(A, `select id::text from lab_tests where is_active order by name`)).map((r) => r.id);
      expect(items.map((t) => t.id)).toEqual(expected);

      const b = await get(B, '/lab-tests');
      expectStatus(b, 200);
      expect(b.body.items.map((t: { code: string }) => t.code).sort()).toEqual(['BONLY', 'CBC']);
      expect(b.body.items.find((t: { code: string }) => t.code === 'CBC')).toMatchObject({ id: labB['CBC'], price: '99.00' });
    });

    it('a deactivated test disappears from the list', async () => {
      const px = await addLabTest(A, '10.00');
      expect((await get(deskA, '/lab-tests')).body.items.map((t: { id: string }) => t.id)).toContain(px);
      await inClinic(db, A.clinicId, () => db.query(`update lab_tests set is_active = false where id = $1`, [px]));
      expect((await get(deskA, '/lab-tests')).body.items.map((t: { id: string }) => t.id)).not.toContain(px);
    });

    it('answers 401 without a session and 403 for a patient login', async () => {
      expect((await get(undefined, '/lab-tests')).status).toBe(401);
      expect((await get(patientLoginA, '/lab-tests')).status).toBe(403);
    });
  });
});

// =============================================================================================
describe('lab worklist', () => {
  /** A consultation with a lab order of the given tests. */
  async function orderedWith(codes: string[], doc: Doctor = docA): Promise<{ sc: Scenario; cid: string; order: { id: string } }> {
    const sc = await scenario('in_consultation', doc);
    const cid = await startConsult(sc);
    const res = await orderLab(sc, cid, codes.map((c) => lab[c]!));
    expectStatus(res, 201);
    return { sc, cid, order: res.body };
  }
  const list = (s: Session, status?: string) => as(s).get(`/lab-orders${status ? `?status=${status}` : ''}`);
  const ids = (res: request.Response) => (res.body.items as { id: string }[]).map((o) => o.id);

  describe('GET /lab-orders', () => {
    it('lists orders newest first with patient, doctorName and the tests incl. unit and reference range', async () => {
      const first = await orderedWith(['CBC', 'LFT']);
      const second = await orderedWith(['HBA1C']);
      const res = await list(deskA);
      expectStatus(res, 200);
      expect(Object.keys(res.body)).toEqual(['items']);
      expect(res.body.items.length).toBeLessThanOrEqual(100);
      const all = ids(res);
      expect(all.indexOf(second.order.id)).toBeGreaterThanOrEqual(0);
      expect(all.indexOf(second.order.id)).toBeLessThan(all.indexOf(first.order.id));
      const times = (res.body.items as { orderedAt: string }[]).map((o) => Date.parse(o.orderedAt));
      expect(times).toEqual([...times].sort((x, y) => y - x));

      const row = res.body.items.find((o: { id: string }) => o.id === first.order.id);
      expect(row).toEqual({
        id: first.order.id, status: 'ordered', orderedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/), appointmentId: first.sc.appt,
        patient: { id: first.sc.patient.id, fullName: first.sc.patient.fullName, mrn: first.sc.patient.mrn },
        doctorName: docA.fullName,
        items: [
          { labTestId: lab['CBC'], code: 'CBC', name: 'Complete blood count', priceAtOrder: '300.00', resultValue: null, isAbnormal: null, unit: 'g/dL', referenceRange: '13.0-17.0' },
          { labTestId: lab['LFT'], code: 'LFT', name: 'Liver function test', priceAtOrder: '450.00', resultValue: null, isAbnormal: null, unit: 'U/L', referenceRange: '7-56' },
        ],
      });
      // a doctor session may read the worklist too
      expect(ids(await list(docA2.session))).toContain(first.order.id);
    });

    it('?status= filters; an unknown status answers 400', async () => {
      const { order } = await orderedWith(['CBC']);
      const done = await orderedWith(['LFT']);
      expectStatus(await as(deskA).patch(`/lab-orders/${done.order.id}/items/${lab['LFT']}`, { resultValue: '30', isAbnormal: false }), 200);

      const ordered = await list(deskA, 'ordered');
      expect(ids(ordered)).toContain(order.id);
      expect(ids(ordered)).not.toContain(done.order.id);
      expect((ordered.body.items as { status: string }[]).every((o) => o.status === 'ordered')).toBe(true);
      const resulted = await list(deskA, 'resulted');
      expect(ids(resulted)).toContain(done.order.id);
      expect(ids(resulted)).not.toContain(order.id);
      expect((resulted.body.items as { status: string }[]).every((o) => o.status === 'resulted')).toBe(true);
      expect((await list(deskA, 'cancelled')).body.items.every((o: { status: string }) => o.status === 'cancelled')).toBe(true);

      const bogus = await list(deskA, 'bogus');
      expect(bogus.status).toBe(400);
      expect(bogus.body.error.code).toBe('invalid');
      expect(bogus.body.error.fields).toHaveProperty('status');
    });

    it("clinic B never sees clinic A's orders, and A never sees B's", async () => {
      const mine = await orderedWith(['CBC']);
      const patB = await makePatient(B);
      const apptB = await openVisit(B, docB, patB, 'in_consultation');
      const cidB = (await as(docB.session).put(`/consultations/by-appointment/${apptB}`, CONSULT)).body.id as string;
      const orderB = await as(docB.session).post(`/consultations/${cidB}/lab-orders`, { labTestIds: [labB['BONLY']!] });
      expectStatus(orderB, 201);

      const b = await list(B);
      expectStatus(b, 200);
      expect(ids(b)).toContain(orderB.body.id);
      expect(ids(b)).not.toContain(mine.order.id);
      expect((b.body.items as { patient: { id: string } }[]).every((o) => o.patient.id !== mine.sc.patient.id)).toBe(true);
      expect(ids(await list(deskA))).not.toContain(orderB.body.id);
      expect(ids(await list(deskA, 'ordered'))).not.toContain(orderB.body.id);
    });

    it('answers 401 without a session and 403 for a patient login', async () => {
      expect((await call(undefined, 'get', '/lab-orders')).status).toBe(401);
      expect((await list(patientLoginA)).status).toBe(403);
    });
  });

  describe('PATCH /lab-orders/:id/items/:testId', () => {
    const state = (id: string) =>
      rows<{ status: string; collected: boolean; resulted: boolean; in_order: boolean }>(A, `
        select status::text, collected_at is not null as collected, resulted_at is not null as resulted,
               (collected_at is null or collected_at >= ordered_at) and (resulted_at is null or resulted_at >= coalesce(collected_at, ordered_at)) as in_order
          from lab_orders where id = $1`, [id]).then((r) => r[0]!);

    it('the first result makes the order sample_collected, the last one resulted; entering a result again replaces it', async () => {
      const { order } = await orderedWith(['CBC', 'LFT']);
      expect(await state(order.id)).toMatchObject({ status: 'ordered', collected: false, resulted: false });

      const one = await as(deskA).patch(`/lab-orders/${order.id}/items/${lab['CBC']}`, { resultValue: '14.2', isAbnormal: false });
      expectStatus(one, 200);
      expect(one.body.status).toBe('sample_collected');
      expect(one.body.id).toBe(order.id);
      expect(one.body.patient).toEqual({ id: expect.any(String), fullName: expect.any(String), mrn: expect.any(String) });
      expect(one.body.items).toEqual([
        expect.objectContaining({ code: 'CBC', resultValue: '14.2', isAbnormal: false, unit: 'g/dL', referenceRange: '13.0-17.0' }),
        expect.objectContaining({ code: 'LFT', resultValue: null, isAbnormal: null }),
      ]);
      expect(await state(order.id)).toEqual({ status: 'sample_collected', collected: true, resulted: false, in_order: true });

      const two = await as(deskA).patch(`/lab-orders/${order.id}/items/${lab['LFT']}`, { resultValue: '88', isAbnormal: true });
      expectStatus(two, 200);
      expect(two.body.status).toBe('resulted');
      expect(two.body.items.map((i: { code: string; resultValue: string; isAbnormal: boolean }) => [i.code, i.resultValue, i.isAbnormal]))
        .toEqual([['CBC', '14.2', false], ['LFT', '88', true]]);
      expect(await state(order.id)).toEqual({ status: 'resulted', collected: true, resulted: true, in_order: true });

      const again = await as(deskA).patch(`/lab-orders/${order.id}/items/${lab['CBC']}`, { resultValue: '9.1', isAbnormal: true });
      expectStatus(again, 200);
      expect(again.body.items.find((i: { code: string }) => i.code === 'CBC')).toMatchObject({ resultValue: '9.1', isAbnormal: true });
      expect(await rows(A, `select result_value, is_abnormal from lab_order_items where lab_order_id = $1 and lab_test_id = $2`, [order.id, lab['CBC']]))
        .toEqual([{ result_value: '9.1', is_abnormal: true }]);
      expect(await state(order.id)).toMatchObject({ status: 'resulted', in_order: true });
    });

    it('a one-test order goes straight to resulted', async () => {
      const { order } = await orderedWith(['HBA1C']);
      const res = await as(deskA).patch(`/lab-orders/${order.id}/items/${lab['HBA1C']}`, { resultValue: '5.4', isAbnormal: false });
      expectStatus(res, 200);
      expect(res.body.status).toBe('resulted');
      expect(await state(order.id)).toEqual({ status: 'resulted', collected: true, resulted: true, in_order: true });
    });

    it('answers 404 for a test that is not in the order or does not exist, and changes nothing', async () => {
      const { order } = await orderedWith(['CBC']);
      for (const testId of [lab['LFT']!, '999999999']) {
        const res = await as(deskA).patch(`/lab-orders/${order.id}/items/${testId}`, { resultValue: '1', isAbnormal: false });
        expect(res.status, testId).toBe(404);
        expect(res.body.error.code).toBe('not_found');
      }
      expect((await as(deskA).patch('/lab-orders/999999999/items/' + lab['CBC'], { resultValue: '1', isAbnormal: false })).status).toBe(404);
      expect(await state(order.id)).toEqual({ status: 'ordered', collected: false, resulted: false, in_order: true });
      expect(await rows(A, `select result_value from lab_order_items where lab_order_id = $1`, [order.id])).toEqual([{ result_value: null }]);
    });

    it("answers 404 for another clinic's order (both directions) and writes nothing", async () => {
      const { order } = await orderedWith(['CBC']);
      const outsider = await as(B).patch(`/lab-orders/${order.id}/items/${lab['CBC']}`, { resultValue: '1', isAbnormal: false });
      expect(outsider.status).toBe(404);
      expect(outsider.body.error.code).toBe('not_found');
      expect(await state(order.id)).toEqual({ status: 'ordered', collected: false, resulted: false, in_order: true });
      expect(await rows(A, `select result_value from lab_order_items where lab_order_id = $1`, [order.id])).toEqual([{ result_value: null }]);

      // clinic B's own order cannot be reached from clinic A either
      const patB = await makePatient(B);
      const apptB = await openVisit(B, docB, patB, 'in_consultation');
      const cidB = (await as(docB.session).put(`/consultations/by-appointment/${apptB}`, CONSULT)).body.id as string;
      const orderB = await as(docB.session).post(`/consultations/${cidB}/lab-orders`, { labTestIds: [labB['BONLY']!] });
      expect((await as(deskA).patch(`/lab-orders/${orderB.body.id}/items/${labB['BONLY']}`, { resultValue: '1', isAbnormal: false })).status).toBe(404);
      expect(await rows(B, `select result_value from lab_order_items where lab_order_id = $1`, [orderB.body.id])).toEqual([{ result_value: null }]);
    });

    it('answers 409 conflict for a cancelled order and changes nothing', async () => {
      const { order } = await orderedWith(['CBC']);
      await inClinic(db, A.clinicId, () => db.query(`update lab_orders set status = 'cancelled' where id = $1`, [order.id]));
      const res = await as(deskA).patch(`/lab-orders/${order.id}/items/${lab['CBC']}`, { resultValue: '1', isAbnormal: false });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('conflict');
      expect(await state(order.id)).toMatchObject({ status: 'cancelled', collected: false, resulted: false });
      expect(await rows(A, `select result_value from lab_order_items where lab_order_id = $1`, [order.id])).toEqual([{ result_value: null }]);
    });

    it.each<[string, object, string]>([
      ['an empty resultValue', { resultValue: '', isAbnormal: false }, 'resultValue'],
      ['a blank resultValue', { resultValue: '   ', isAbnormal: false }, 'resultValue'],
      ['a missing resultValue', { isAbnormal: false }, 'resultValue'],
      ['a 201-character resultValue', { resultValue: 'r'.repeat(201), isAbnormal: false }, 'resultValue'],
      ['a missing isAbnormal', { resultValue: '5' }, 'isAbnormal'],
      ['an isAbnormal that is not a boolean', { resultValue: '5', isAbnormal: 'yes' }, 'isAbnormal'],
    ])('answers 400 for %s and changes nothing', async (_name, body, field) => {
      const { order } = await orderedWith(['CBC']);
      const res = await as(deskA).patch(`/lab-orders/${order.id}/items/${lab['CBC']}`, body);
      expectStatus(res, 400);
      expect(res.body.error.code).toBe('invalid');
      expect(res.body.error.fields).toHaveProperty(field);
      expect(await state(order.id)).toMatchObject({ status: 'ordered', collected: false });
      expect(await rows(A, `select result_value from lab_order_items where lab_order_id = $1`, [order.id])).toEqual([{ result_value: null }]);
    });

    it('answers 400 for ids that are not numbers, 401 without a session and 403 for a patient login', async () => {
      const { order } = await orderedWith(['CBC']);
      const ok = { resultValue: '1', isAbnormal: false };
      const badId = await as(deskA).patch(`/lab-orders/abc/items/${lab['CBC']}`, ok);
      expect(badId.status).toBe(400);
      expect(badId.body.error.fields).toHaveProperty('id');
      const badTest = await as(deskA).patch(`/lab-orders/${order.id}/items/xyz`, ok);
      expect(badTest.status).toBe(400);
      expect(badTest.body.error.fields).toHaveProperty('testId');
      expect((await call(undefined, 'patch', `/lab-orders/${order.id}/items/${lab['CBC']}`, ok)).status).toBe(401);
      expect((await as(patientLoginA).patch(`/lab-orders/${order.id}/items/${lab['CBC']}`, ok)).status).toBe(403);
      expect(await state(order.id)).toMatchObject({ status: 'ordered', collected: false });
    });
  });
});
