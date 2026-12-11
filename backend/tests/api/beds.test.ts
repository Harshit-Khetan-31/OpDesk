// Beds and admissions: contracts/API.md "Beds and admissions" (T2.8): ward map, admit, discharge.
// Clinics A and B sign up through the API; wards and beds are inserted directly as the app role (there is no
// ward-setup route yet). Admitted_at is back-dated in the database to test billing by bed-days.
import bcrypt from 'bcryptjs';
import request from 'supertest';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app/app.js';
import { closePools } from '../../app/db/pool.js';
import { SESSION_COOKIE } from '../../app/lib/session.js';
import { appClient, inClinic } from '../helpers/db.js';

const run = Date.now().toString(36);
const PASSWORD = 'Correct#Horse9';
const app = createApp();
let db: pg.Client;

interface Session { clinicId: string; userId: string; cookie: string; slug: string }
let A: Session;
let B: Session;
let deskA: Session;
let doctorA: Session;
let patientLoginA: Session;

function cookieOf(res: request.Response): string {
  const c = ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((x) => x.startsWith(`${SESSION_COOKIE}=`));
  if (!c) throw new Error(`no cookie (status ${res.status})`);
  return c.split(';')[0]!;
}
async function signup(tag: string): Promise<Session> {
  const slug = `beds-${tag}-${run}`;
  const res = await request(app).post('/api/v1/auth/signup-clinic').send({
    clinic: { name: `Clinic ${tag}`, slug, city: 'Pune', state: 'Maharashtra' },
    owner: { fullName: `Owner ${tag}`, email: `owner@${tag}-beds-${run}.example.in`, password: PASSWORD },
  });
  if (res.status !== 201) throw new Error(`signup ${tag}: ${res.status} ${JSON.stringify(res.body)}`);
  return { clinicId: res.body.clinic.id, userId: res.body.user.id, cookie: cookieOf(res), slug };
}
async function login(o: Session, email: string): Promise<Session> {
  const res = await request(app).post('/api/v1/auth/login').send({ clinicSlug: o.slug, email, password: PASSWORD });
  return { clinicId: o.clinicId, userId: res.body.user.id, cookie: cookieOf(res), slug: o.slug };
}
async function userWithRole(o: Session, role: string, tag: string): Promise<Session> {
  const email = `${tag}@${o.clinicId}-beds-${run}.example.in`;
  const hash = await bcrypt.hash(PASSWORD, 4);
  await inClinic(db, o.clinicId, () =>
    db.query(`insert into users (clinic_id, email, password_hash, full_name, role) values ($1, $2, $3, 'Test User', $4)`,
      [o.clinicId, email, hash, role]));
  return login(o, email);
}
const get = (s: Session | undefined, url: string) => {
  const r = request(app).get(`/api/v1${url}`);
  return s ? r.set('Cookie', s.cookie) : r;
};
const post = (s: Session | undefined, url: string, body?: object) => {
  const r = request(app).post(`/api/v1${url}`);
  const r2 = s ? r.set('Cookie', s.cookie) : r;
  return body === undefined ? r2 : r2.send(body);
};
const expectStatus = (res: request.Response, status: number) =>
  expect(res.status, `got ${res.status} ${JSON.stringify(res.body)}`).toBe(status);
const q = <T extends pg.QueryResultRow>(o: Session, text: string, params: unknown[] = []) =>
  inClinic(db, o.clinicId, async () => (await db.query<T>(text, params)).rows);

// ---- fixtures ---------------------------------------------------------------------------------
let seq = 0;
async function makeDoctor(o: Session): Promise<{ id: string; fullName: string }> {
  const tag = `d${++seq}`;
  const dept = await post(o, '/departments', { name: `Medicine ${tag}` });
  expectStatus(dept, 201);
  const fullName = `Dr. Ward ${tag}`;
  const res = await post(o, '/doctors', {
    fullName, email: `${tag}.${o.clinicId}@${run}.example.in`, password: PASSWORD, departmentId: dept.body.id,
    medicalRegNo: `MMC-${o.clinicId}-${tag}-${run}`, qualification: 'MBBS', consultationFee: '500', slotMinutes: 15,
  });
  expectStatus(res, 201);
  return { id: res.body.id, fullName };
}
let phoneSeq = Number(Date.now() % 100_000_000);
async function makePatient(o: Session): Promise<{ id: string; fullName: string; mrn: string }> {
  const fullName = `Ward Patient ${++seq}`;
  const phone = `8${String(++phoneSeq % 1_000_000_000).padStart(9, '0')}`;
  const res = await post(o, '/patients', { fullName, gender: 'male', dateOfBirth: '1970-03-02', phone });
  expectStatus(res, 201);
  return { id: res.body.id, fullName, mrn: res.body.mrn };
}
/** A ward with `n` active beds `<prefix>-01…`. Returns ward id and bed ids. */
async function makeWard(o: Session, name: string, rate: string, prefix: string, n: number) {
  return inClinic(db, o.clinicId, async () => {
    const w = (await db.query<{ id: string }>(
      `insert into wards (clinic_id, name, ward_type, daily_rate) values ($1, $2, 'general', $3) returning id::text`,
      [o.clinicId, name, rate])).rows[0]!.id;
    const beds: string[] = [];
    for (let i = 1; i <= n; i++) {
      beds.push((await db.query<{ id: string }>(
        `insert into beds (clinic_id, ward_id, bed_code) values ($1, $2, $3) returning id::text`,
        [o.clinicId, w, `${prefix}-${String(i).padStart(2, '0')}`])).rows[0]!.id);
    }
    return { id: w, beds };
  });
}

let docA: { id: string; fullName: string };
let docB: { id: string; fullName: string };
let wardA: { id: string; beds: string[] };
let wardB: { id: string; beds: string[] };

beforeAll(async () => {
  db = await appClient();
  A = await signup('a');
  B = await signup('b');
  deskA = await userWithRole(A, 'receptionist', 'desk');
  patientLoginA = await userWithRole(A, 'patient', 'pat');
  docA = await makeDoctor(A);
  docB = await makeDoctor(B);
  doctorA = await login(A, `d1.${A.clinicId}@${run}.example.in`);
  wardA = await makeWard(A, 'General Ward', '1200.00', 'G', 4);
  wardB = await makeWard(B, 'General Ward', '1500.00', 'G', 2);
}, 60_000);

afterAll(async () => {
  await db.end();
  await closePools();
});

describe('GET /wards', () => {
  it('maps every active bed, free or occupied, with the current admission', async () => {
    const p = await makePatient(A);
    const adm = await post(deskA, '/admissions', { patientId: p.id, bedId: wardA.beds[1], admittingDoctorId: docA.id, reason: 'Dengue, platelets 60k' });
    expectStatus(adm, 201);
    // an inactive bed is left out
    await q(A, `update beds set is_active = false where id = $1`, [wardA.beds[3]]);

    const res = await get(doctorA, '/wards');
    expectStatus(res, 200);
    const ward = res.body.items.find((w: { id: string }) => w.id === wardA.id);
    expect(ward).toMatchObject({ name: 'General Ward', wardType: 'general', dailyRate: '1200.00', total: 3, occupied: 1, free: 2 });
    expect(ward.beds.map((b: { bedCode: string }) => b.bedCode)).toEqual(['G-01', 'G-02', 'G-03']);
    expect(ward.beds[0].admission).toBeNull();
    expect(ward.beds[1].admission).toMatchObject({
      id: adm.body.id, patient: { id: p.id, fullName: p.fullName, mrn: p.mrn }, bedCode: 'G-02', wardName: 'General Ward',
      admittingDoctor: { id: docA.id, fullName: docA.fullName }, reason: 'Dengue, platelets 60k', daysSoFar: 1,
    });

    // clean up for the next tests
    expectStatus(await post(A, `/admissions/${adm.body.id}/discharge`), 200);
    await q(A, `update beds set is_active = true where id = $1`, [wardA.beds[3]]);
  });

  it('shows only the caller clinic, and needs a staff session', async () => {
    const res = await get(B, '/wards');
    expectStatus(res, 200);
    expect(res.body.items.map((w: { id: string }) => w.id)).toEqual([wardB.id]);
    expectStatus(await get(undefined, '/wards'), 401);
    expectStatus(await get(patientLoginA, '/wards'), 403);
  });
});

describe('POST /admissions', () => {
  it('admits, and refuses a second patient on an occupied bed with 409 bed_occupied', async () => {
    const p1 = await makePatient(A);
    const p2 = await makePatient(A);
    const first = await post(doctorA, '/admissions', { patientId: p1.id, bedId: wardA.beds[0], admittingDoctorId: docA.id });
    expectStatus(first, 201);
    expect(first.body).toMatchObject({ bedId: wardA.beds[0], bedCode: 'G-01', reason: null, daysSoFar: 1 });

    const second = await post(deskA, '/admissions', { patientId: p2.id, bedId: wardA.beds[0], admittingDoctorId: docA.id });
    expectStatus(second, 409);
    expect(second.body.error.code).toBe('bed_occupied');

    // the same patient cannot lie in two beds
    const twice = await post(deskA, '/admissions', { patientId: p1.id, bedId: wardA.beds[2], admittingDoctorId: docA.id });
    expectStatus(twice, 409);
    expect(twice.body.error.code).toBe('patient_admitted');

    expectStatus(await post(A, `/admissions/${first.body.id}/discharge`), 200);
  });

  it('two parallel admissions to one bed → exactly one 201 and one 409', async () => {
    const [p1, p2] = [await makePatient(A), await makePatient(A)];
    const results = await Promise.all([p1, p2].map((p) =>
      post(deskA, '/admissions', { patientId: p.id, bedId: wardA.beds[2], admittingDoctorId: docA.id })));
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    const open = await q<{ n: string }>(A, `select count(*)::text as n from admissions where bed_id = $1 and discharged_at is null`, [wardA.beds[2]]);
    expect(open[0]!.n).toBe('1');
    const winner = results.find((r) => r.status === 201)!;
    expectStatus(await post(A, `/admissions/${winner.body.id}/discharge`), 200);
  });

  it('refuses an inactive bed, bad bodies, and anything from another clinic', async () => {
    const p = await makePatient(A);
    await q(A, `update beds set is_active = false where id = $1`, [wardA.beds[3]]);
    const inactive = await post(deskA, '/admissions', { patientId: p.id, bedId: wardA.beds[3], admittingDoctorId: docA.id });
    expectStatus(inactive, 409);
    expect(inactive.body.error.code).toBe('bed_inactive');
    await q(A, `update beds set is_active = true where id = $1`, [wardA.beds[3]]);

    const bad = await post(deskA, '/admissions', { patientId: 'x', bedId: wardA.beds[3], reason: '' });
    expectStatus(bad, 400);
    expect(Object.keys(bad.body.error.fields)).toEqual(expect.arrayContaining(['patientId', 'admittingDoctorId', 'reason']));

    const pB = await makePatient(B);
    for (const body of [
      { patientId: p.id, bedId: wardB.beds[0], admittingDoctorId: docA.id }, // B's bed
      { patientId: pB.id, bedId: wardA.beds[3], admittingDoctorId: docA.id }, // B's patient
      { patientId: p.id, bedId: wardA.beds[3], admittingDoctorId: docB.id }, // B's doctor
    ]) {
      const res = await post(deskA, '/admissions', body);
      expectStatus(res, 404);
    }
    const open = await q<{ n: string }>(A, `select count(*)::text as n from admissions where patient_id = $1`, [p.id]);
    expect(open[0]!.n).toBe('0');
    expectStatus(await post(patientLoginA, '/admissions', { patientId: p.id, bedId: wardA.beds[3], admittingDoctorId: docA.id }), 403);
  });
});

describe('POST /admissions/:id/discharge', () => {
  it('bills bed-days × ward rate on one issued invoice and frees the bed', async () => {
    const p = await makePatient(A);
    const adm = await post(deskA, '/admissions', { patientId: p.id, bedId: wardA.beds[3], admittingDoctorId: docA.id });
    expectStatus(adm, 201);
    // 2 days 3 hours ago → 3 started days
    await q(A, `update admissions set admitted_at = now() - interval '2 days 3 hours' where id = $1`, [adm.body.id]);

    const res = await post(deskA, `/admissions/${adm.body.id}/discharge`);
    expectStatus(res, 200);
    expect(res.body).toMatchObject({ days: 3, total: '3600.00' });
    expect(res.body.invoiceNo).toMatch(/^INV-\d{4}-\d{6,}$/);

    const inv = await get(deskA, `/invoices/${res.body.invoiceId}`);
    expectStatus(inv, 200);
    expect(inv.body).toMatchObject({ status: 'issued', admissionId: adm.body.id, total: '3600.00', amountDue: '3600.00', patient: { id: p.id } });
    expect(inv.body.items).toEqual([
      { lineNo: 1, itemType: 'bed', description: 'General Ward bed G-04, 3 days', quantity: '3.00', unitPrice: '1200.00', amount: '3600.00' },
    ]);

    const map = await get(deskA, '/wards');
    const bed = map.body.items.find((w: { id: string }) => w.id === wardA.id).beds.find((b: { id: string }) => b.id === wardA.beds[3]);
    expect(bed.admission).toBeNull();

    const again = await post(deskA, `/admissions/${adm.body.id}/discharge`);
    expectStatus(again, 409);
    expect(again.body.error.code).toBe('already_discharged');
    const invoices = await q<{ n: string }>(A, `select count(*)::text as n from invoices where admission_id = $1`, [adm.body.id]);
    expect(invoices[0]!.n).toBe('1');
  });

  it('a stay under a day bills one day', async () => {
    const p = await makePatient(A);
    const adm = await post(deskA, '/admissions', { patientId: p.id, bedId: wardA.beds[0], admittingDoctorId: docA.id });
    expectStatus(adm, 201);
    await q(A, `update admissions set admitted_at = now() - interval '5 hours' where id = $1`, [adm.body.id]);
    const res = await post(A, `/admissions/${adm.body.id}/discharge`);
    expectStatus(res, 200);
    expect(res.body).toMatchObject({ days: 1, total: '1200.00' });
  });

  it('doctors cannot discharge; other clinics get 404; unknown id 404', async () => {
    const p = await makePatient(A);
    const adm = await post(deskA, '/admissions', { patientId: p.id, bedId: wardA.beds[1], admittingDoctorId: docA.id });
    expectStatus(adm, 201);
    expectStatus(await post(doctorA, `/admissions/${adm.body.id}/discharge`), 403);
    expectStatus(await post(B, `/admissions/${adm.body.id}/discharge`), 404);
    expectStatus(await post(A, `/admissions/999999999/discharge`), 404);
    expectStatus(await post(A, `/admissions/abc/discharge`), 400);
    const still = await q<{ discharged_at: string | null }>(A, `select discharged_at from admissions where id = $1`, [adm.body.id]);
    expect(still[0]!.discharged_at).toBeNull();
    expectStatus(await post(A, `/admissions/${adm.body.id}/discharge`), 200);
  });
});
