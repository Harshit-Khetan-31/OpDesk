// /patients (CRUD, search, timeline): contracts/API.md "Patients".
// Clinics are signed up through the API; every route is also tried across clinics (→ 404).
// Fresh clinics are used where a test needs exact MRNs or an exact patient list, so tests do not depend on order.
import bcrypt from 'bcryptjs';
import type pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app/app.js';
import { closePools } from '../../app/db/pool.js';
import { SESSION_COOKIE } from '../../app/lib/session.js';
import { appClient, inClinic, ownerClient } from '../helpers/db.js';
import { createDoctor } from '../helpers/fixtures.js';

const run = Date.now().toString(36);
const PASSWORD = 'Correct#Horse9';
const app = createApp();
let db: pg.Client;
let owner: pg.Client;

interface Session { clinicId: string; userId: string; cookie: string }
let A: Session; // owner of clinic A
let B: Session; // owner of clinic B
let deskA: Session;
let doctorA: Session;
let patientA: Session;

function cookieOf(res: request.Response): string {
  const c = ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((x) => x.startsWith(`${SESSION_COOKIE}=`));
  if (!c) throw new Error(`no cookie (status ${res.status})`);
  return c.split(';')[0]!;
}

async function signup(tag: string): Promise<Session> {
  const res = await request(app).post('/api/v1/auth/signup-clinic').send({
    clinic: { name: `Clinic ${tag}`, slug: `pat-${tag}-${run}`, city: 'Pune', state: 'Maharashtra' },
    owner: { fullName: `Owner ${tag}`, email: `owner@${tag}-${run}.example.in`, password: PASSWORD },
  });
  return { clinicId: res.body.clinic.id, userId: res.body.user.id, cookie: cookieOf(res) };
}

/** Inserts a user with a role directly, then logs in through the API. */
async function userWithRole(o: Session, role: string, tag: string): Promise<Session> {
  const email = `${tag}@${o.clinicId}-${run}.example.in`;
  const hash = await bcrypt.hash(PASSWORD, 4);
  await inClinic(db, o.clinicId, () =>
    db.query(`insert into users (clinic_id, email, password_hash, full_name, role) values ($1, $2, $3, 'Test User', $4)`,
      [o.clinicId, email, hash, role]));
  const slug = (await inClinic(db, o.clinicId, () => db.query<{ slug: string }>('select slug from clinics'))).rows[0]!.slug;
  const res = await request(app).post('/api/v1/auth/login').send({ clinicSlug: slug, email, password: PASSWORD });
  return { clinicId: o.clinicId, userId: res.body.user.id, cookie: cookieOf(res) };
}

const as = (s: Session) => ({
  get: (url: string) => request(app).get(`/api/v1${url}`).set('Cookie', s.cookie),
  post: (url: string, body?: object) => request(app).post(`/api/v1${url}`).set('Cookie', s.cookie).send(body),
  patch: (url: string, body?: object) => request(app).patch(`/api/v1${url}`).set('Cookie', s.cookie).send(body),
});

/** A unique, valid (but fake) mobile number per call; 7xxxxxxxxx so it never equals the acceptance test's number. */
let phoneSeq = Number(Date.now() % 100_000_000);
const nextPhone = () => `7${String(++phoneSeq % 1_000_000_000).padStart(9, '0')}`;

const newPatient = (fullName: string, over: Record<string, unknown> = {}) => ({
  fullName, gender: 'female', dateOfBirth: '1990-05-14', phone: nextPhone(), ...over,
});

/** Row as stored, read as opdesk_app inside the clinic (RLS applies). */
const dbRow = (clinicId: string, id: string) =>
  inClinic(db, clinicId, async () =>
    (await db.query('select mrn, full_name, phone, email, city from patients where id = $1', [id])).rows[0]);
const dbAllergies = (clinicId: string, id: string) =>
  inClinic(db, clinicId, async () =>
    (await db.query('select allergen, severity::text, notes from patient_allergies where patient_id = $1 order by allergen', [id])).rows);

interface Item { id: string; [k: string]: unknown }
/** Follows nextCursor to the end; returns every item and the number of pages. */
async function allPages(s: Session, url: string): Promise<{ items: Item[]; pages: number }> {
  const items: Item[] = [];
  let cursor: string | null = null;
  let pages = 0;
  do {
    const res = await as(s).get(cursor ? `${url}&cursor=${encodeURIComponent(cursor)}` : url);
    expect(res.status).toBe(200);
    items.push(...res.body.items);
    cursor = res.body.nextCursor;
    pages++;
    if (pages > 60) throw new Error('pagination does not end');
  } while (cursor);
  return { items, pages };
}

beforeAll(async () => {
  db = await appClient();
  owner = await ownerClient();
  A = await signup('a');
  B = await signup('b');
  deskA = await userWithRole(A, 'receptionist', 'desk');
  doctorA = await userWithRole(A, 'doctor', 'doc');
  patientA = await userWithRole(A, 'patient', 'patient');
});

afterAll(async () => {
  await closePools();
  await db.end();
  await owner.end();
});

// =============================================================================================
describe('POST /patients', () => {
  it('receptionist registers a patient: 201, OPD-000001 then OPD-000002, sorted allergies, lower-cased email, empty summary', async () => {
    const C = await signup('mrn');
    const desk = await userWithRole(C, 'receptionist', 'desk');
    const body = newPatient('Sunita Patwardhan', {
      email: `Sunita.P@${run}.Example.IN`,
      city: 'Pune',
      pincode: '411004',
      bloodGroup: 'B+',
      allergies: [
        { allergen: 'Sulfa drugs', severity: 'moderate' },
        { allergen: 'Penicillin', severity: 'severe', notes: 'Rash' },
      ],
    });
    const res = await as(desk).post('/patients', body);
    expect(res.status).toBe(201);
    expect(res.body.mrn).toMatch(/^OPD-\d{6}$/);
    expect(res.body).toEqual({
      id: expect.any(String), mrn: 'OPD-000001', fullName: 'Sunita Patwardhan', gender: 'female', dateOfBirth: '1990-05-14',
      phone: body.phone, email: `sunita.p@${run}.example.in`, addressLine: null, city: 'Pune', pincode: '411004',
      bloodGroup: 'B+', emergencyContactName: null, emergencyContactPhone: null, createdAt: expect.any(String),
      allergies: [
        { allergen: 'Penicillin', severity: 'severe', notes: 'Rash' },
        { allergen: 'Sulfa drugs', severity: 'moderate', notes: null },
      ],
      summary: { visits: 0, lastVisit: null, totalBilled: '0.00', outstanding: '0.00' },
    });
    // DB state
    expect(await dbRow(C.clinicId, res.body.id)).toEqual({
      mrn: 'OPD-000001', full_name: 'Sunita Patwardhan', phone: body.phone, email: `sunita.p@${run}.example.in`, city: 'Pune',
    });
    expect(await dbAllergies(C.clinicId, res.body.id)).toEqual([
      { allergen: 'Penicillin', severity: 'severe', notes: 'Rash' },
      { allergen: 'Sulfa drugs', severity: 'moderate', notes: null },
    ]);
    const second = await as(C).post('/patients', newPatient('Ravi Patwardhan', { gender: 'male' }));
    expect(second.status).toBe(201);
    expect(second.body.mrn).toBe('OPD-000002');
    expect(second.body.allergies).toEqual([]);
  });

  it('is atomic: a duplicate allergen is 400; a DB check failure after the MRN trigger leaves no row and no MRN gap', async () => {
    const D = await signup('atomic');
    expect((await as(D).post('/patients', newPatient('First Person'))).body.mrn).toBe('OPD-000001');

    const dup = await as(D).post('/patients', newPatient('Dup Allergen', {
      allergies: [{ allergen: 'Penicillin', severity: 'severe' }, { allergen: 'PENICILLIN ', severity: 'mild' }],
    }));
    expect(dup.status).toBe(400);
    expect(dup.body.error.code).toBe('invalid');
    expect(Object.keys(dup.body.error.fields)).toEqual(['allergies']);

    // dateOfBirth in the future passes zod (only >= 1900 there) and fails patients_dob_chk in the INSERT,
    // after the BEFORE INSERT trigger already took an MRN from the counter.
    const future = await as(D).post('/patients', newPatient('Future Born', { dateOfBirth: '2099-01-01' }));
    expect(future.status).toBe(400);
    expect(future.body.error.code).toBe('invalid');

    const next = await as(D).post('/patients', newPatient('Second Person'));
    expect(next.status).toBe(201);
    expect(next.body.mrn).toBe('OPD-000002');

    const rows = await inClinic(db, D.clinicId, async () =>
      (await db.query<{ full_name: string; mrn: string }>('select full_name, mrn from patients order by mrn')).rows);
    expect(rows).toEqual([
      { full_name: 'First Person', mrn: 'OPD-000001' },
      { full_name: 'Second Person', mrn: 'OPD-000002' },
    ]);
  });

  it('400 with a field error for each bad field (phone, gender, pincode, date, missing fullName)', async () => {
    const res = await as(deskA).post('/patients', { gender: 'f', dateOfBirth: '1990-02-30', phone: '12345', pincode: '012345' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('invalid');
    expect(Object.keys(res.body.error.fields).sort()).toEqual(['dateOfBirth', 'fullName', 'gender', 'phone', 'pincode']);
    const fmt = await as(deskA).post('/patients', newPatient('Bad Date', { dateOfBirth: '14-05-1990' }));
    expect(fmt.status).toBe(400);
    expect(Object.keys(fmt.body.error.fields)).toEqual(['dateOfBirth']);
  });
});

// =============================================================================================
describe('roles and tenants', () => {
  it('doctor may read list, profile and timeline but not create or edit (403); patient 403; no session 401', async () => {
    const id = (await as(deskA).post('/patients', newPatient('Role Check'))).body.id;
    expect((await as(doctorA).get('/patients')).status).toBe(200);
    expect((await as(doctorA).get(`/patients/${id}`)).status).toBe(200);
    expect((await as(doctorA).get(`/patients/${id}/timeline`)).status).toBe(200);
    expect((await as(doctorA).post('/patients', newPatient('Doctor Made'))).status).toBe(403);
    expect((await as(doctorA).patch(`/patients/${id}`, { city: 'Nashik' })).status).toBe(403);
    expect((await as(patientA).get('/patients')).status).toBe(403);
    expect((await as(patientA).get(`/patients/${id}`)).status).toBe(403);
    expect((await request(app).get('/api/v1/patients')).status).toBe(401);
    expect((await request(app).post('/api/v1/patients').send(newPatient('No Session'))).status).toBe(401);
    // nothing was written by the refused calls
    expect((await dbRow(A.clinicId, id))!.city).toBeNull();
    const names = await inClinic(db, A.clinicId, async () =>
      (await db.query("select 1 from patients where full_name in ('Doctor Made', 'No Session')")).rowCount);
    expect(names).toBe(0);
  });

  it("clinic B gets 404 for clinic A's patient on GET, PATCH and timeline, and B's search never finds A's patients", async () => {
    const pa = (await as(deskA).post('/patients', newPatient(`Tenantcheck Alpha${run}`))).body;
    const pb = (await as(B).post('/patients', newPatient(`Farokh Mistry${run}`))).body;
    expect((await as(B).get(`/patients/${pa.id}`)).status).toBe(404);
    expect((await as(B).patch(`/patients/${pa.id}`, { city: 'Mumbai' })).status).toBe(404);
    expect((await as(B).get(`/patients/${pa.id}/timeline`)).status).toBe(404);
    expect((await dbRow(A.clinicId, pa.id))!.city).toBeNull(); // PATCH from B changed nothing

    const searchB = async (q: string) => (await as(B).get(`/patients?q=${encodeURIComponent(q)}`)).body.items as Item[];
    // MRN numbers restart per clinic, so B may have its own OPD-00000N; it must never be A's row.
    expect((await searchB(pa.mrn)).map((i) => i.id)).not.toContain(pa.id);
    expect(await searchB(pa.phone)).toEqual([]);
    expect(await searchB(`Tenantcheck Alpha${run}`)).toEqual([]);
    expect(await searchB('tenantcheck alpa')).not.toContainEqual(expect.objectContaining({ id: pa.id }));
    // the empty-q list of B does not contain A's patient either
    expect((await allPages(B, '/patients?limit=50')).items.map((i) => i.id)).not.toContain(pa.id);
    // sanity: B's own search does work
    expect((await searchB(`Farokh Mistry${run}`)).map((i) => i.id)).toEqual([pb.id]);
  });
});

// =============================================================================================
describe('GET /patients search', () => {
  it('ACCEPTANCE: "ananya kulkrni" finds Ananya Kulkarni as similar; name, MRN and phone rules; 1 char and LIKE wildcards', async () => {
    const ananya = (await as(deskA).post('/patients', newPatient('Ananya Kulkarni', { phone: '9822012345' }))).body;
    const search = async (q: string) => {
      const res = await as(deskA).get(`/patients?q=${encodeURIComponent(q)}`);
      expect(res.status).toBe(200);
      return res.body.items as Item[];
    };

    const typo = await search('ananya kulkrni');
    expect(typo).toContainEqual({
      id: ananya.id, mrn: ananya.mrn, fullName: 'Ananya Kulkarni', gender: 'female', dateOfBirth: '1990-05-14',
      phone: '9822012345', city: null, match: 'similar',
    });
    expect(typo.every((i) => i.match === 'similar')).toBe(true);

    const byName = await search('kulkarni');
    expect(byName).toContainEqual(expect.objectContaining({ id: ananya.id, match: 'name' }));
    expect(byName.every((i) => i.match === 'name')).toBe(true);

    const byMrn = await search(ananya.mrn.toLowerCase());
    expect(byMrn).toHaveLength(1);
    expect(byMrn[0]).toMatchObject({ id: ananya.id, match: 'mrn' });

    for (const q of ['+91 98220 12345', '98220-12345', '919822012345']) {
      const byPhone = await search(q);
      expect(byPhone.map((i) => [i.id, i.match])).toEqual([[ananya.id, 'phone']]);
    }

    expect(await search('a')).toEqual([]);
    expect(await search('50%')).toEqual([]);
    expect(await search('%_')).toEqual([]);
  });

  it('keyset pagination over a name search and over the full list: no duplicates, none missing, stable under inserts', async () => {
    const E = await signup('paging');
    const surname = `Deshpande${run}`;
    const firsts = ['Aarav', 'Bhavna', 'Chetan', 'Divya', 'Eshan', 'Farah', 'Gauri'];
    const family: string[] = [];
    for (const f of firsts) family.push((await as(E).post('/patients', newPatient(`${f} ${surname}`))).body.id);
    const others = [
      (await as(E).post('/patients', newPatient('Rohan Joshi', { gender: 'male' }))).body.id,
      (await as(E).post('/patients', newPatient('Meera Pillai'))).body.id,
    ];

    // name search, 3 per page
    const first = await as(E).get(`/patients?q=${surname}&limit=3`);
    expect(first.body.items).toHaveLength(3);
    expect(first.body.nextCursor).toEqual(expect.any(String));
    const named = await allPages(E, `/patients?q=${surname}&limit=3`);
    const namedIds = named.items.map((i) => i.id);
    expect(named.pages).toBe(3);
    expect(new Set(namedIds).size).toBe(namedIds.length);
    expect([...namedIds].sort()).toEqual([...family].sort());
    expect(named.items.every((i) => i.match === 'name')).toBe(true);

    // empty q: every patient, newest (highest id) first
    const all = await allPages(E, '/patients?limit=3');
    const allIds = all.items.map((i) => i.id);
    const expected = [...family, ...others].sort((x, y) => Number(y) - Number(x));
    expect(allIds).toEqual(expected);
    expect(all.items.every((i) => i.match === null)).toBe(true);

    // a registration between page 1 and page 2 neither repeats nor skips the original rows
    const p1 = await as(E).get('/patients?limit=3');
    const fresh = (await as(E).post('/patients', newPatient('Late Arrival'))).body.id;
    const rest: string[] = [];
    let cursor: string | null = p1.body.nextCursor;
    while (cursor) {
      const res = await as(E).get(`/patients?limit=3&cursor=${encodeURIComponent(cursor)}`);
      expect(res.status).toBe(200);
      rest.push(...res.body.items.map((i: Item) => i.id));
      cursor = res.body.nextCursor;
    }
    expect([...p1.body.items.map((i: Item) => i.id), ...rest]).toEqual(expected);
    expect(rest).not.toContain(fresh);

    // a malformed cursor → 400 with fields.cursor, for both list and search
    for (const url of ['/patients?cursor=not-a-cursor!!', `/patients?q=${surname}&cursor=not-a-cursor!!`,
      `/patients?cursor=${Buffer.from(JSON.stringify({ i: "1 or 1=1" })).toString('base64url')}`]) {
      const bad = await as(E).get(url);
      expect(bad.status).toBe(400);
      expect(bad.body.error.code).toBe('invalid');
      expect(bad.body.error.fields).toHaveProperty('cursor');
    }
  });
});

// =============================================================================================
describe('PATCH /patients/:id', () => {
  it('updates fields, null clears an optional field, allergies replace / clear, mrn and empty body are 400', async () => {
    const created = (await as(deskA).post('/patients', newPatient('Prakash Naidu', {
      gender: 'male', email: `prakash@${run}.example.in`, city: 'Pune',
      allergies: [{ allergen: 'Aspirin', severity: 'mild' }],
    }))).body;
    const id = created.id;
    const newPhone = nextPhone();

    const r1 = await as(deskA).patch(`/patients/${id}`, { phone: newPhone, city: 'Nagpur' });
    expect(r1.status).toBe(200);
    expect(r1.body).toMatchObject({ phone: newPhone, city: 'Nagpur', email: `prakash@${run}.example.in`, mrn: created.mrn });
    expect(await dbRow(A.clinicId, id)).toMatchObject({ phone: newPhone, city: 'Nagpur', email: `prakash@${run}.example.in` });

    const r2 = await as(A).patch(`/patients/${id}`, { email: null });
    expect(r2.status).toBe(200);
    expect(r2.body.email).toBeNull();
    expect((await dbRow(A.clinicId, id))!.email).toBeNull();
    expect(r2.body.city).toBe('Nagpur'); // absent fields kept

    const r3 = await as(deskA).patch(`/patients/${id}`, {
      allergies: [{ allergen: 'Latex', severity: 'moderate', notes: 'Gloves' }, { allergen: 'Ibuprofen', severity: 'severe' }],
    });
    expect(r3.status).toBe(200);
    expect(r3.body.allergies).toEqual([
      { allergen: 'Ibuprofen', severity: 'severe', notes: null },
      { allergen: 'Latex', severity: 'moderate', notes: 'Gloves' },
    ]);
    expect((await dbAllergies(A.clinicId, id)).map((a) => a.allergen)).toEqual(['Ibuprofen', 'Latex']); // Aspirin gone

    const r4 = await as(deskA).patch(`/patients/${id}`, { allergies: [] });
    expect(r4.status).toBe(200);
    expect(r4.body.allergies).toEqual([]);
    expect(await dbAllergies(A.clinicId, id)).toEqual([]);

    const mrn = await as(deskA).patch(`/patients/${id}`, { mrn: 'OPD-999999' });
    expect(mrn.status).toBe(400);
    expect(mrn.body.error.code).toBe('invalid');
    expect((await dbRow(A.clinicId, id))!.mrn).toBe(created.mrn);

    const empty = await as(deskA).patch(`/patients/${id}`, {});
    expect(empty.status).toBe(400);
    expect(empty.body.error.code).toBe('invalid');

    const badPhone = await as(deskA).patch(`/patients/${id}`, { phone: '12345', fullName: null });
    expect(badPhone.status).toBe(400);
    expect(Object.keys(badPhone.body.error.fields).sort()).toEqual(['fullName', 'phone']);
    expect((await dbRow(A.clinicId, id))!.phone).toBe(newPhone);

    expect((await as(deskA).patch('/patients/999999999', { city: 'Pune' })).status).toBe(404);
    expect((await as(deskA).patch('/patients/abc', { city: 'Pune' })).status).toBe(400);
  });
});

// =============================================================================================
// One patient with a known history, built once (lazily) and shared by the summary and timeline tests.
const ist = (day: string, hhmm: string) => `${day}T${hhmm}:00+05:30`;
const iso = (s: string) => new Date(s).toISOString();
interface History {
  patientId: string; doctorName: string; a1: string; a2: string; a3: string;
  rx: string; lab: string; adm: string; inv1: string; inv2: string; draft: string;
  inv1No: string; inv2No: string; draftNo: string;
}
let historyP: Promise<History> | null = null;
const history = () => (historyP ??= buildHistory());

async function buildHistory(): Promise<History> {
  const patientId = (await as(deskA).post('/patients', newPatient('Imran Shaikh', { gender: 'male' }))).body.id as string;
  const doctor = await createDoctor(db, A.clinicId, { fee: '500.00' });
  await owner.query(`insert into icd_codes (code, title, chapter)
                     values ('J06.9', 'Acute upper respiratory infection, unspecified', 'Respiratory') on conflict do nothing`);
  await owner.query(`insert into medicines (generic_name, brand_name, form, strength)
                     values ('Paracetamol', 'Dolo', 'tablet', '650 mg') on conflict do nothing`);
  const medicine = (await db.query<{ id: string }>(
    `select id from medicines where brand_name = 'Dolo' and strength = '650 mg' and form = 'tablet'`)).rows[0]!.id;

  return inClinic(db, A.clinicId, async () => {
    const one = async (text: string, params: unknown[]) => (await db.query<{ id: string }>(text, params)).rows[0]!.id;
    const doctorName = (await db.query<{ full_name: string }>('select full_name from users where id = $1', [doctor])).rows[0]!.full_name;
    const visit = (day: string, status: 'completed' | 'no_show') => one(
      `insert into appointments (clinic_id, patient_id, doctor_id, slot_start, slot_end, visit_date, token_no, source, status,
                                 checked_in_at, called_at, completed_at)
       values ($1, $2, $3, $4::timestamptz, $4::timestamptz + interval '15 min', $5, 1, 'walk_in', $6::appointment_status,
               case when $6::text = 'completed' then $4::timestamptz end,
               case when $6::text = 'completed' then $4::timestamptz + interval '5 min' end,
               case when $6::text = 'completed' then $4::timestamptz + interval '14 min' end)
       returning id`,
      [A.clinicId, patientId, doctor, ist(day, '10:00'), day, status]);
    const a1 = await visit('2026-10-05', 'completed');
    const a2 = await visit('2026-11-09', 'completed');
    const a3 = await visit('2026-11-16', 'no_show');

    const consult = await one(
      `insert into consultations (clinic_id, appointment_id, chief_complaint) values ($1, $2, 'Fever and cough') returning id`,
      [A.clinicId, a1]);
    await db.query(`insert into consultation_diagnoses (clinic_id, consultation_id, icd_code, is_primary) values ($1, $2, 'J06.9', true)`,
      [A.clinicId, consult]);
    const rx = await one(
      `insert into prescriptions (clinic_id, consultation_id, advice, created_at) values ($1, $2, 'Steam inhalation', $3) returning id`,
      [A.clinicId, consult, ist('2026-10-05', '10:20')]);
    await db.query(`insert into prescription_items (prescription_id, line_no, clinic_id, medicine_id, dose, frequency, duration_days)
                    values ($1, 1, $2, $3, '1 tab', '1-0-1', 3)`, [rx, A.clinicId, medicine]);
    const test = await one(
      `insert into lab_tests (clinic_id, code, name, price, unit) values ($1, 'CBC', 'Complete blood count', 300, 'g/dL') returning id`,
      [A.clinicId]);
    const lab = await one(
      `insert into lab_orders (clinic_id, consultation_id, status, ordered_at, collected_at, resulted_at)
       values ($1, $2, 'resulted', $3, $3::timestamptz + interval '5 min', $4) returning id`,
      [A.clinicId, consult, ist('2026-10-05', '10:15'), ist('2026-10-05', '13:00')]);
    await db.query(`insert into lab_order_items (lab_order_id, lab_test_id, clinic_id, price_at_order, result_value, is_abnormal)
                    values ($1, $2, $3, 300, '13.2', false)`, [lab, test, A.clinicId]);

    const ward = await one(`insert into wards (clinic_id, name, ward_type, daily_rate) values ($1, 'General', 'general', 1000) returning id`, [A.clinicId]);
    const bed = await one(`insert into beds (clinic_id, ward_id, bed_code) values ($1, $2, 'G-1') returning id`, [A.clinicId, ward]);
    const adm = await one(
      `insert into admissions (clinic_id, patient_id, bed_id, admitting_doctor_id, admitted_at, discharged_at)
       values ($1, $2, $3, $4, $5, $6) returning id`,
      [A.clinicId, patientId, bed, doctor, ist('2026-10-20', '09:00'), ist('2026-10-22', '09:00')]);

    // Invoices: two issued (500 with 200 paid, 300 unpaid) and one draft of 1000 that must not count.
    const invoice = async (apptId: string | null, amount: string, issuedAt: string | null, createdAt: string) => {
      const inv = await one(
        'insert into invoices (clinic_id, patient_id, appointment_id, created_at) values ($1, $2, $3, $4) returning id',
        [A.clinicId, patientId, apptId, createdAt]);
      await db.query(`insert into invoice_items (invoice_id, line_no, clinic_id, item_type, description, unit_price)
                      values ($1, 1, $2, 'consultation', 'OPD', $3)`, [inv, A.clinicId, amount]);
      if (issuedAt) await db.query(`update invoices set status = 'issued', issued_at = $2 where id = $1`, [inv, issuedAt]);
      return inv;
    };
    const inv1 = await invoice(a1, '500', ist('2026-10-05', '10:30'), ist('2026-10-05', '10:25'));
    const inv2 = await invoice(a2, '300', ist('2026-11-09', '10:30'), ist('2026-11-09', '10:25'));
    const draft = await invoice(null, '1000', null, ist('2026-11-20', '09:00'));
    await db.query(`insert into payments (clinic_id, invoice_id, amount, method, received_by, paid_at) values ($1, $2, '200', 'upi', $3, $4)`,
      [A.clinicId, inv1, A.userId, ist('2026-10-05', '10:35')]);
    const no = async (inv: string) => (await db.query<{ invoice_no: string }>('select invoice_no from invoices where id = $1', [inv])).rows[0]!.invoice_no;

    return {
      patientId, doctorName, a1, a2, a3, rx, lab, adm, inv1, inv2, draft,
      inv1No: await no(inv1), inv2No: await no(inv2), draftNo: await no(draft),
    };
  }, A.userId);
}

describe('GET /patients/:id summary', () => {
  it('equals the hand-computed answer and v_patient_visit_summary (completed visits, issued invoices only)', async () => {
    const h = await history();
    const res = await as(doctorA).get(`/patients/${h.patientId}`);
    expect(res.status).toBe(200);
    // 2 completed (no-show not counted), last on 9 Nov; billed 500 + 300 (draft 1000 excluded); paid 200.
    expect(res.body.summary).toEqual({ visits: 2, lastVisit: '2026-11-09', totalBilled: '800.00', outstanding: '600.00' });

    const view = await inClinic(db, A.clinicId, async () => (await db.query(
      `select visits::int, last_visit, lifetime_billed::text, outstanding::text from v_patient_visit_summary where patient_id = $1`,
      [h.patientId])).rows);
    expect(view).toHaveLength(1);
    expect(res.body.summary).toEqual({
      visits: view[0].visits, lastVisit: view[0].last_visit, totalBilled: view[0].lifetime_billed, outstanding: view[0].outstanding,
    });
    expect((await as(deskA).get('/patients/999999999')).status).toBe(404);
    expect((await as(deskA).get('/patients/abc')).status).toBe(400);
  });
});

describe('GET /patients/:id/timeline', () => {
  it('lists every record newest first with string money; limit=2 pages cover it exactly once; unknown id 404', async () => {
    const h = await history();
    const res = await as(deskA).get(`/patients/${h.patientId}/timeline?limit=50`);
    expect(res.status).toBe(200);
    expect(res.body.nextCursor).toBeNull();
    const items = res.body.items as { kind: string; id: string; at: string; title: string; status: string | null; detail: Record<string, unknown> }[];

    expect(items.map((e) => [e.kind, e.id, e.at])).toEqual([
      ['invoice', h.draft, iso(ist('2026-11-20', '09:00'))],
      ['appointment', h.a3, iso(ist('2026-11-16', '10:00'))],
      ['invoice', h.inv2, iso(ist('2026-11-09', '10:30'))],
      ['appointment', h.a2, iso(ist('2026-11-09', '10:00'))],
      ['admission', h.adm, iso(ist('2026-10-20', '09:00'))],
      ['lab_order', h.lab, iso(ist('2026-10-05', '13:00'))],
      ['invoice', h.inv1, iso(ist('2026-10-05', '10:30'))],
      ['prescription', h.rx, iso(ist('2026-10-05', '10:20'))],
      ['appointment', h.a1, iso(ist('2026-10-05', '10:00'))],
    ]);
    const times = items.map((e) => Date.parse(e.at));
    expect(times).toEqual([...times].sort((x, y) => y - x));

    const find = (kind: string, id: string) => items.find((e) => e.kind === kind && e.id === id)!;
    expect(find('invoice', h.inv1)).toMatchObject({
      title: `Invoice ${h.inv1No}`, status: 'partially_paid', detail: { invoiceNo: h.inv1No, total: '500.00', paid: '200.00' },
    });
    expect(find('invoice', h.inv2)).toMatchObject({ status: 'issued', detail: { invoiceNo: h.inv2No, total: '300.00', paid: '0.00' } });
    expect(find('invoice', h.draft)).toMatchObject({ status: 'draft', detail: { invoiceNo: h.draftNo, total: '1000.00', paid: '0.00' } });
    expect(find('appointment', h.a1)).toEqual({
      kind: 'appointment', id: h.a1, at: iso(ist('2026-10-05', '10:00')), title: `Visit · ${h.doctorName}`, status: 'completed',
      detail: { doctorName: h.doctorName, tokenNo: 1, chiefComplaint: 'Fever and cough', diagnosis: 'J06.9 Acute upper respiratory infection, unspecified' },
    });
    expect(find('appointment', h.a3)).toMatchObject({ status: 'no_show', detail: { chiefComplaint: null, diagnosis: null } });
    expect(find('prescription', h.rx)).toMatchObject({
      status: null,
      detail: { doctorName: h.doctorName, advice: 'Steam inhalation',
        items: [{ medicine: 'Dolo (Paracetamol 650 mg)', dose: '1 tab', frequency: '1-0-1', durationDays: 3 }] },
    });
    expect(find('lab_order', h.lab)).toMatchObject({
      status: 'resulted',
      detail: { tests: [{ code: 'CBC', name: 'Complete blood count', result: '13.2', unit: 'g/dL', isAbnormal: false }] },
    });
    expect(find('admission', h.adm)).toMatchObject({
      title: 'Admitted · General G-1', status: 'discharged', detail: { bedCode: 'G-1', wardName: 'General', dischargedAt: expect.any(String) },
    });
    for (const e of items.filter((x) => x.kind === 'invoice')) {
      expect(typeof e.detail.total).toBe('string');
      expect(typeof e.detail.paid).toBe('string');
    }

    // limit=2: five pages, same entries in the same order, no duplicates
    const paged = await allPages(deskA, `/patients/${h.patientId}/timeline?limit=2`);
    expect(paged.pages).toBe(5);
    expect(paged.items.map((e) => `${e.kind}:${e.id}`)).toEqual(items.map((e) => `${e.kind}:${e.id}`));

    expect((await as(deskA).get('/patients/999999999/timeline')).status).toBe(404);
    const bad = await as(deskA).get(`/patients/${h.patientId}/timeline?cursor=garbage`);
    expect(bad.status).toBe(400);
    expect(bad.body.error.fields).toHaveProperty('cursor');
  });
});
