// /api/v1/auth (contracts/API.md "Auth") end to end against opdesk_test, plus requireAuth / requireRole.
import bcrypt from 'bcryptjs';
import cookieParser from 'cookie-parser';
import express from 'express';
import jwt from 'jsonwebtoken';
import type pg from 'pg';
import { pinoHttp } from 'pino-http';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app/app.js';
import { env } from '../../app/config/env.js';
import { closePools } from '../../app/db/pool.js';
import { logger } from '../../app/lib/logger.js';
import { SESSION_COOKIE, STAFF_ROLES, signSession } from '../../app/lib/session.js';
import { requireAuth, requireRole } from '../../app/middleware/auth.js';
import { errorHandler, notFoundHandler } from '../../app/middleware/errorHandler.js';
import { requestId } from '../../app/middleware/requestId.js';
import { appClient, inClinic, ownerClient } from '../helpers/db.js';

const run = Date.now().toString(36);
const slugA = `auth-a-${run}`;
const slugB = `auth-b-${run}`;
const PASSWORD = 'Correct#Horse9';

let owner: pg.Client;
let db: pg.Client; // opdesk_app, for fixtures
let app: ReturnType<typeof createApp>;

const signupBody = (slug: string, email: string) => ({
  clinic: { name: 'Sanjeevani Test Clinic', slug, city: 'Pune', state: 'Maharashtra', phone: '9822012345' },
  owner: { fullName: 'Dr. Asha Kulkarni', email, password: PASSWORD },
});

/** The `opdesk_session=…` pair from a response, ready for a Cookie header. */
function sessionCookie(res: request.Response): string {
  const raw = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
  const c = raw.find((x) => x.startsWith(`${SESSION_COOKIE}=`));
  if (!c) throw new Error('no session cookie in the response');
  return c.split(';')[0]!;
}

let clinicA: { id: string; ownerId: string; cookie: string };
let clinicB: { id: string; ownerId: string; cookie: string };

/** Adds a user of any role to a clinic (as the app role, in that clinic's context). */
async function addUser(clinicId: string, role: string, email: string, password = PASSWORD) {
  const hash = await bcrypt.hash(password, 4); // low cost: only the comparison is under test
  return inClinic(db, clinicId, async () =>
    (await db.query<{ id: string }>(
      `insert into users (clinic_id, email, password_hash, full_name, role) values ($1, $2, $3, 'Test User', $4) returning id`,
      [clinicId, email, hash, role],
    )).rows[0]!.id,
  );
}

beforeAll(async () => {
  owner = await ownerClient();
  db = await appClient();
  app = createApp();
  const a = await request(app).post('/api/v1/auth/signup-clinic').send(signupBody(slugA, `Owner@A-${run}.example.in`));
  const b = await request(app).post('/api/v1/auth/signup-clinic').send(signupBody(slugB, `owner@b-${run}.example.in`));
  if (a.status !== 201 || b.status !== 201) throw new Error(`signup failed: ${a.status} ${b.status}`);
  clinicA = { id: a.body.clinic.id, ownerId: a.body.user.id, cookie: sessionCookie(a) };
  clinicB = { id: b.body.clinic.id, ownerId: b.body.user.id, cookie: sessionCookie(b) };
});

afterAll(async () => {
  await closePools();
  await db.end();
  await owner.end();
});

describe('POST /auth/signup-clinic', () => {
  it('creates clinic + owner, answers 201 { user, clinic } and sets the session cookie', async () => {
    const res = await request(app)
      .post('/api/v1/auth/signup-clinic')
      .send(signupBody(`auth-c-${run}`, `new@c-${run}.example.in`));
    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      user: { id: expect.stringMatching(/^\d+$/), fullName: 'Dr. Asha Kulkarni', email: `new@c-${run}.example.in`, role: 'owner' },
      clinic: { id: expect.stringMatching(/^\d+$/), name: 'Sanjeevani Test Clinic', slug: `auth-c-${run}`, timezone: 'Asia/Kolkata' },
    });
    const cookie = ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((c) => c.startsWith(SESSION_COOKIE))!;
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
    expect(cookie).toMatch(/Path=\//);
    expect(cookie).toMatch(/Max-Age=604800/);
    expect(cookie).not.toMatch(/Secure/); // only in production
  });

  it('created the counters in the same transaction (the first patient gets MRN OPD-000001)', async () => {
    const mrn = await inClinic(db, clinicA.id, async () =>
      (await db.query<{ mrn: string }>(
        `insert into patients (clinic_id, full_name, gender, date_of_birth, phone) values ($1, 'First Patient', 'male', '1990-01-01', '9822012345') returning mrn`,
        [clinicA.id],
      )).rows[0]!.mrn,
    );
    expect(mrn).toBe('OPD-000001');
  });

  it('stores the email lower-cased and never the plain password', async () => {
    const { rows } = await owner.query<{ email: string; password_hash: string }>(
      'select email, password_hash from users where id = $1', [clinicA.ownerId]);
    expect(rows[0]!.email).toBe(`owner@a-${run}.example.in`);
    expect(rows[0]!.password_hash).toMatch(/^\$2[aby]\$12\$/);
    expect(rows[0]!.password_hash).not.toContain(PASSWORD);
  });

  it('409 slug_taken for an existing clinic address', async () => {
    const res = await request(app).post('/api/v1/auth/signup-clinic').send(signupBody(slugA, `x@y-${run}.example.in`));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('slug_taken');
  });

  it('400 with a field map for bad input', async () => {
    const res = await request(app).post('/api/v1/auth/signup-clinic').send({
      clinic: { name: 'A', slug: 'No Spaces!', city: 'Pune', state: 'MH', phone: '12345' },
      owner: { fullName: 'Asha', email: 'not-an-email', password: 'short' },
    });
    expect(res.status).toBe(400);
    expect(Object.keys(res.body.error.fields).sort()).toEqual(
      ['clinic.name', 'clinic.phone', 'clinic.slug', 'owner.email', 'owner.password'].sort(),
    );
  });

  it('refuses passwords longer than bcrypt can use (72 bytes)', async () => {
    const body = signupBody(`auth-d-${run}`, `d@d-${run}.example.in`);
    body.owner.password = 'é'.repeat(40); // 80 bytes
    const res = await request(app).post('/api/v1/auth/signup-clinic').send(body);
    expect(res.status).toBe(400);
    expect(res.body.error.fields['owner.password']).toMatch(/72/);
  });
});

describe('signup → me', () => {
  it('GET /auth/me with the signup cookie returns the owner and clinic', async () => {
    const res = await request(app).get('/api/v1/auth/me').set('Cookie', clinicA.cookie);
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ id: clinicA.ownerId, role: 'owner' });
    expect(res.body.clinic).toMatchObject({ id: clinicA.id, slug: slugA });
  });
});

describe('POST /auth/login', () => {
  it('200 { user, clinic } + cookie with the right password (email and slug case-insensitive)', async () => {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ clinicSlug: slugA.toUpperCase(), email: ` OWNER@a-${run}.example.in `, password: PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ id: clinicA.ownerId, role: 'owner' });
    const me = await request(app).get('/api/v1/auth/me').set('Cookie', sessionCookie(res));
    expect(me.status).toBe(200);
    const { rows } = await owner.query('select last_login_at from users where id = $1', [clinicA.ownerId]);
    expect(rows[0].last_login_at).not.toBeNull();
  });

  it('401 with the same message for wrong password, unknown email, unknown clinic and a deactivated user', async () => {
    const inactive = `inactive@a-${run}.example.in`;
    const id = await addUser(clinicA.id, 'receptionist', inactive);
    await inClinic(db, clinicA.id, () => db.query('update users set is_active = false where id = $1', [id]));
    const attempts = [
      { clinicSlug: slugA, email: `owner@a-${run}.example.in`, password: 'Wrong#Password1' },
      { clinicSlug: slugA, email: `nobody@a-${run}.example.in`, password: PASSWORD },
      { clinicSlug: `no-such-${run}`, email: `owner@a-${run}.example.in`, password: PASSWORD },
      { clinicSlug: slugB, email: `owner@a-${run}.example.in`, password: PASSWORD }, // right user, wrong clinic
      { clinicSlug: slugA, email: inactive, password: PASSWORD },
    ];
    for (const body of attempts) {
      const res = await request(app).post('/api/v1/auth/login').send(body);
      expect(res.status, JSON.stringify(body)).toBe(401);
      expect(res.body).toEqual({ error: { code: 'unauthenticated', message: 'Wrong clinic, email or password.' } });
      expect(res.headers['set-cookie']).toBeUndefined();
    }
  });

  it('the 6th rapid failed attempt for one IP + email is 429 rate_limited, other emails are unaffected', async () => {
    const limited = createApp(); // fresh limiter
    const body = { clinicSlug: slugA, email: `owner@a-${run}.example.in`, password: 'Wrong#Password1' };
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push((await request(limited).post('/api/v1/auth/login').send(body)).status);
    expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
    const sixth = await request(limited).post('/api/v1/auth/login').send(body);
    expect(sixth.body).toEqual({ error: { code: 'rate_limited', message: 'Too many attempts. Try again in a minute.' } });
    expect(Number(sixth.headers['retry-after'])).toBeGreaterThan(0);
    // Even the right password is refused while limited…
    expect((await request(limited).post('/api/v1/auth/login').send({ ...body, password: PASSWORD })).status).toBe(429);
    // …but another email from the same IP still gets through.
    const other = await request(limited)
      .post('/api/v1/auth/login')
      .send({ clinicSlug: slugB, email: `owner@b-${run}.example.in`, password: PASSWORD });
    expect(other.status).toBe(200);
  }, 20_000); // seven bcrypt (cost 12) comparisons: over 5 s on a loaded machine

  it('one IP spraying many emails is stopped after 30 failures per minute', async () => {
    const limited = createApp();
    const statuses: number[] = [];
    for (let i = 0; i < 31; i++) {
      const res = await request(limited)
        .post('/api/v1/auth/login')
        .send({ clinicSlug: slugA, email: `spray${i}@a-${run}.example.in`, password: 'Password123' });
      statuses.push(res.status);
    }
    expect(statuses.slice(0, 30).every((s) => s === 401)).toBe(true);
    expect(statuses[30]).toBe(429);
   }, 30_000); // 31 bcrypt comparisons at cost 12 (about 0.25 s each)

  it('400 when fields are missing', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({ email: 'a@b.in' });
    expect(res.status).toBe(400);
    expect(Object.keys(res.body.error.fields).sort()).toEqual(['clinicSlug', 'password']);
  });
});

describe('sessions', () => {
  const token = (claims: object, secret = env.JWT_SECRET, opts: jwt.SignOptions = {}) =>
    `${SESSION_COOKIE}=${jwt.sign(claims, secret, { algorithm: 'HS256', ...opts })}`;

  it('401 without a cookie', async () => {
    const res = await request(app).get('/api/v1/auth/me');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('unauthenticated');
  });

  it('401 for a tampered, foreign-key, expired or "alg: none" token', async () => {
    const good = clinicA.cookie;
    const tampered = good.slice(0, -2) + (good.endsWith('A') ? 'BB' : 'AA');
    const otherSecret = token({ clinicId: clinicA.id, role: 'owner', sub: clinicA.ownerId }, 'x'.repeat(40));
    const expired = token({ clinicId: clinicA.id, role: 'owner' }, env.JWT_SECRET, { subject: clinicA.ownerId, expiresIn: -10 });
    const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({ sub: clinicA.ownerId, clinicId: clinicA.id, role: 'owner' })).toString('base64url');
    const algNone = `${SESSION_COOKIE}=${header}.${payload}.`;
    for (const cookie of [tampered, otherSecret, expired, algNone, `${SESSION_COOKIE}=garbage`]) {
      const res = await request(app).get('/api/v1/auth/me').set('Cookie', cookie);
      expect(res.status, cookie).toBe(401);
    }
  });

  it("401 for a validly signed token that pairs a user with another clinic (RLS hides the user)", async () => {
    const cookie = `${SESSION_COOKIE}=${signSession({ userId: clinicA.ownerId, clinicId: clinicB.id, role: 'owner' })}`;
    expect((await request(app).get('/api/v1/auth/me').set('Cookie', cookie)).status).toBe(401);
  });

  it('a deactivated user is locked out at once, and a role change applies at once', async () => {
    const mail = `desk@a-${run}.example.in`;
    const id = await addUser(clinicA.id, 'receptionist', mail);
    const login = await request(app).post('/api/v1/auth/login').send({ clinicSlug: slugA, email: mail, password: PASSWORD });
    const cookie = sessionCookie(login);
    await inClinic(db, clinicA.id, () => db.query("update users set role = 'admin' where id = $1", [id]));
    expect((await request(app).get('/api/v1/auth/me').set('Cookie', cookie)).body.user.role).toBe('admin');
    await inClinic(db, clinicA.id, () => db.query('update users set is_active = false where id = $1', [id]));
    expect((await request(app).get('/api/v1/auth/me').set('Cookie', cookie)).status).toBe(401);
  });
});

describe('POST /auth/logout', () => {
  it('204 and clears the cookie, with or without a session', async () => {
    for (const cookie of [clinicA.cookie, '']) {
      const res = await request(app).post('/api/v1/auth/logout').set('Cookie', cookie);
      expect(res.status).toBe(204);
      const set = ([] as string[]).concat(res.headers['set-cookie'] ?? []).join(';');
      expect(set).toMatch(new RegExp(`${SESSION_COOKIE}=;`));
      expect(set).toMatch(/Expires=Thu, 01 Jan 1970/);
    }
  });
});

describe('requireRole', () => {
  // A staff-only route, wired like the real app (T2.3+ routes use the same two middlewares).
  const staffApp = express();
  staffApp.use(requestId);
  staffApp.use(pinoHttp({ logger, genReqId: (req) => req.requestId }));
  staffApp.use(cookieParser());
  staffApp.get('/staff-only', requireAuth, requireRole(...STAFF_ROLES), (req, res) => {
    res.json({ role: req.auth?.role });
  });
  staffApp.use(notFoundHandler);
  staffApp.use(errorHandler);

  it('a patient token on a staff route → 403 forbidden', async () => {
    const mail = `patient@a-${run}.example.in`;
    await addUser(clinicA.id, 'patient', mail);
    const login = await request(app).post('/api/v1/auth/login').send({ clinicSlug: slugA, email: mail, password: PASSWORD });
    expect(login.status).toBe(200);
    expect(login.body.user.role).toBe('patient');
    const res = await request(staffApp).get('/staff-only').set('Cookie', sessionCookie(login));
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: { code: 'forbidden', message: 'Your role cannot do this.' } });
  });

  it('a staff token passes, no token is 401', async () => {
    expect((await request(staffApp).get('/staff-only').set('Cookie', clinicA.cookie)).body).toEqual({ role: 'owner' });
    expect((await request(staffApp).get('/staff-only')).status).toBe(401);
  });

  it('the role comes from the database, not from the token', async () => {
    // A patient who forges nothing but keeps an old token that said "owner" still gets 403.
    const mail = `patient2@a-${run}.example.in`;
    const id = await addUser(clinicA.id, 'patient', mail);
    const cookie = `${SESSION_COOKIE}=${signSession({ userId: id, clinicId: clinicA.id, role: 'owner' })}`;
    expect((await request(staffApp).get('/staff-only').set('Cookie', cookie)).status).toBe(403);
  });
});
