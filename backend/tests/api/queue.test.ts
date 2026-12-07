// /queue/today, /queue/:doctorId/call-next and /queue/stream: contracts/API.md "Appointments and queue".
// Visits for TODAY are inserted directly as the app role (book_appointment refuses past slots and the test must
// not depend on the time of day); everything else goes through the API. Every test makes its own doctor, so
// token numbers never depend on test order.
import bcrypt from 'bcryptjs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app/app.js';
import { closePools } from '../../app/db/pool.js';
import { SESSION_COOKIE } from '../../app/lib/session.js';
import { queueHub } from '../../app/realtime/queue.sse.js';
import { appClient, inClinic } from '../helpers/db.js';
import { insertAppointment } from '../helpers/fixtures.js';

const run = Date.now().toString(36);
const PASSWORD = 'Correct#Horse9';
const app = createApp();
let db: pg.Client;

interface Session { clinicId: string; userId: string; cookie: string; slug: string }
let A: Session;
let B: Session;
let deskA: Session;
let deptA: string;
let deptB: string;
let todayA = '';

function cookieOf(res: request.Response): string {
  const c = ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((x) => x.startsWith(`${SESSION_COOKIE}=`));
  if (!c) throw new Error(`no cookie (status ${res.status})`);
  return c.split(';')[0]!;
}
async function signup(tag: string): Promise<Session> {
  const slug = `queue-${tag}-${run}`;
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
});

// ---- fixtures ---------------------------------------------------------------------------------
let docSeq = 0;
interface Doctor { id: string; fullName: string; email: string; session?: Session }
async function makeDoctor(o: Session, dept: string, opts: { room?: string; login?: boolean } = {}): Promise<Doctor> {
  const tag = `q${++docSeq}`;
  const fullName = `Dr. Queue ${tag}`;
  const email = `${tag}.${o.clinicId}@${run}.example.in`;
  const res = await as(o).post('/doctors', {
    fullName, email, password: PASSWORD, departmentId: dept, medicalRegNo: `MMC-${o.clinicId}-${tag}-${run}`,
    qualification: 'MBBS', consultationFee: '500', slotMinutes: 15, ...(opts.room ? { roomLabel: opts.room } : {}),
  });
  expect(res.status).toBe(201);
  const d: Doctor = { id: res.body.id, fullName, email };
  if (opts.login) d.session = await login(o, email);
  return d;
}
let phoneSeq = Number(Date.now() % 100_000_000);
const nextPhone = () => `7${String(++phoneSeq % 1_000_000_000).padStart(9, '0')}`;
async function makePatient(o: Session, fullName: string): Promise<{ id: string; fullName: string }> {
  const res = await as(o).post('/patients', { fullName, gender: 'male', dateOfBirth: '1988-03-02', phone: nextPhone() });
  expect(res.status).toBe(201);
  return { id: res.body.id, fullName };
}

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
    // a real check-in stamps the arrival time; rows inserted straight into the table must carry it too
    if (status !== 'booked') await db.query('update appointments set checked_in_at = now() where id = $1', [id]);
    return id;
  });
}
const statusOf = (o: Session, id: string) =>
  inClinic(db, o.clinicId, async () => (await db.query<{ s: string }>('select status::text as s from appointments where id = $1', [id])).rows[0]!.s);
const callNext = (s: Session, doctorId: string) => as(s).post(`/queue/${doctorId}/call-next`);
const completed = (s: Session, id: string) => as(s).post(`/appointments/${id}/status`, { status: 'completed' });
const laneOf = async (s: Session, doctorId: string) => {
  const res = await as(s).get(`/queue/today?doctorId=${doctorId}`);
  expect(res.status).toBe(200);
  return res.body.doctors[0];
};

beforeAll(async () => {
  db = await appClient();
  A = await signup('a');
  B = await signup('b');
  deskA = await userWithRole(A, 'receptionist', 'desk');
  deptA = (await as(A).post('/departments', { name: 'General Medicine' })).body.id;
  deptB = (await as(B).post('/departments', { name: 'General Medicine' })).body.id;
  todayA = await inClinic(db, A.clinicId, async () =>
    (await db.query<{ d: string }>('select (now() at time zone timezone)::date::text as d from clinics')).rows[0]!.d);
});

afterAll(async () => {
  await db.end();
  await closePools();
});

describe('GET /queue/today', () => {
  it('lists active doctors with now serving, the waiting list in token order, counts, and the average wait', async () => {
    const doc = await makeDoctor(A, deptA, { room: 'Room 5' });
    const other = await makeDoctor(A, deptA);
    const [p1, p2, p3, p4, p5] = await Promise.all(['Ravi One', 'Sita Two', 'Gita Three', 'Hari Four', 'Mira Five'].map((n) => makePatient(A, n)));
    // token 3 checked in before token 1 (arrival order differs from token order); token 4 has not arrived
    const a3 = await visit(A, doc.id, p3!.id, todayA, 3, 'checked_in');
    const a1 = await visit(A, doc.id, p1!.id, todayA, 1, 'checked_in');
    const a2 = await visit(A, doc.id, p2!.id, todayA, 2, 'completed');
    await visit(A, doc.id, p4!.id, todayA, 4, 'booked');
    const a5 = await visit(A, doc.id, p5!.id, todayA, 5, 'completed');
    // average wait: token 2 waited 20 min, token 5 waited 10 min → 15
    await inClinic(db, A.clinicId, async () => {
      await db.query(`update appointments set checked_in_at = now() - interval '60 minutes', called_at = now() - interval '40 minutes' where id = $1`, [a2]);
      await db.query(`update appointments set checked_in_at = now() - interval '30 minutes', called_at = now() - interval '20 minutes' where id = $1`, [a5]);
    });

    const lane = await laneOf(deskA, doc.id);
    expect(Object.keys(lane).sort()).toEqual(['avgWaitMinutes', 'bookedCount', 'completedCount', 'doctorId', 'name', 'nowServing', 'room', 'waiting']);
    expect(lane).toMatchObject({ doctorId: doc.id, name: doc.fullName, room: 'Room 5', nowServing: null, bookedCount: 1, completedCount: 2, avgWaitMinutes: 15 });
    expect(lane.waiting.map((w: { tokenNo: number; patientName: string; appointmentId: string }) => [w.tokenNo, w.patientName, w.appointmentId]))
      .toEqual([[1, 'Ravi One', a1], [3, 'Gita Three', a3]]);
    expect(typeof lane.waiting[0].checkedInAt).toBe('string');

    // the other doctor is listed too, with an empty lane and no average yet
    const all = await as(deskA).get('/queue/today');
    expect(all.status).toBe(200);
    const names = all.body.doctors.map((d: { name: string }) => d.name);
    expect(names).toEqual([...names].sort());
    expect(all.body.doctors.find((d: { doctorId: string }) => d.doctorId === other.id))
      .toMatchObject({ nowServing: null, waiting: [], bookedCount: 0, completedCount: 0, avgWaitMinutes: null });

    // after call-next, token 1 is now serving and drops out of the waiting list
    expect((await callNext(deskA, doc.id)).status).toBe(200);
    const after = await laneOf(deskA, doc.id);
    expect(after.nowServing).toMatchObject({ appointmentId: a1, tokenNo: 1, patientName: 'Ravi One' });
    expect(typeof after.nowServing.since).toBe('string');
    expect(after.waiting.map((w: { tokenNo: number }) => w.tokenNo)).toEqual([3]);
  });

  it("only counts today's visits and only the session's clinic", async () => {
    const doc = await makeDoctor(A, deptA);
    const p = await makePatient(A, 'Yesterday Waiter');
    const yesterday = new Date(Date.parse(`${todayA}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
    const tomorrow = new Date(Date.parse(`${todayA}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    await visit(A, doc.id, p.id, yesterday, 1, 'checked_in');
    await visit(A, doc.id, p.id, tomorrow, 2, 'checked_in');
    expect(await laneOf(deskA, doc.id)).toMatchObject({ waiting: [], bookedCount: 0, completedCount: 0 });

    // clinic B sees none of A's doctors, and asking for A's doctor id gives an empty list, not A's lane
    const b = await as(B).get('/queue/today');
    expect(b.status).toBe(200);
    expect(b.body.doctors.some((d: { doctorId: string }) => d.doctorId === doc.id)).toBe(false);
    expect((await as(B).get(`/queue/today?doctorId=${doc.id}`)).body).toEqual({ doctors: [] });
  });

  it('401 without a session, 403 for a patient login, 400 for a bad doctorId', async () => {
    expect((await request(app).get('/api/v1/queue/today')).status).toBe(401);
    const patient = await userWithRole(A, 'patient', 'pat-queue');
    expect((await as(patient).get('/queue/today')).status).toBe(403);
    const bad = await as(deskA).get('/queue/today?doctorId=abc');
    expect(bad.status).toBe(400);
    expect(bad.body.error.fields).toHaveProperty('doctorId');
  });
});

describe('POST /queue/:doctorId/call-next', () => {
  it('calls checked-in patients in token order, one at a time, ignoring booked, other days and other doctors', async () => {
    const doc = await makeDoctor(A, deptA);
    const other = await makeDoctor(A, deptA);
    const ps = await Promise.all([1, 2, 3, 4, 5].map((n) => makePatient(A, `Order Patient ${n}`)));
    // checked in out of token order; token 4 only booked; another doctor's token 1 is checked in as well
    const ids: Record<number, string> = {};
    ids[3] = await visit(A, doc.id, ps[2]!.id, todayA, 3, 'checked_in');
    ids[1] = await visit(A, doc.id, ps[0]!.id, todayA, 1, 'checked_in');
    ids[2] = await visit(A, doc.id, ps[1]!.id, todayA, 2, 'checked_in');
    ids[4] = await visit(A, doc.id, ps[3]!.id, todayA, 4, 'booked');
    const foreign = await visit(A, other.id, ps[4]!.id, todayA, 1, 'checked_in');
    const tomorrow = new Date(Date.parse(`${todayA}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    const future = await visit(A, doc.id, ps[4]!.id, tomorrow, 9, 'checked_in');

    const served: number[] = [];
    for (let i = 0; i < 3; i++) {
      const res = await callNext(deskA, doc.id);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.status).toBe('in_consultation');
      expect(res.body.calledAt).toEqual(expect.any(String));
      served.push(res.body.tokenNo);
      // a second call while this patient is in the room is refused and changes nothing
      const busy = await callNext(deskA, doc.id);
      expect(busy.status).toBe(409);
      expect(busy.body.error.code).toBe('already_serving');
      expect(await statusOf(A, ids[res.body.tokenNo]!)).toBe('in_consultation');
      expect((await completed(deskA, res.body.id)).status).toBe(200);
    }
    expect(served).toEqual([1, 2, 3]);

    // nobody is checked in any more: token 4 is only booked, tomorrow's and the other doctor's rows are not ours
    const empty = await callNext(deskA, doc.id);
    expect(empty.status).toBe(409);
    expect(empty.body.error.code).toBe('queue_empty');
    expect(await statusOf(A, ids[4]!)).toBe('booked');
    expect(await statusOf(A, foreign)).toBe('checked_in');
    expect(await statusOf(A, future)).toBe('checked_in');
  });

  it('8 parallel call-nexts for one doctor: exactly one 200, seven 409 already_serving, one patient in the room', async () => {
    const doc = await makeDoctor(A, deptA);
    const ids: string[] = [];
    for (let t = 1; t <= 5; t++) ids.push(await visit(A, doc.id, (await makePatient(A, `Race Patient ${t}`)).id, todayA, t, 'checked_in'));

    const results = await Promise.all(Array.from({ length: 8 }, () => callNext(deskA, doc.id)));
    const tally: Record<number, number> = {};
    for (const r of results) tally[r.status] = (tally[r.status] ?? 0) + 1;
    expect(tally).toEqual({ 200: 1, 409: 7 });
    expect(new Set(results.filter((r) => r.status === 409).map((r) => r.body.error.code))).toEqual(new Set(['already_serving']));
    const winner = results.find((r) => r.status === 200)!;
    expect(winner.body.tokenNo).toBe(1);

    const statuses: string[] = [];
    for (const id of ids) statuses.push(await statusOf(A, id)); // one at a time: the test connection runs one transaction at once
    expect(statuses).toEqual(['in_consultation', 'checked_in', 'checked_in', 'checked_in', 'checked_in']);
  });

  it('skips a visit that another transaction is changing instead of waiting for it (FOR UPDATE SKIP LOCKED)', async () => {
    const doc = await makeDoctor(A, deptA);
    const first = await visit(A, doc.id, (await makePatient(A, 'Locked Front')).id, todayA, 1, 'checked_in');
    const second = await visit(A, doc.id, (await makePatient(A, 'Free Second')).id, todayA, 2, 'checked_in');

    // a second desk is cancelling token 1 right now: its transaction holds the row lock and has not committed
    const other = await appClient();
    try {
      await other.query('begin');
      await other.query("select set_config('app.clinic_id', $1, true)", [A.clinicId]);
      await other.query(`select 1 from appointments where id = $1 for update`, [first]);

      const started = Date.now();
      const res = await callNext(deskA, doc.id);
      expect(Date.now() - started).toBeLessThan(3000); // a plain FOR UPDATE would wait here for the lock
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.tokenNo).toBe(2);
      expect(res.body.id).toBe(second);
    } finally {
      await other.query('rollback');
      await other.end();
    }
    expect(await statusOf(A, first)).toBe('checked_in'); // untouched, still first in line for the next call
  });

  it('a doctor calls only its own queue; reception can call any; patients, anonymous and other clinics cannot', async () => {
    const mine = await makeDoctor(A, deptA, { login: true });
    const theirs = await makeDoctor(A, deptA);
    await visit(A, mine.id, (await makePatient(A, 'Mine Waiting')).id, todayA, 1, 'checked_in');
    await visit(A, theirs.id, (await makePatient(A, 'Theirs Waiting')).id, todayA, 1, 'checked_in');

    const wrong = await callNext(mine.session!, theirs.id);
    expect(wrong.status).toBe(404);
    expect(wrong.body.error.code).toBe('not_found');
    expect((await callNext(mine.session!, mine.id)).status).toBe(200);
    expect((await callNext(deskA, theirs.id)).status).toBe(200);

    const patient = await userWithRole(A, 'patient', 'pat-call');
    expect((await callNext(patient, mine.id)).status).toBe(403);
    expect((await request(app).post(`/api/v1/queue/${mine.id}/call-next`)).status).toBe(401);
    // clinic B cannot reach A's doctor, and an unknown id is the same 404
    expect((await callNext(B, mine.id)).status).toBe(404);
    expect((await callNext(deskA, '999999999')).status).toBe(404);
    expect((await callNext(deskA, 'abc')).status).toBe(400);
  });
});

// ---- the live stream ---------------------------------------------------------------------------
interface Stream { text: () => string; status: () => number | undefined; close: () => void; waitFor: (needle: string, ms?: number) => Promise<void> }
const server = http.createServer(app);
let port = 0;
function openStream(s: Session): Promise<Stream> {
  return new Promise((resolve, reject) => {
    let buf = '';
    let code: number | undefined;
    const waiters: { needle: string; ok: () => void }[] = [];
    const req = http.get({ port, path: '/api/v1/queue/stream', headers: { Cookie: s.cookie, Accept: 'text/event-stream' } }, (res) => {
      code = res.statusCode;
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => {
        buf += chunk;
        for (const w of [...waiters]) if (buf.includes(w.needle)) { w.ok(); waiters.splice(waiters.indexOf(w), 1); }
      });
      const stream: Stream = {
        text: () => buf,
        status: () => code,
        close: () => req.destroy(),
        waitFor: (needle, ms = 4000) =>
          new Promise<void>((ok, fail) => {
            if (buf.includes(needle)) return ok();
            const t = setTimeout(() => fail(new Error(`stream never showed "${needle}". Got: ${JSON.stringify(buf)}`)), ms);
            waiters.push({ needle, ok: () => { clearTimeout(t); ok(); } });
          }),
      };
      resolve(stream);
    });
    req.on('error', (e) => { if ((e as NodeJS.ErrnoException).code !== 'ECONNRESET') reject(e); });
  });
}

describe('GET /queue/stream (SSE)', { timeout: 30_000 }, () => {
  beforeAll(async () => {
    await new Promise<void>((ok) => server.listen(0, ok));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((ok) => server.close(() => ok()));
  });

  it('sends the right headers, then an event for each change of this clinic, and nothing from another clinic', async () => {
    const doc = await makeDoctor(A, deptA);
    const docB = await makeDoctor(B, deptB);
    const p = await makePatient(A, 'Stream Patient');
    const pB = await makePatient(B, 'Stream Patient B');
    const id = await visit(A, doc.id, p.id, todayA, 1, 'booked');
    const idB = await visit(B, docB.id, pB.id, todayA, 1, 'booked');

    const a = await openStream(deskA);
    const b = await openStream(B);
    try {
      await a.waitFor(': connected');
      await b.waitFor(': connected');
      expect(a.status()).toBe(200);
      expect(a.text()).toContain('retry: 3000');

      expect((await as(deskA).post(`/appointments/${id}/status`, { status: 'checked_in' })).status).toBe(200);
      await a.waitFor('"status" : "checked_in"');
      expect((await callNext(deskA, doc.id)).status).toBe(200);
      await a.waitFor('"status" : "in_consultation"');

      const events = [...a.text().matchAll(/event: queue\ndata: (.+)\n\n/g)].map((m) => JSON.parse(m[1]!));
      expect(events.map((e) => e.status)).toEqual(['checked_in', 'in_consultation']);
      expect(events[0]).toEqual({ appointmentId: id, doctorId: doc.id, status: 'checked_in', tokenNo: 1, visitDate: todayA });

      // clinic B's stream stays silent for A's changes, and hears its own
      expect(b.text()).not.toContain(id);
      expect((await as(B).post(`/appointments/${idB}/status`, { status: 'checked_in' })).status).toBe(200);
      await b.waitFor(idB);
      expect(a.text()).not.toContain(idB);
    } finally {
      a.close();
      b.close();
    }
  });

  it('does not announce a change that was rolled back (NOTIFY is transactional)', async () => {
    const doc = await makeDoctor(A, deptA);
    const p = await makePatient(A, 'Rollback Patient');
    const id = await visit(A, doc.id, p.id, todayA, 1, 'booked');
    const s = await openStream(deskA);
    try {
      await s.waitFor(': connected');
      await inClinic(db, A.clinicId, async () => {
        await db.query(`update appointments set status = 'checked_in', checked_in_at = now() where id = $1`, [id]);
        throw new Error('rolled back on purpose');
      }).catch(() => undefined);
      await new Promise((r) => setTimeout(r, 400));
      expect(s.text()).not.toContain(id);
    } finally {
      s.close();
    }
  });

  it('sends a heartbeat comment, and stops listening for a clinic when its last stream closes', async () => {
    const before = queueHub.heartbeatMs;
    queueHub.heartbeatMs = 150;
    const owner = await userWithRole(A, 'receptionist', 'hb');
    const s = await openStream(owner);
    try {
      await s.waitFor(': ping', 2000);
      expect(queueHub.listeningClinics).toBeGreaterThanOrEqual(1);
    } finally {
      s.close();
      queueHub.heartbeatMs = before;
    }
    // the response 'close' handler unsubscribes: no stream left for clinic A or B → the hub forgets both clinics
    const until = Date.now() + 3000;
    while (queueHub.listeningClinics > 0 && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
    expect(queueHub.listeningClinics).toBe(0);
  });

  it('refuses an anonymous stream (401), a patient login (403), and the 11th stream of one user (429)', async () => {
    const anon = await new Promise<number>((resolve) => {
      http.get({ port, path: '/api/v1/queue/stream' }, (res) => { resolve(res.statusCode ?? 0); res.resume(); });
    });
    expect(anon).toBe(401);
    const patient = await userWithRole(A, 'patient', 'pat-stream');
    const pr = await openStream(patient);
    expect(pr.status()).toBe(403);
    pr.close();

    const user = await userWithRole(A, 'receptionist', 'many');
    const open: Stream[] = [];
    try {
      for (let i = 0; i < 10; i++) {
        const s = await openStream(user);
        expect(s.status()).toBe(200);
        open.push(s);
      }
      const eleventh = await openStream(user);
      expect(eleventh.status()).toBe(429);
      eleventh.close();
      // closing one frees a place
      open.pop()!.close();
      await new Promise((r) => setTimeout(r, 300));
      const again = await openStream(user);
      expect(again.status()).toBe(200);
      again.close();
    } finally {
      open.forEach((s) => s.close());
    }
  });
});
