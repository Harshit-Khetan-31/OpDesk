// /appointments (booking, status machine, day list): contracts/API.md "Appointments and queue".
// Clinics A and B (and C for the exact day list) are signed up through the API; doctors, schedules and leaves
// are created through the API too. Every test makes its own doctor(s), so token numbers and slots never
// depend on the order the tests run in.
import bcrypt from 'bcryptjs';
import type pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app/app.js';
import { appPool, closePools } from '../../app/db/pool.js';
import { SESSION_COOKIE } from '../../app/lib/session.js';
import { appClient, inClinic } from '../helpers/db.js';
import { insertAppointment } from '../helpers/fixtures.js';

const run = Date.now().toString(36);
const PASSWORD = 'Correct#Horse9';
const app = createApp();
let db: pg.Client;

interface Session { clinicId: string; userId: string; cookie: string; slug: string }
let A: Session; // owner of clinic A
let B: Session; // owner of clinic B
let deskA: Session;
let deptA: string;
let deptB: string;

function cookieOf(res: request.Response): string {
  const c = ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((x) => x.startsWith(`${SESSION_COOKIE}=`));
  if (!c) throw new Error(`no cookie (status ${res.status})`);
  return c.split(';')[0]!;
}

async function signup(tag: string): Promise<Session> {
  const slug = `appt-${tag}-${run}`;
  const res = await request(app).post('/api/v1/auth/signup-clinic').send({
    clinic: { name: `Clinic ${tag}`, slug, city: 'Pune', state: 'Maharashtra' },
    owner: { fullName: `Owner ${tag}`, email: `owner@${tag}-${run}.example.in`, password: PASSWORD },
  });
  return { clinicId: res.body.clinic.id, userId: res.body.user.id, cookie: cookieOf(res), slug };
}

async function login(o: Session, email: string): Promise<Session> {
  const res = await request(app).post('/api/v1/auth/login').send({ clinicSlug: o.slug, email, password: PASSWORD });
  return { clinicId: o.clinicId, userId: res.body.user.id, cookie: cookieOf(res), slug: o.slug };
}

/** Inserts a user with a role directly, then logs in through the API. */
async function userWithRole(o: Session, role: string, tag: string): Promise<Session> {
  const email = `${tag}@${o.clinicId}-${run}.example.in`;
  const hash = await bcrypt.hash(PASSWORD, 4);
  await inClinic(db, o.clinicId, () =>
    db.query(`insert into users (clinic_id, email, password_hash, full_name, role) values ($1, $2, $3, 'Test User', $4)`,
      [o.clinicId, email, hash, role]));
  return login(o, email);
}

const as = (s: Session) => ({
  get: (url: string) => request(app).get(`/api/v1${url}`).set('Cookie', s.cookie),
  post: (url: string, body?: object) => request(app).post(`/api/v1${url}`).set('Cookie', s.cookie).send(body),
  put: (url: string, body?: object) => request(app).put(`/api/v1${url}`).set('Cookie', s.cookie).send(body),
});

// ---- dates -----------------------------------------------------------------------------------
/** A Monday at least two weeks ahead, as YYYY-MM-DD. */
function futureMonday(): string {
  const d = new Date(Date.now() + 14 * 86_400_000);
  d.setUTCDate(d.getUTCDate() + ((8 - d.getUTCDay()) % 7));
  return d.toISOString().slice(0, 10);
}
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const MON = futureMonday();
const MON2 = addDays(MON, 7);
/** Wall-clock time in the clinic timezone (Asia/Kolkata) as an ISO string with offset. */
const ist = (day: string, hhmm: string) => `${day}T${hhmm}:00+05:30`;
const iso = (s: string) => new Date(s).toISOString();

// Monday 00:00–01:00 (its UTC date is the Sunday before) and 10:00–12:00, IST.
const MONDAY_BLOCKS = [
  { weekday: 1, startTime: '00:00', endTime: '01:00' },
  { weekday: 1, startTime: '10:00', endTime: '12:00' },
];

// ---- fixtures through the API -----------------------------------------------------------------
let docSeq = 0;
interface Doctor { id: string; fullName: string; email: string; room: string | null }
async function makeDoctor(o: Session, dept: string, opts: { name?: string; slotMinutes?: number; room?: string } = {}): Promise<Doctor> {
  const tag = `d${++docSeq}`;
  const fullName = opts.name ?? `Dr. Test ${tag}`;
  const email = `${tag}.${o.clinicId}@${run}.example.in`;
  const res = await as(o).post('/doctors', {
    fullName, email, password: PASSWORD, departmentId: dept, medicalRegNo: `MMC-${o.clinicId}-${tag}-${run}`,
    qualification: 'MBBS', consultationFee: '500', slotMinutes: opts.slotMinutes ?? 15,
    ...(opts.room ? { roomLabel: opts.room } : {}),
  });
  expect(res.status).toBe(201);
  const sched = await as(o).put(`/doctors/${res.body.id}/schedule`, { blocks: MONDAY_BLOCKS });
  expect(sched.status).toBe(200);
  return { id: res.body.id, fullName, email, room: opts.room ?? null };
}

let phoneSeq = Number(Date.now() % 100_000_000);
const nextPhone = () => `7${String(++phoneSeq % 1_000_000_000).padStart(9, '0')}`;
interface Patient { id: string; fullName: string; mrn: string }
async function makePatient(o: Session, fullName: string): Promise<Patient> {
  const res = await as(o).post('/patients', { fullName, gender: 'female', dateOfBirth: '1990-05-14', phone: nextPhone() });
  expect(res.status).toBe(201);
  return { id: res.body.id, fullName, mrn: res.body.mrn };
}

const book = (s: Session, body: Record<string, unknown>) => as(s).post('/appointments', body);
const setStatus = (s: Session, id: string, status: string) => as(s).post(`/appointments/${id}/status`, { status });

interface ApptRow { status: string; source: string; booked_by: string | null; visit_date: string; token_no: number; slot_start: Date }
const dbAppt = (clinicId: string, id: string) =>
  inClinic(db, clinicId, async () =>
    (await db.query<ApptRow>('select status::text, source::text, booked_by::text, visit_date, token_no, slot_start from appointments where id = $1', [id])).rows[0]);
const dbCountForDoctor = (clinicId: string, doctorId: string) =>
  inClinic(db, clinicId, async () =>
    (await db.query<{ n: number }>('select count(*)::int as n from appointments where doctor_id = $1', [doctorId])).rows[0]!.n);

beforeAll(async () => {
  db = await appClient();
  A = await signup('a');
  B = await signup('b');
  deskA = await userWithRole(A, 'receptionist', 'desk');
  deptA = (await as(A).post('/departments', { name: 'General Medicine' })).body.id;
  deptB = (await as(B).post('/departments', { name: 'General Medicine' })).body.id;
});

afterAll(async () => {
  await closePools();
  await db.end();
});

// =============================================================================================
describe('POST /appointments: the race', () => {
  it('ACCEPTANCE: 20 parallel bookings of one slot → exactly 1 × 201 and 19 × 409 slot_taken; one row; no token used by losers', async () => {
    const doc = await makeDoctor(A, deptA);
    const patients: Patient[] = [];
    for (let i = 0; i < 22; i++) patients.push(await makePatient(A, `Race Patient ${i}`));
    const [early, late, ...racers] = patients as [Patient, Patient, ...Patient[]];
    expect(racers).toHaveLength(20);

    // Token 1 goes to an earlier booking, so the winner must get 2.
    const first = await book(deskA, { patientId: early.id, doctorId: doc.id, slotStart: ist(MON, '10:15'), source: 'phone' });
    expect(first.status).toBe(201);
    expect(first.body.tokenNo).toBe(1);

    // Hold the doctor row lock from a separate connection while the 20 requests go out, so they are provably
    // in flight together: up to appPool max (10) of them must be seen waiting on that lock in pg_stat_activity
    // at the same moment (the other 10 wait for a pool connection). Released before the pool's 5 s
    // connectionTimeoutMillis so the queued ones are not timed out.
    const poolMax = appPool.options.max as number;
    expect(poolMax).toBe(10);
    const locker = await appClient();
    const watcher = await appClient();
    let maxWaiting = 0;
    let results: request.Response[];
    try {
      await locker.query('begin');
      await locker.query("select set_config('app.clinic_id', $1, true)", [A.clinicId]);
      const locked = await locker.query('select 1 from doctors where user_id = $1 for update', [doc.id]);
      expect(locked.rowCount).toBe(1);

      const slot = ist(MON, '10:00');
      const fired = Promise.all(
        racers.map((p) => book(deskA, { patientId: p.id, doctorId: doc.id, slotStart: slot, source: 'phone' }).then((r) => r)),
      );
      const deadline = Date.now() + 4_000;
      while (Date.now() < deadline) {
        const { rows } = await watcher.query<{ n: number }>(
          `select count(*)::int as n from pg_stat_activity
            where datname = current_database() and application_name = 'opdesk-api'
              and wait_event_type = 'Lock' and query like '%book_appointment%'`);
        maxWaiting = Math.max(maxWaiting, rows[0]!.n);
        if (maxWaiting >= poolMax) break;
        await new Promise((r) => setTimeout(r, 25));
      }
      await locker.query('commit');
      results = await fired;
    } finally {
      await locker.end();
      await watcher.end();
    }
    expect(maxWaiting).toBe(poolMax); // 10 bookings blocked on the same doctor row at once

    const tally: Record<string, number> = {};
    for (const r of results) tally[r.status] = (tally[r.status] ?? 0) + 1;
    expect(tally).toEqual({ 201: 1, 409: 19 });
    for (const r of results.filter((x) => x.status === 409)) {
      expect(r.body).toEqual({ error: { code: 'slot_taken', message: 'That slot was just taken.' } });
    }
    const winner = results.find((r) => r.status === 201)!;
    expect(winner.body.tokenNo).toBe(2);
    expect(winner.body.slotStart).toBe(iso(ist(MON, '10:00')));

    // DB: exactly one live appointment in that slot, and it is the winner's
    const live = await inClinic(db, A.clinicId, async () => (await db.query<{ id: string }>(
      `select id::text from appointments
        where doctor_id = $1 and slot_start = $2 and status not in ('cancelled', 'no_show')`, [doc.id, ist(MON, '10:00')])).rows);
    expect(live).toEqual([{ id: winner.body.id }]);
    expect(await dbCountForDoctor(A.clinicId, doc.id)).toBe(2);

    // the losers consumed no token: the next booking that day gets winner + 1
    const next = await book(deskA, { patientId: late.id, doctorId: doc.id, slotStart: ist(MON, '11:00'), source: 'walk_in' });
    expect(next.status).toBe(201);
    expect(next.body.tokenNo).toBe(winner.body.tokenNo + 1);
    const tokens = await inClinic(db, A.clinicId, async () => (await db.query<{ token_no: number }>(
      'select token_no from appointments where doctor_id = $1 and visit_date = $2 order by token_no', [doc.id, MON])).rows.map((r) => r.token_no));
    expect(tokens).toEqual([1, 2, 3]);
  }, 30_000);
});

// =============================================================================================
describe('POST /appointments: happy path', () => {
  it('201 with the exact Appointment shape; slotEnd = start + slotMinutes; visitDate is the IST date; booked_by is the staff user', async () => {
    const doc = await makeDoctor(A, deptA, { slotMinutes: 10, room: 'Room 8' });
    const p = await makePatient(A, 'Ananya Kulkarni');

    // 00:20 IST on Monday is 18:50 UTC on Sunday: the UTC date and the clinic date differ.
    const res = await book(deskA, { patientId: p.id, doctorId: doc.id, slotStart: ist(MON, '00:20'), source: 'phone', reason: 'Fever for 3 days' });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      id: expect.stringMatching(/^[1-9][0-9]*$/),
      patient: { id: p.id, fullName: 'Ananya Kulkarni', mrn: p.mrn },
      doctor: { id: doc.id, fullName: doc.fullName, room: 'Room 8' },
      slotStart: iso(ist(MON, '00:20')),
      slotEnd: iso(ist(MON, '00:30')),
      visitDate: MON,
      tokenNo: 1,
      status: 'booked',
      source: 'phone',
      reason: 'Fever for 3 days',
      checkedInAt: null,
      calledAt: null,
      completedAt: null,
      cancelledAt: null,
    });
    expect(res.body.slotStart.slice(0, 10)).toBe(addDays(MON, -1)); // UTC day is Sunday
    expect(Date.parse(res.body.slotEnd) - Date.parse(res.body.slotStart)).toBe(10 * 60_000);
    expect(await dbAppt(A.clinicId, res.body.id)).toMatchObject({
      status: 'booked', source: 'phone', booked_by: deskA.userId, visit_date: MON, token_no: 1,
    });

    // a walk-in by the owner: booked_by = owner, next token, reason null
    const walk = await book(A, { patientId: p.id, doctorId: doc.id, slotStart: ist(MON, '10:00'), source: 'walk_in' });
    expect(walk.status).toBe(201);
    expect(walk.body).toMatchObject({ tokenNo: 2, source: 'walk_in', reason: null, visitDate: MON, slotEnd: iso(ist(MON, '10:10')) });
    expect(await dbAppt(A.clinicId, walk.body.id)).toMatchObject({ booked_by: A.userId, source: 'walk_in', token_no: 2 });

    // a doctor without a room label → room null
    const noRoom = await makeDoctor(A, deptA);
    const r2 = await book(deskA, { patientId: p.id, doctorId: noRoom.id, slotStart: ist(MON, '10:00'), source: 'phone' });
    expect(r2.status).toBe(201);
    expect(r2.body.doctor).toEqual({ id: noRoom.id, fullName: noRoom.fullName, room: null });
  });
});

// =============================================================================================
describe('POST /appointments: errors', () => {
  it('slot_in_past / slot_misaligned / outside_schedule (400) and doctor_on_leave (409); nothing is written', async () => {
    const doc = await makeDoctor(A, deptA);
    const p = await makePatient(A, 'Errors Patient');
    const at = (slotStart: string) => book(deskA, { patientId: p.id, doctorId: doc.id, slotStart, source: 'phone' });

    const past = await at(ist(addDays(MON, -35), '10:00'));
    expect(past.status).toBe(400);
    expect(past.body.error.code).toBe('slot_in_past');

    for (const t of [ist(MON, '10:05'), `${MON}T10:00:30+05:30`]) {
      const mis = await at(t);
      expect(mis.status).toBe(400);
      expect(mis.body.error).toEqual({ code: 'slot_misaligned', message: 'Slots for this doctor are 15 minutes long.' });
    }

    // 15:00 Monday: no block; 11:50 Monday: the slot would end 12:05, past the block; Tuesday: no schedule
    for (const t of [ist(MON, '15:00'), ist(MON, '11:50'), ist(addDays(MON, 1), '10:00')]) {
      const out = await at(t);
      expect(out.status).toBe(400);
      expect(out.body.error.code).toBe('outside_schedule');
    }

    const leave = await as(A).post(`/doctors/${doc.id}/leaves`, { leaveDate: MON2, reason: 'Conference' });
    expect(leave.status).toBe(201);
    const onLeave = await at(ist(MON2, '10:00'));
    expect(onLeave.status).toBe(409);
    expect(onLeave.body.error.code).toBe('doctor_on_leave');

    expect(await dbCountForDoctor(A.clinicId, doc.id)).toBe(0);
  });

  it("404 for an unknown doctor or patient and for clinic B's doctor or patient; nothing is written", async () => {
    const doc = await makeDoctor(A, deptA);
    const p = await makePatient(A, 'Tenant Patient');
    const docB = await makeDoctor(B, deptB);
    const pB = await makePatient(B, 'Clinic B Patient');
    const slot = ist(MON, '10:00');

    const cases: [string, string][] = [
      [p.id, '999999999'], ['999999999', doc.id], [p.id, docB.id], [pB.id, doc.id],
    ];
    for (const [patientId, doctorId] of cases) {
      const res = await book(deskA, { patientId, doctorId, slotStart: slot, source: 'phone' });
      expect(res.status, `${patientId}/${doctorId}`).toBe(404);
      expect(res.body.error.code).toBe('not_found');
    }
    expect(await dbCountForDoctor(A.clinicId, doc.id)).toBe(0);
    expect(await dbCountForDoctor(B.clinicId, docB.id)).toBe(0);
    // the same slot is still bookable for A's own doctor and patient
    expect((await book(deskA, { patientId: p.id, doctorId: doc.id, slotStart: slot, source: 'phone' })).status).toBe(201);
  });

  it('400 field errors: slotStart without offset, bad source, missing doctorId, long reason; staff without patientId', async () => {
    const doc = await makeDoctor(A, deptA);
    const p = await makePatient(A, 'Fields Patient');

    const bad = await book(deskA, { patientId: p.id, slotStart: `${MON}T10:00:00`, source: 'sms' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('invalid');
    expect(Object.keys(bad.body.error.fields).sort()).toEqual(['doctorId', 'slotStart', 'source']);

    const long = await book(deskA, { patientId: p.id, doctorId: doc.id, slotStart: ist(MON, '10:00'), source: 'phone', reason: 'x'.repeat(301) });
    expect(long.status).toBe(400);
    expect(Object.keys(long.body.error.fields)).toEqual(['reason']);

    const noPatient = await book(deskA, { doctorId: doc.id, slotStart: ist(MON, '10:00'), source: 'phone' });
    expect(noPatient.status).toBe(400);
    expect(noPatient.body.error).toEqual({ code: 'invalid', message: 'Check the highlighted fields.', fields: { patientId: 'Choose a patient' } });

    expect(await dbCountForDoctor(A.clinicId, doc.id)).toBe(0);
  });
});

// =============================================================================================
describe('POST /appointments: patient sessions', () => {
  it('a linked patient books for itself as online (booked_by null); another patientId 403; its own id 201; unlinked login 403', async () => {
    const doc = await makeDoctor(A, deptA);
    const own = await makePatient(A, 'Self Booker');
    const other = await makePatient(A, 'Someone Else');
    const pt = await userWithRole(A, 'patient', 'pt-linked');
    await inClinic(db, A.clinicId, () => db.query('update patients set user_id = $1 where id = $2', [pt.userId, own.id]));

    const mine = await book(pt, { doctorId: doc.id, slotStart: ist(MON, '10:00'), source: 'phone', reason: 'Follow-up' });
    expect(mine.status).toBe(201);
    expect(mine.body).toMatchObject({ patient: { id: own.id, fullName: 'Self Booker', mrn: own.mrn }, source: 'online', reason: 'Follow-up' });
    expect(await dbAppt(A.clinicId, mine.body.id)).toMatchObject({ source: 'online', booked_by: null });

    const forOther = await book(pt, { patientId: other.id, doctorId: doc.id, slotStart: ist(MON, '10:15'), source: 'online' });
    expect(forOther.status).toBe(403);
    expect(forOther.body.error).toEqual({ code: 'forbidden', message: 'You can only book for yourself.' });

    const withOwnId = await book(pt, { patientId: own.id, doctorId: doc.id, slotStart: ist(MON, '10:30'), source: 'walk_in' });
    expect(withOwnId.status).toBe(201);
    expect(withOwnId.body.patient.id).toBe(own.id);
    expect(withOwnId.body.source).toBe('online');
    expect(await dbAppt(A.clinicId, withOwnId.body.id)).toMatchObject({ source: 'online', booked_by: null });

    const unlinked = await userWithRole(A, 'patient', 'pt-unlinked');
    const nope = await book(unlinked, { doctorId: doc.id, slotStart: ist(MON, '10:45'), source: 'online' });
    expect(nope.status).toBe(403);
    expect(nope.body.error.code).toBe('forbidden');

    // only the two own bookings exist; nothing for the other patient
    const rows = await inClinic(db, A.clinicId, async () => (await db.query<{ patient_id: string }>(
      'select patient_id::text from appointments where doctor_id = $1 order by id', [doc.id])).rows);
    expect(rows).toEqual([{ patient_id: own.id }, { patient_id: own.id }]);

    // patients may not list or move appointments
    expect((await as(pt).get(`/appointments?date=${MON}`)).status).toBe(403);
    const move = await setStatus(pt, mine.body.id, 'cancelled');
    expect(move.status).toBe(403);
    expect((await dbAppt(A.clinicId, mine.body.id))!.status).toBe('booked');
  });
});

// =============================================================================================
describe('POST /appointments/:id/status', () => {
  it('booked → checked_in → in_consultation → completed stamps the times in order', async () => {
    const doc = await makeDoctor(A, deptA);
    const p = await makePatient(A, 'Flow Patient');
    const id = (await book(deskA, { patientId: p.id, doctorId: doc.id, slotStart: ist(MON, '10:00'), source: 'walk_in' })).body.id;

    const c1 = await setStatus(deskA, id, 'checked_in');
    expect(c1.status).toBe(200);
    expect(c1.body).toMatchObject({ id, status: 'checked_in', checkedInAt: expect.any(String), calledAt: null, completedAt: null, cancelledAt: null });
    const c2 = await setStatus(deskA, id, 'in_consultation');
    expect(c2.status).toBe(200);
    expect(c2.body).toMatchObject({ status: 'in_consultation', checkedInAt: c1.body.checkedInAt, calledAt: expect.any(String), completedAt: null });
    const c3 = await setStatus(A, id, 'completed');
    expect(c3.status).toBe(200);
    expect(c3.body).toMatchObject({
      status: 'completed', checkedInAt: c1.body.checkedInAt, calledAt: c2.body.calledAt, completedAt: expect.any(String), cancelledAt: null,
    });
    const t = (k: string) => Date.parse(c3.body[k]);
    expect(t('checkedInAt')).toBeLessThanOrEqual(t('calledAt'));
    expect(t('calledAt')).toBeLessThanOrEqual(t('completedAt'));
    expect(Object.keys(c3.body).sort()).toEqual(Object.keys(c1.body).sort());
    expect((await dbAppt(A.clinicId, id))!.status).toBe('completed');
  });

  it('illegal moves are 409 invalid_transition and change nothing; unknown status 400; unknown id 404', async () => {
    const doc = await makeDoctor(A, deptA);
    const p = await makePatient(A, 'Illegal Moves');
    const mk = async (hhmm: string) => (await book(deskA, { patientId: p.id, doctorId: doc.id, slotStart: ist(MON, hhmm), source: 'phone' })).body.id as string;

    const booked = await mk('10:00');
    const r1 = await setStatus(deskA, booked, 'completed');
    expect(r1.status).toBe(409);
    expect(r1.body.error).toEqual({ code: 'invalid_transition', message: 'Booked -> completed is not allowed.' });
    expect((await dbAppt(A.clinicId, booked))!.status).toBe('booked');

    const done = await mk('10:15');
    for (const s of ['checked_in', 'in_consultation', 'completed']) expect((await setStatus(deskA, done, s)).status).toBe(200);
    const r2 = await setStatus(deskA, done, 'cancelled');
    expect(r2.status).toBe(409);
    expect(r2.body.error.code).toBe('invalid_transition');
    expect((await dbAppt(A.clinicId, done))!.status).toBe('completed');

    const checked = await mk('10:30');
    expect((await setStatus(deskA, checked, 'checked_in')).status).toBe(200);
    const r3 = await setStatus(deskA, checked, 'checked_in');
    expect(r3.status).toBe(409);
    expect(r3.body.error.code).toBe('invalid_transition');
    const r4 = await setStatus(deskA, checked, 'booked');
    expect(r4.status).toBe(409);
    expect((await dbAppt(A.clinicId, checked))!.status).toBe('checked_in');

    const bad = await setStatus(deskA, booked, 'done');
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('invalid');
    expect(Object.keys(bad.body.error.fields)).toEqual(['status']);
    expect((await as(deskA).post(`/appointments/${booked}/status`, {})).status).toBe(400);
    expect((await setStatus(deskA, 'abc', 'checked_in')).status).toBe(400);
    const missing = await setStatus(deskA, '999999999', 'checked_in');
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('not_found');
  });

  it('cancelled and no_show free the slot: the same slot books again (201) with a new token', async () => {
    const doc = await makeDoctor(A, deptA);
    const p = await makePatient(A, 'Freed Slot');
    const q = await makePatient(A, 'Next In Line');
    const slotA = ist(MON, '10:00');
    const slotB = ist(MON, '10:15');

    const a1 = (await book(deskA, { patientId: p.id, doctorId: doc.id, slotStart: slotA, source: 'phone' })).body;
    expect((await book(deskA, { patientId: q.id, doctorId: doc.id, slotStart: slotA, source: 'phone' })).status).toBe(409);
    const cancelled = await setStatus(deskA, a1.id, 'cancelled');
    expect(cancelled.status).toBe(200);
    expect(cancelled.body).toMatchObject({ status: 'cancelled', cancelledAt: expect.any(String), checkedInAt: null });
    const again = await book(deskA, { patientId: q.id, doctorId: doc.id, slotStart: slotA, source: 'phone' });
    expect(again.status).toBe(201);
    expect(again.body.tokenNo).toBe(a1.tokenNo + 1);

    const b1 = (await book(deskA, { patientId: p.id, doctorId: doc.id, slotStart: slotB, source: 'phone' })).body;
    expect((await setStatus(deskA, b1.id, 'checked_in')).status).toBe(200);
    const ns = await setStatus(deskA, b1.id, 'no_show');
    expect(ns.status).toBe(200);
    expect(ns.body.status).toBe('no_show');
    const again2 = await book(deskA, { patientId: q.id, doctorId: doc.id, slotStart: slotB, source: 'walk_in' });
    expect(again2.status).toBe(201);

    const live = await inClinic(db, A.clinicId, async () => (await db.query<{ id: string; status: string }>(
      `select id::text, status::text from appointments where doctor_id = $1 order by id`, [doc.id])).rows);
    expect(live).toEqual([
      { id: a1.id, status: 'cancelled' }, { id: again.body.id, status: 'booked' },
      { id: b1.id, status: 'no_show' }, { id: again2.body.id, status: 'booked' },
    ]);
  });

  it("a doctor moves its own appointment (200) but not another doctor's (404); clinic B gets 404; no cookie 401", async () => {
    const docX = await makeDoctor(A, deptA);
    const docY = await makeDoctor(A, deptA);
    const sessX = await login(A, docX.email);
    const p = await makePatient(A, 'Doctor Role');
    const ax = (await book(deskA, { patientId: p.id, doctorId: docX.id, slotStart: ist(MON, '10:00'), source: 'phone' })).body.id;
    const ay = (await book(deskA, { patientId: p.id, doctorId: docY.id, slotStart: ist(MON, '10:30'), source: 'phone' })).body.id;

    const own = await setStatus(sessX, ax, 'checked_in');
    expect(own.status).toBe(200);
    expect(own.body.status).toBe('checked_in');

    const others = await setStatus(sessX, ay, 'checked_in');
    expect(others.status).toBe(404);
    expect(others.body.error.code).toBe('not_found');
    expect((await dbAppt(A.clinicId, ay))!.status).toBe('booked');

    const fromB = await setStatus(B, ay, 'cancelled');
    expect(fromB.status).toBe(404);
    expect(fromB.body.error.code).toBe('not_found');
    expect((await dbAppt(A.clinicId, ay))!.status).toBe('booked');

    expect((await request(app).post(`/api/v1/appointments/${ay}/status`).send({ status: 'cancelled' })).status).toBe(401);
    expect((await request(app).post('/api/v1/appointments').send({ patientId: p.id, doctorId: docY.id, slotStart: ist(MON, '11:00'), source: 'phone' })).status).toBe(401);
    expect((await request(app).get(`/api/v1/appointments?date=${MON}`)).status).toBe(401);
    expect((await dbAppt(A.clinicId, ay))!.status).toBe('booked');
    expect(await dbCountForDoctor(A.clinicId, docY.id)).toBe(1);
  });
});

// =============================================================================================
describe('GET /appointments', () => {
  it('day list: date, doctorId and status filters; ordered by doctor name then token; default date is today in IST; tenants', async () => {
    const C = await signup('list');
    const deptC = (await as(C).post('/departments', { name: 'General Medicine' })).body.id;
    const zubin = await makeDoctor(C, deptC, { name: 'Dr. Zubin Mehta', room: 'Room 2' });
    const anjali = await makeDoctor(C, deptC, { name: 'Dr. Anjali Rao' });
    const p1 = await makePatient(C, 'List One');
    const p2 = await makePatient(C, 'List Two');
    const bk = async (doc: Doctor, p: Patient, day: string, hhmm: string) => {
      const r = await book(C, { patientId: p.id, doctorId: doc.id, slotStart: ist(day, hhmm), source: 'phone' });
      expect(r.status).toBe(201);
      return r.body as { id: string; tokenNo: number };
    };
    const z1 = await bk(zubin, p1, MON, '10:00');
    const an1 = await bk(anjali, p1, MON, '10:30'); // token 1 at the later time
    const z2 = await bk(zubin, p2, MON, '10:15');
    const an2 = await bk(anjali, p2, MON, '10:00'); // token 2 at the earlier time
    const otherDay = await bk(zubin, p1, MON2, '10:00');
    expect([z1.tokenNo, z2.tokenNo, an1.tokenNo, an2.tokenNo]).toEqual([1, 2, 1, 2]);
    expect((await setStatus(C, z2.id, 'checked_in')).status).toBe(200);

    const ids = async (s: Session, q: string) => {
      const res = await as(s).get(`/appointments${q}`);
      expect(res.status, q).toBe(200);
      return (res.body.items as { id: string }[]).map((i) => i.id);
    };

    const day = await as(C).get(`/appointments?date=${MON}`);
    expect(day.body.items.map((i: { id: string }) => i.id)).toEqual([an1.id, an2.id, z1.id, z2.id]);
    expect(day.body.items[2]).toEqual({
      id: z1.id, patient: { id: p1.id, fullName: 'List One', mrn: p1.mrn }, doctor: { id: zubin.id, fullName: 'Dr. Zubin Mehta', room: 'Room 2' },
      slotStart: iso(ist(MON, '10:00')), slotEnd: iso(ist(MON, '10:15')), visitDate: MON, tokenNo: 1, status: 'booked', source: 'phone',
      reason: null, checkedInAt: null, calledAt: null, completedAt: null, cancelledAt: null,
    });
    expect(await ids(C, `?date=${MON2}`)).toEqual([otherDay.id]);
    expect(await ids(C, `?date=${MON}&doctorId=${zubin.id}`)).toEqual([z1.id, z2.id]);
    expect(await ids(C, `?date=${MON}&status=checked_in`)).toEqual([z2.id]);
    expect(await ids(C, `?date=${MON}&status=booked`)).toEqual([an1.id, an2.id, z1.id]);
    expect(await ids(C, `?date=${MON}&status=booked&status=checked_in`)).toEqual([an1.id, an2.id, z1.id, z2.id]);
    expect(await ids(C, `?date=${MON}&status=booked,checked_in`)).toEqual([an1.id, an2.id, z1.id, z2.id]);
    expect(await ids(C, `?date=${MON}&status=checked_in,cancelled&doctorId=${zubin.id}`)).toEqual([z2.id]);
    expect(await ids(C, `?date=${MON}&status=completed`)).toEqual([]);

    // Default date = today on the clinic's wall clock. book_appointment refuses past slots, so a row for
    // today is inserted directly as the app role (RLS applies), dated with the clinic's own timezone.
    const today = await inClinic(db, C.clinicId, async () => {
      const t = (await db.query<{ today: string; tz: string }>(
        'select (now() at time zone timezone)::date::text as today, timezone as tz from clinics')).rows[0]!;
      expect(t.tz).toBe('Asia/Kolkata');
      const id = await insertAppointment(db, C.clinicId, {
        patientId: p2.id, doctorId: anjali.id, start: ist(t.today, '23:30'), end: ist(t.today, '23:45'), visitDate: t.today, tokenNo: 1,
      });
      return { day: t.today, id };
    });
    const istToday = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
    expect(today.day).toBe(istToday);
    expect(await ids(C, '')).toEqual([today.id]);
    expect(await ids(C, `?date=${today.day}`)).toEqual([today.id]);

    // tenants: B books its own appointment on MON and sees only that, while A and C have rows that day
    const docB = await makeDoctor(B, deptB);
    const pB = await makePatient(B, 'Clinic B Only');
    const bAppt = (await book(B, { patientId: pB.id, doctorId: docB.id, slotStart: ist(MON, '11:00'), source: 'phone' })).body.id;
    expect((await as(A).get(`/appointments?date=${MON}`)).body.items.length).toBeGreaterThan(0);
    expect(await ids(B, `?date=${MON}`)).toEqual([bAppt]);
    expect(await ids(B, `?date=${MON}&doctorId=${zubin.id}`)).toEqual([]);
    expect(await ids(C, `?date=${MON}&doctorId=${docB.id}`)).toEqual([]);

    // receptionists and doctors are staff and may read the list
    expect((await as(deskA).get(`/appointments?date=${MON}`)).status).toBe(200);
    const docSess = await login(C, zubin.email);
    expect(await ids(docSess, `?date=${MON}&doctorId=${zubin.id}`)).toEqual([z1.id, z2.id]);

    // validation
    for (const q of ['?status=done', '?status=booked,done', '?date=2026-02-30', '?date=21-12-2026', '?doctorId=abc']) {
      const bad = await as(C).get(`/appointments${q}`);
      expect(bad.status, q).toBe(400);
      expect(bad.body.error.code).toBe('invalid');
    }
  });
});
