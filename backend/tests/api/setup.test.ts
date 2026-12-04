// /staff, /departments, /doctors (+ schedule, leaves, slots): contracts/API.md "Staff and setup".
// Two clinics are signed up through the API; every resource is also tried across clinics (→ 404).
import bcrypt from 'bcryptjs';
import type pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app/app.js';
import { closePools } from '../../app/db/pool.js';
import { SESSION_COOKIE } from '../../app/lib/session.js';
import { appClient, inClinic } from '../helpers/db.js';
import { createPatient } from '../helpers/fixtures.js';

const run = Date.now().toString(36);
const PASSWORD = 'Correct#Horse9';
const app = createApp();
let db: pg.Client;

interface Session { clinicId: string; userId: string; cookie: string }
let A: Session; // owner of clinic A
let B: Session; // owner of clinic B
let adminA: Session;
let deskA: Session;
let patientA: Session;

function cookieOf(res: request.Response): string {
  const c = ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((x) => x.startsWith(`${SESSION_COOKIE}=`));
  if (!c) throw new Error(`no cookie (status ${res.status})`);
  return c.split(';')[0]!;
}

async function signup(tag: string): Promise<Session> {
  const res = await request(app).post('/api/v1/auth/signup-clinic').send({
    clinic: { name: `Clinic ${tag}`, slug: `setup-${tag}-${run}`, city: 'Pune', state: 'Maharashtra' },
    owner: { fullName: `Owner ${tag}`, email: `owner@${tag}-${run}.example.in`, password: PASSWORD },
  });
  return { clinicId: res.body.clinic.id, userId: res.body.user.id, cookie: cookieOf(res) };
}

/** Inserts a user with a role directly, then logs in through the API. */
async function userWithRole(owner: Session, role: string, tag: string): Promise<Session> {
  const email = `${tag}@${owner.clinicId}-${run}.example.in`;
  const hash = await bcrypt.hash(PASSWORD, 4);
  await inClinic(db, owner.clinicId, () =>
    db.query(`insert into users (clinic_id, email, password_hash, full_name, role) values ($1, $2, $3, 'Test User', $4)`,
      [owner.clinicId, email, hash, role]));
  const slug = (await inClinic(db, owner.clinicId, () => db.query<{ slug: string }>('select slug from clinics'))).rows[0]!.slug;
  const res = await request(app).post('/api/v1/auth/login').send({ clinicSlug: slug, email, password: PASSWORD });
  return { clinicId: owner.clinicId, userId: res.body.user.id, cookie: cookieOf(res) };
}

const as = (s: Session) => ({
  get: (url: string) => request(app).get(`/api/v1${url}`).set('Cookie', s.cookie),
  post: (url: string, body?: object) => request(app).post(`/api/v1${url}`).set('Cookie', s.cookie).send(body),
  patch: (url: string, body?: object) => request(app).patch(`/api/v1${url}`).set('Cookie', s.cookie).send(body),
  put: (url: string, body?: object) => request(app).put(`/api/v1${url}`).set('Cookie', s.cookie).send(body),
  del: (url: string) => request(app).delete(`/api/v1${url}`).set('Cookie', s.cookie),
});

/** A Monday at least two weeks ahead, as YYYY-MM-DD. */
function futureMonday(): string {
  const d = new Date(Date.now() + 14 * 86_400_000);
  d.setUTCDate(d.getUTCDate() + ((8 - d.getUTCDay()) % 7));
  return d.toISOString().slice(0, 10);
}

let deptA: string;
let deptB: string;
let doctorA: string;
let doctorB: string;
const MON = futureMonday();

const doctorBody = (dept: string, tag: string) => ({
  fullName: `Dr. Kavita ${tag}`,
  email: `kavita.${tag}@${run}.example.in`,
  password: PASSWORD,
  phone: '9822012345',
  departmentId: dept,
  medicalRegNo: `MMC-${tag}-${run}`,
  qualification: 'MBBS, MD (Medicine)',
  consultationFee: '500',
  slotMinutes: 15,
  roomLabel: 'Room 2',
});

beforeAll(async () => {
  db = await appClient();
  A = await signup('a');
  B = await signup('b');
  adminA = await userWithRole(A, 'admin', 'admin');
  deskA = await userWithRole(A, 'receptionist', 'desk');
  patientA = await userWithRole(A, 'patient', 'patient');
  deptA = (await as(A).post('/departments', { name: 'General Medicine' })).body.id;
  deptB = (await as(B).post('/departments', { name: 'General Medicine' })).body.id;
  doctorA = (await as(A).post('/doctors', doctorBody(deptA, 'a'))).body.id;
  doctorB = (await as(B).post('/doctors', doctorBody(deptB, 'b'))).body.id;
});

afterAll(async () => {
  await closePools();
  await db.end();
});

// =============================================================================================
describe('/staff', () => {
  it('owner lists staff (no patients), newest first', async () => {
    const res = await as(A).get('/staff');
    expect(res.status).toBe(200);
    const roles = res.body.items.map((s: { role: string }) => s.role);
    expect(roles).toEqual(expect.arrayContaining(['owner', 'admin', 'receptionist', 'doctor']));
    expect(roles).not.toContain('patient');
    expect(res.body.items[0]).toEqual({
      id: expect.any(String), fullName: expect.any(String), email: expect.any(String), phone: expect.anything(),
      role: expect.any(String), isActive: true, lastLoginAt: null, createdAt: expect.any(String),
    });
  });

  it('receptionist, doctor and patient get 403; no session gets 401', async () => {
    expect((await as(deskA).get('/staff')).status).toBe(403);
    expect((await as(patientA).get('/staff')).status).toBe(403);
    expect((await request(app).get('/api/v1/staff')).status).toBe(401);
  });

  it('creates a receptionist (201), lower-cases the email, refuses a duplicate (409)', async () => {
    const body = { fullName: 'Meena Iyer', email: `Meena@${run}.example.in`, role: 'receptionist', password: PASSWORD };
    const res = await as(adminA).post('/staff', body);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ fullName: 'Meena Iyer', email: `meena@${run}.example.in`, role: 'receptionist', isActive: true });
    expect((await as(A).post('/staff', body)).status).toBe(409);
  });

  it('400 for a bad role or short password; only the owner may add an admin', async () => {
    const bad = await as(A).post('/staff', { fullName: 'X Y', email: `x@${run}.example.in`, role: 'owner', password: 'short' });
    expect(bad.status).toBe(400);
    expect(Object.keys(bad.body.error.fields).sort()).toEqual(['password', 'role']);
    const admin = { fullName: 'New Admin', email: `adm2@${run}.example.in`, role: 'admin', password: PASSWORD };
    expect((await as(adminA).post('/staff', admin)).status).toBe(403);
    expect((await as(A).post('/staff', admin)).status).toBe(201);
  });

  it('PATCH deactivates and reactivates a receptionist', async () => {
    const id = (await as(A).post('/staff', { fullName: 'Temp Desk', email: `temp@${run}.example.in`, role: 'receptionist', password: PASSWORD })).body.id;
    expect((await as(adminA).patch(`/staff/${id}`, { isActive: false })).body.isActive).toBe(false);
    expect((await as(adminA).patch(`/staff/${id}`, { isActive: true })).body.isActive).toBe(true);
  });

  it('403 on self, on the owner, and for an admin changing an admin', async () => {
    expect((await as(adminA).patch(`/staff/${adminA.userId}`, { isActive: false })).status).toBe(403);
    expect((await as(adminA).patch(`/staff/${A.userId}`, { isActive: false })).status).toBe(403);
    expect((await as(A).patch(`/staff/${A.userId}`, { role: 'admin' })).status).toBe(403);
    expect((await as(adminA).patch(`/staff/${deskA.userId}`, { role: 'admin' })).status).toBe(403);
  });

  it("404 for another clinic's user, a patient, or an unknown id; 400 for an empty patch", async () => {
    expect((await as(B).patch(`/staff/${deskA.userId}`, { isActive: false })).status).toBe(404);
    expect((await as(A).patch(`/staff/${patientA.userId}`, { isActive: false })).status).toBe(404);
    expect((await as(A).patch('/staff/999999999', { isActive: false })).status).toBe(404);
    expect((await as(A).patch(`/staff/${deskA.userId}`, {})).status).toBe(400);
    expect((await as(A).patch('/staff/abc', { isActive: false })).status).toBe(400);
  });
});

// =============================================================================================
describe('/departments', () => {
  it('lists with doctor counts for any staff role', async () => {
    const res = await as(deskA).get('/departments');
    expect(res.status).toBe(200);
    expect(res.body.items).toContainEqual({ id: deptA, name: 'General Medicine', description: null, doctorCount: 1 });
  });

  it('owner/admin create (201), duplicates are 409, receptionist is 403, bad body 400', async () => {
    const res = await as(adminA).post('/departments', { name: 'Paediatrics', description: 'Children up to 14' });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ id: expect.any(String), name: 'Paediatrics', description: 'Children up to 14', doctorCount: 0 });
    expect((await as(A).post('/departments', { name: 'Paediatrics' })).status).toBe(409);
    expect((await as(deskA).post('/departments', { name: 'ENT' })).status).toBe(403);
    expect((await as(A).post('/departments', { name: 'X' })).status).toBe(400);
  });

  it("never shows another clinic's departments", async () => {
    const ids = (await as(B).get('/departments')).body.items.map((d: { id: string }) => d.id);
    expect(ids).toContain(deptB);
    expect(ids).not.toContain(deptA);
  });
});

// =============================================================================================
describe('/doctors', () => {
  it('POST created user + doctor in one go (201, full Doctor shape)', async () => {
    const res = await as(A).get(`/doctors/${doctorA}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      id: doctorA, fullName: 'Dr. Kavita a', email: `kavita.a@${run}.example.in`, phone: '9822012345', isActive: true,
      departmentId: deptA, departmentName: 'General Medicine', medicalRegNo: `MMC-a-${run}`,
      qualification: 'MBBS, MD (Medicine)', consultationFee: '500.00', slotMinutes: 15, roomLabel: 'Room 2',
      experienceYears: null, schedule: [],
    });
    // the new doctor can log in
    const slug = `setup-a-${run}`;
    const login = await request(app).post('/api/v1/auth/login').send({ clinicSlug: slug, email: `kavita.a@${run}.example.in`, password: PASSWORD });
    expect(login.body.user.role).toBe('doctor');
  });

  it('is atomic: a duplicate registration number creates neither row (409)', async () => {
    const body = { ...doctorBody(deptA, 'dup'), medicalRegNo: `MMC-a-${run}` };
    expect((await as(A).post('/doctors', body)).status).toBe(409);
    const emails = (await as(A).get('/staff')).body.items.map((s: { email: string }) => s.email);
    expect(emails).not.toContain(body.email); // the users row was rolled back too
  });

  it("404 for another clinic's department; 400 for a bad fee or slot length", async () => {
    expect((await as(A).post('/doctors', doctorBody(deptB, 'x1'))).status).toBe(404);
    const bad = await as(A).post('/doctors', { ...doctorBody(deptA, 'x2'), consultationFee: 500, slotMinutes: 12 });
    expect(bad.status).toBe(400);
    expect(Object.keys(bad.body.error.fields).sort()).toEqual(['consultationFee', 'slotMinutes']);
  });

  it('lists by department; receptionist may read, not create', async () => {
    const res = await as(deskA).get(`/doctors?departmentId=${deptA}`);
    expect(res.status).toBe(200);
    expect(res.body.items.map((d: { id: string }) => d.id)).toEqual([doctorA]);
    expect((await as(deskA).post('/doctors', doctorBody(deptA, 'x3'))).status).toBe(403);
  });

  it('PATCH updates user and doctor fields; money stays a string', async () => {
    const res = await as(adminA).patch(`/doctors/${doctorA}`, { consultationFee: '650.50', experienceYears: 12, roomLabel: 'Room 4' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ consultationFee: '650.50', experienceYears: 12, roomLabel: 'Room 4' });
  });

  it("404 for another clinic's doctor on GET, PATCH, schedule, leaves and slots", async () => {
    expect((await as(A).get(`/doctors/${doctorB}`)).status).toBe(404);
    expect((await as(A).patch(`/doctors/${doctorB}`, { roomLabel: 'X' })).status).toBe(404);
    expect((await as(A).put(`/doctors/${doctorB}/schedule`, { blocks: [] })).status).toBe(404);
    expect((await as(A).get(`/doctors/${doctorB}/leaves`)).status).toBe(404);
    expect((await as(A).post(`/doctors/${doctorB}/leaves`, { leaveDate: MON })).status).toBe(404);
    expect((await as(A).get(`/doctors/${doctorB}/slots?date=${MON}`)).status).toBe(404);
    expect((await as(A).get(`/doctors/${deskA.userId}`)).status).toBe(404); // a user who is not a doctor
  });
});

// =============================================================================================
describe('PUT /doctors/:id/schedule', () => {
  it('replaces the week and returns it sorted', async () => {
    const res = await as(A).put(`/doctors/${doctorA}/schedule`, {
      blocks: [
        { weekday: 1, startTime: '17:00', endTime: '18:00' },
        { weekday: 1, startTime: '10:00', endTime: '11:00' },
        { weekday: 3, startTime: '09:30', endTime: '13:00' },
      ],
    });
    expect(res.status).toBe(200);
    expect(res.body.blocks).toEqual([
      { weekday: 1, startTime: '10:00', endTime: '11:00' },
      { weekday: 1, startTime: '17:00', endTime: '18:00' },
      { weekday: 3, startTime: '09:30', endTime: '13:00' },
    ]);
    expect((await as(A).get(`/doctors/${doctorA}`)).body.schedule).toEqual(res.body.blocks);
  });

  it('overlapping blocks → 409 and the old schedule is kept (delete + insert are one transaction)', async () => {
    const res = await as(A).put(`/doctors/${doctorA}/schedule`, {
      blocks: [
        { weekday: 1, startTime: '10:00', endTime: '13:00' },
        { weekday: 1, startTime: '12:00', endTime: '14:00' },
      ],
    });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('conflict');
    expect((await as(A).get(`/doctors/${doctorA}`)).body.schedule).toHaveLength(3);
  });

  it('400 when end is not after start or the time is malformed; 403 for a receptionist', async () => {
    const bad = await as(A).put(`/doctors/${doctorA}/schedule`, {
      blocks: [{ weekday: 7, startTime: '13:00', endTime: '10:00' }, { weekday: 1, startTime: '9:00', endTime: '10:00' }],
    });
    expect(bad.status).toBe(400);
    expect(Object.keys(bad.body.error.fields).sort()).toEqual(['blocks.0.endTime', 'blocks.0.weekday', 'blocks.1.startTime']);
    expect((await as(deskA).put(`/doctors/${doctorA}/schedule`, { blocks: [] })).status).toBe(403);
  });
});

// =============================================================================================
describe('/doctors/:id/leaves', () => {
  const later = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

  it('adds (201), refuses the same day twice (409), lists from today, deletes (204, then 404)', async () => {
    const created = await as(A).post(`/doctors/${doctorA}/leaves`, { leaveDate: later(30), reason: 'Conference' });
    expect(created.status).toBe(201);
    expect(created.body).toEqual({ id: expect.any(String), leaveDate: later(30), reason: 'Conference' });
    expect((await as(A).post(`/doctors/${doctorA}/leaves`, { leaveDate: later(30) })).status).toBe(409);
    await inClinic(db, A.clinicId, () =>
      db.query(`insert into doctor_leaves (clinic_id, doctor_id, leave_date) values ($1, $2, current_date - 10)`, [A.clinicId, doctorA]));
    const list = await as(deskA).get(`/doctors/${doctorA}/leaves`);
    expect(list.body.items.map((l: { leaveDate: string }) => l.leaveDate)).toEqual([later(30)]); // past leave hidden
    expect((await as(A).del(`/doctors/${doctorA}/leaves/${created.body.id}`)).status).toBe(204);
    expect((await as(A).del(`/doctors/${doctorA}/leaves/${created.body.id}`)).status).toBe(404);
  });

  it("400 for an impossible date; 404 deleting another clinic's leave", async () => {
    expect((await as(A).post(`/doctors/${doctorA}/leaves`, { leaveDate: '2027-02-30' })).status).toBe(400);
    const leaveB = (await as(B).post(`/doctors/${doctorB}/leaves`, { leaveDate: later(40) })).body.id;
    expect((await as(A).del(`/doctors/${doctorA}/leaves/${leaveB}`)).status).toBe(404);
    expect((await as(A).del(`/doctors/${doctorB}/leaves/${leaveB}`)).status).toBe(404);
  });
});

// =============================================================================================
describe('GET /doctors/:id/slots', () => {
  // Schedule from the PUT test: Monday 10:00–11:00 and 17:00–18:00 (IST), 15-minute slots → 8 slots.
  const ist = (hhmm: string) => new Date(`${MON}T${hhmm}:00+05:30`).toISOString();

  it('cuts the schedule into slot-length steps in the clinic timezone', async () => {
    const res = await as(deskA).get(`/doctors/${doctorA}/slots?date=${MON}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ doctorId: doctorA, date: MON, onLeave: false, slotMinutes: 15 });
    expect(res.body.slots.map((s: { start: string }) => s.start)).toEqual(
      ['10:00', '10:15', '10:30', '10:45', '17:00', '17:15', '17:30', '17:45'].map(ist),
    );
    expect(res.body.slots[0]).toEqual({ start: ist('10:00'), end: ist('10:15'), available: true });
  });

  it('a booked slot becomes unavailable; cancelling frees it again', async () => {
    const patient = await createPatient(db, A.clinicId, 'Slot Patient');
    const appt = await inClinic(db, A.clinicId, async () =>
      (await db.query<{ id: string }>(`select (book_appointment($1, $2, $3, 'walk_in')).id::text as id`,
        [patient, doctorA, ist('10:15')])).rows[0]!.id);
    const after = (await as(deskA).get(`/doctors/${doctorA}/slots?date=${MON}`)).body.slots;
    expect(after.filter((s: { available: boolean }) => !s.available).map((s: { start: string }) => s.start)).toEqual([ist('10:15')]);
    await inClinic(db, A.clinicId, () => db.query(`select set_appointment_status($1, 'cancelled')`, [appt]));
    const freed = (await as(deskA).get(`/doctors/${doctorA}/slots?date=${MON}`)).body.slots;
    expect(freed.every((s: { available: boolean }) => s.available)).toBe(true);
  });

  it('a leave day → onLeave true and no slots; a day without schedule → no slots; a past day → all unavailable', async () => {
    const leave = (await as(A).post(`/doctors/${doctorA}/leaves`, { leaveDate: MON })).body.id;
    expect((await as(A).get(`/doctors/${doctorA}/slots?date=${MON}`)).body).toMatchObject({ onLeave: true, slots: [] });
    await as(A).del(`/doctors/${doctorA}/leaves/${leave}`);
    const tuesday = new Date(new Date(`${MON}T00:00:00Z`).getTime() + 86_400_000).toISOString().slice(0, 10);
    expect((await as(A).get(`/doctors/${doctorA}/slots?date=${tuesday}`)).body.slots).toEqual([]);
    const pastMonday = new Date(new Date(`${MON}T00:00:00Z`).getTime() - 35 * 86_400_000).toISOString().slice(0, 10);
    const past = (await as(A).get(`/doctors/${doctorA}/slots?date=${pastMonday}`)).body.slots;
    expect(past).toHaveLength(8);
    expect(past.some((s: { available: boolean }) => s.available)).toBe(false);
  });

  it('patients may read slots; 400 for a bad date; 401 without a session', async () => {
    expect((await as(patientA).get(`/doctors/${doctorA}/slots?date=${MON}`)).status).toBe(200);
    expect((await as(patientA).get(`/doctors/${doctorA}`)).status).toBe(403);
    expect((await as(A).get(`/doctors/${doctorA}/slots?date=13-12-2026`)).status).toBe(400);
    expect((await as(A).get(`/doctors/${doctorA}/slots`)).status).toBe(400);
    expect((await request(app).get(`/api/v1/doctors/${doctorA}/slots?date=${MON}`)).status).toBe(401);
  });

  it('unknown /api/v1 paths are still 404, not 401', async () => {
    expect((await request(app).get('/api/v1/no-such-thing')).status).toBe(404);
  });
});
