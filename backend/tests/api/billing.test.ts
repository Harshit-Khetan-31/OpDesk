// Billing: contracts/API.md "Billing" (T2.9): invoice list, detail, add line, issue, payments and the PDF.
// Clinics A and B sign up through the API. Draft invoices are inserted directly as the app role in the clinic's
// context (invoice_no comes from a trigger); lines, issuing and payments go through HTTP, and the database is read
// back after each write. List tests use a fresh clinic each, so the invoices of other tests never show up in a page.
// Money is always compared as exact strings: 0.10 + 0.20 must be '0.30', never 0.30000000000000004.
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
const SLOW = 60_000;
let db: pg.Client;

interface Session { clinicId: string; userId: string; cookie: string; slug: string }
let A: Session; // owner of clinic A
let B: Session; // owner of clinic B
let deskA: Session; // receptionist, full name 'Test User'
let adminA: Session;
let patientLoginA: Session;
let deptA: string;
let todayA = '';
let docA: Doctor; // fee 500, logged in
let patA: Patient;
let patB: Patient;

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const MONEY = /^\d+\.\d{2}$/;
const INVOICE_NO = /^INV-\d{4}-\d{6,}$/;

function cookieOf(res: request.Response): string {
  const c = ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((x) => x.startsWith(`${SESSION_COOKIE}=`));
  if (!c) throw new Error(`no cookie (status ${res.status})`);
  return c.split(';')[0]!;
}
/** `via` is the app the sign-up goes to: each createApp() has its own sign-up rate limiter (10 an hour). */
async function signup(tag: string, via: ReturnType<typeof createApp> = app): Promise<Session> {
  const slug = `bill-${tag}-${run}`;
  const res = await request(via).post('/api/v1/auth/signup-clinic').send({
    clinic: { name: `Clinic ${tag}`, slug, city: 'Pune', state: 'Maharashtra' },
    owner: { fullName: `Owner ${tag}`, email: `owner@${tag}-bill-${run}.example.in`, password: PASSWORD },
  });
  if (res.status !== 201) throw new Error(`signup ${tag}: ${res.status} ${JSON.stringify(res.body)}`);
  return { clinicId: res.body.clinic.id, userId: res.body.user.id, cookie: cookieOf(res), slug };
}
async function login(o: Session, email: string): Promise<Session> {
  const res = await request(app).post('/api/v1/auth/login').send({ clinicSlug: o.slug, email, password: PASSWORD });
  return { clinicId: o.clinicId, userId: res.body.user.id, cookie: cookieOf(res), slug: o.slug };
}
async function userWithRole(o: Session, role: string, tag: string): Promise<Session> {
  const email = `${tag}@${o.clinicId}-bill-${run}.example.in`;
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

/** Runs one read in a clinic's context. The shared client does one thing at a time, so never Promise.all these. */
const rows = <T extends pg.QueryResultRow>(o: Session, text: string, params: unknown[] = []) =>
  inClinic(db, o.clinicId, async () => (await db.query<T>(text, params)).rows);

// ---- fixtures ---------------------------------------------------------------------------------
let docSeq = 0;
interface Doctor { id: string; fullName: string; email: string; session: Session }
async function makeDoctor(o: Session, dept: string): Promise<Doctor> {
  const tag = `b${++docSeq}`;
  const fullName = `Dr. Billing ${tag}`;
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
async function makePatient(o: Session): Promise<Patient> {
  const fullName = `Bill Patient ${++patSeq}`;
  const res = await as(o).post('/patients', { fullName, gender: 'female', dateOfBirth: '1990-05-17', phone: nextPhone() });
  expect(res.status).toBe(201);
  return { id: res.body.id, fullName, mrn: res.body.mrn };
}

/** A draft invoice inserted directly (the system creates invoices; the API only edits them). Returns its id. */
async function makeDraft(o: Session, patientId: string): Promise<string> {
  return inClinic(db, o.clinicId, async () =>
    (await db.query<{ id: string }>(
      `insert into invoices (clinic_id, patient_id, status) values ($1, $2, 'draft') returning id::text`,
      [o.clinicId, patientId])).rows[0]!.id);
}
const ITEM = { itemType: 'other', description: 'Dressing', quantity: '1', unitPrice: '10.00' };
type Line = [description: string, quantity: string, unitPrice: string];
async function addLine(s: Session, id: string, [description, quantity, unitPrice]: Line, itemType = 'other') {
  const res = await as(s).post(`/invoices/${id}/items`, { itemType, description, quantity, unitPrice });
  expectStatus(res, 201);
  return res;
}
const issue = (s: Session, id: string) => as(s).post(`/invoices/${id}/issue`);
const pay = (s: Session, id: string, amount: string, method = 'cash', reference?: string) =>
  as(s).post(`/invoices/${id}/payments`, reference === undefined ? { amount, method } : { amount, method, reference });

type State = 'draft' | 'issued' | 'partially_paid' | 'paid';
/** An invoice for `patient` with `lines`, taken (through the API) to `state`. Partial pays 0.01; paid pays the whole total. */
async function invoiceWith(o: Session, patient: Patient, lines: Line[], state: State = 'draft'): Promise<string> {
  const id = await makeDraft(o, patient.id);
  for (const l of lines) await addLine(o, id, l);
  if (state === 'draft') return id;
  expectStatus(await issue(o, id), 200);
  if (state === 'issued') return id;
  const total = (await as(o).get(`/invoices/${id}`)).body.total as string;
  expectStatus(await pay(o, id, state === 'paid' ? total : '0.01'), 201);
  return id;
}

/** Everything the billing endpoints may write for one invoice, counted straight from the tables. */
interface Snap { status: string; subtotal: string; total: string; issued: boolean; items: number; payments: number; paid: string }
const snap = async (o: Session, id: string): Promise<Snap> => (await rows<Snap>(o, `
  select i.status::text, i.subtotal::text, i.total::text, i.issued_at is not null as issued,
         (select count(*)::int from invoice_items ii where ii.invoice_id = i.id) as items,
         (select count(*)::int from payments p where p.invoice_id = i.id) as payments,
         (select coalesce(sum(p.amount), 0)::text from payments p where p.invoice_id = i.id) as paid
    from invoices i where i.id = $1`, [id]))[0]!;

/** A clinic of its own (with its own sign-up limiter) and one patient, for the list tests. */
let freshSeq = 0;
async function freshClinic(): Promise<{ o: Session; patient: Patient }> {
  const o = await signup(`f${++freshSeq}`, createApp());
  return { o, patient: await makePatient(o) };
}
const ids = (body: { items: { id: string }[] }) => body.items.map((i) => i.id);

// ---- PDF helpers ---------------------------------------------------------------------------------
/** Collects the whole response body as a Buffer (superagent does not buffer application/pdf by itself). */
const binary = (res: request.Response, cb: (err: Error | null, body: unknown) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};
const getPdf = (s: Session, id: string) => request(app).get(`/api/v1/invoices/${id}/pdf`).set('Cookie', s.cookie).buffer(true).parse(binary);
/** Page objects in the file: `/Type /Page` but not `/Type /Pages`. */
const pageCount = (pdf: Buffer) => (pdf.toString('latin1').match(/\/Type \/Page(?!s)/g) ?? []).length;
const noInvoicesBody = { items: [], nextCursor: null };

beforeAll(async () => {
  db = await appClient();
  A = await signup('a');
  B = await signup('b');
  deskA = await userWithRole(A, 'receptionist', 'desk');
  adminA = await userWithRole(A, 'admin', 'admin');
  patientLoginA = await userWithRole(A, 'patient', 'pat-bill');
  deptA = (await as(A).post('/departments', { name: 'General Medicine' })).body.id;
  todayA = await inClinic(db, A.clinicId, async () =>
    (await db.query<{ d: string }>('select (now() at time zone timezone)::date::text as d from clinics')).rows[0]!.d);
  docA = await makeDoctor(A, deptA);
  patA = await makePatient(A);
  patB = await makePatient(B);

  // ICD codes are a global catalog: the owner loads them (other test files insert the same rows).
  const owner = await ownerClient();
  try {
    await owner.query(`insert into icd_codes (code, title, chapter) values ('R50.9', 'Fever, unspecified', 'Symptoms') on conflict do nothing`);
  } finally {
    await owner.end();
  }
});

afterAll(async () => {
  await db.end();
  await closePools();
});

// =============================================================================================
describe('GET /invoices/:id', () => {
  it('returns the exact contract shape: money as 2-decimal strings summed by the database, lines by lineNo, payments oldest first with the receiver name', async () => {
    const id = await makeDraft(A, patA.id);
    // Lines inserted out of order: the API must sort by line number, not by storage order.
    await inClinic(db, A.clinicId, () => db.query(
      `insert into invoice_items (invoice_id, line_no, clinic_id, item_type, description, quantity, unit_price) values
         ($1, 2, $2, 'other', 'Dressing', 1, 0.20), ($1, 1, $2, 'consultation', 'OPD consultation', 1, 0.10)`, [id, A.clinicId]));
    expectStatus(await issue(deskA, id), 200);
    expectStatus(await pay(A, id, '0.10'), 201); // by the owner
    expectStatus(await pay(deskA, id, '0.05', 'upi', 'UPI-77'), 201); // by the receptionist

    const res = await as(adminA).get(`/invoices/${id}`);
    expectStatus(res, 200);
    expect(Object.keys(res.body).sort()).toEqual([
      'admissionId', 'amountDue', 'amountPaid', 'appointmentId', 'createdAt', 'discount', 'id', 'invoiceNo', 'issuedAt',
      'items', 'notes', 'patient', 'payments', 'status', 'subtotal', 'tax', 'total',
    ]);
    expect(res.body).toEqual({
      id,
      invoiceNo: expect.stringMatching(INVOICE_NO),
      status: 'partially_paid',
      patient: { id: patA.id, fullName: patA.fullName, mrn: patA.mrn },
      appointmentId: null,
      admissionId: null,
      items: [
        { lineNo: 1, itemType: 'consultation', description: 'OPD consultation', quantity: '1.00', unitPrice: '0.10', amount: '0.10' },
        { lineNo: 2, itemType: 'other', description: 'Dressing', quantity: '1.00', unitPrice: '0.20', amount: '0.20' },
      ],
      subtotal: '0.30', discount: '0.00', tax: '0.00', total: '0.30',
      amountPaid: '0.15', amountDue: '0.15',
      payments: [
        { id: expect.stringMatching(/^\d+$/), amount: '0.10', method: 'cash', reference: null, paidAt: expect.stringMatching(ISO), receivedBy: 'Owner a' },
        { id: expect.stringMatching(/^\d+$/), amount: '0.05', method: 'upi', reference: 'UPI-77', paidAt: expect.stringMatching(ISO), receivedBy: 'Test User' },
      ],
      issuedAt: expect.stringMatching(ISO),
      createdAt: expect.stringMatching(ISO),
      notes: null,
    });
    expect(Object.keys(res.body.patient).sort()).toEqual(['fullName', 'id', 'mrn']);
    expect(Object.keys(res.body.items[0]).sort()).toEqual(['amount', 'description', 'itemType', 'lineNo', 'quantity', 'unitPrice']);
    expect(Object.keys(res.body.payments[0]).sort()).toEqual(['amount', 'id', 'method', 'paidAt', 'receivedBy', 'reference']);
    for (const k of ['subtotal', 'discount', 'tax', 'total', 'amountPaid', 'amountDue']) {
      expect(typeof res.body[k], k).toBe('string');
      expect(res.body[k], k).toMatch(MONEY);
    }
    for (const it of res.body.items) for (const k of ['quantity', 'unitPrice', 'amount']) expect(it[k]).toMatch(MONEY);
    expect(JSON.stringify(res.body)).not.toContain('0.30000000000000004');
    expect(typeof res.body.payments[0].paidAt).toBe('string');
  });

  it('adds 0.10 and 0.20 to exactly 0.30 (total, due before and after the last payment, no float noise)', async () => {
    const id = await invoiceWith(A, patA, [['Item one', '1', '0.10'], ['Item two', '1', '0.20']], 'issued');
    const before = await as(A).get(`/invoices/${id}`);
    expect(before.body).toMatchObject({ subtotal: '0.30', total: '0.30', amountPaid: '0.00', amountDue: '0.30' });
    expectStatus(await pay(A, id, '0.10'), 201);
    expectStatus(await pay(A, id, '0.20'), 201);
    const after = await as(A).get(`/invoices/${id}`);
    expect(after.body).toMatchObject({ status: 'paid', total: '0.30', amountPaid: '0.30', amountDue: '0.00' });
    expect(after.text).not.toMatch(/0\.3000000/);
  });

  it('answers 404 for an unknown id and 400 for an id that is not a number', async () => {
    const missing = await as(A).get('/invoices/999999999');
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('not_found');
    const bad = await as(A).get('/invoices/abc');
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('invalid');
    expect(bad.body.error.fields).toHaveProperty('id');
  });
});

// =============================================================================================
describe('POST /invoices/:id/items', () => {
  it('adds a line to a draft: 201 with the full invoice, subtotal and total recomputed by the database, rows in the tables', async () => {
    const id = await makeDraft(A, patA.id);
    const first = await as(deskA).post(`/invoices/${id}/items`, { itemType: 'consultation', description: 'OPD consultation', quantity: '1', unitPrice: '0.10' });
    expectStatus(first, 201);
    expect(first.body).toMatchObject({
      id, status: 'draft', subtotal: '0.10', total: '0.10', amountPaid: '0.00', amountDue: '0.10', issuedAt: null,
      items: [{ lineNo: 1, itemType: 'consultation', description: 'OPD consultation', quantity: '1.00', unitPrice: '0.10', amount: '0.10' }],
    });
    const second = await as(deskA).post(`/invoices/${id}/items`, { itemType: 'lab', description: 'Blood sugar', quantity: '1', unitPrice: '0.20' });
    expectStatus(second, 201);
    expect(second.body.items.map((i: { lineNo: number }) => i.lineNo)).toEqual([1, 2]);
    expect(second.body).toMatchObject({ subtotal: '0.30', total: '0.30', amountDue: '0.30' });

    expect(await rows(A, `select line_no::int, item_type::text, description, quantity::text, unit_price::text, amount::text from invoice_items where invoice_id = $1 order by line_no`, [id]))
      .toEqual([
        { line_no: 1, item_type: 'consultation', description: 'OPD consultation', quantity: '1.00', unit_price: '0.10', amount: '0.10' },
        { line_no: 2, item_type: 'lab', description: 'Blood sugar', quantity: '1.00', unit_price: '0.20', amount: '0.20' },
      ]);
    expect(await rows(A, `select subtotal::text, discount::text, tax::text, total::text, status::text from invoices where id = $1`, [id]))
      .toEqual([{ subtotal: '0.30', discount: '0.00', tax: '0.00', total: '0.30', status: 'draft' }]);
  });

  it('lets the database compute amount = quantity x unit price for awkward numbers (1234.56 x 3, 2.5 x 1234.56, 99999.99)', async () => {
    const id = await makeDraft(A, patA.id);
    const r1 = await addLine(A, id, ['Procedure', '3', '1234.56']);
    expect(r1.body.items[0]).toMatchObject({ quantity: '3.00', unitPrice: '1234.56', amount: '3703.68' });
    expect(r1.body).toMatchObject({ subtotal: '3703.68', total: '3703.68' });
    const r2 = await addLine(A, id, ['Half units', '2.5', '1234.56']);
    expect(r2.body.items[1]).toMatchObject({ quantity: '2.50', amount: '3086.40' });
    expect(r2.body).toMatchObject({ subtotal: '6790.08', total: '6790.08' });
    const r3 = await addLine(A, id, ['Big ticket', '1', '99999.99']);
    expect(r3.body.items[2]).toMatchObject({ amount: '99999.99' });
    expect(r3.body).toMatchObject({ subtotal: '106790.07', total: '106790.07', amountDue: '106790.07' });
    expect((await snap(A, id))).toMatchObject({ subtotal: '106790.07', total: '106790.07', items: 3 });
  });

  it('accepts the boundary values: 200-character description, price 0, quantity 0.01 and 99999', async () => {
    const id = await makeDraft(A, patA.id);
    await addLine(A, id, ['d'.repeat(200), '1', '0']);
    const r = await addLine(A, id, ['Fraction', '0.01', '100.00']);
    expect(r.body.items[1]).toMatchObject({ quantity: '0.01', amount: '1.00' });
    const big = await addLine(A, id, ['Many', '99999', '1.50']);
    expect(big.body.items[2]).toMatchObject({ quantity: '99999.00', amount: '149998.50' });
    expect(big.body.subtotal).toBe('149999.50');
  });

  it('numbers lines 1..n and 5 PARALLEL additions get 5 distinct line numbers, no errors, and an exact subtotal', async () => {
    const id = await makeDraft(A, patA.id);
    const prices = ['0.10', '0.20', '0.30', '0.70', '1234.56'];
    const results = await Promise.all(prices.map((p, i) =>
      as([A, deskA, adminA, A, deskA][i]!).post(`/invoices/${id}/items`, { itemType: 'other', description: `Parallel ${p}`, quantity: '1', unitPrice: p })));
    for (const r of results) expectStatus(r, 201);
    const lines = await rows<{ line_no: number; unit_price: string }>(A, `select line_no::int, unit_price::text from invoice_items where invoice_id = $1 order by line_no`, [id]);
    expect(lines.map((l) => l.line_no)).toEqual([1, 2, 3, 4, 5]);
    expect(lines.map((l) => l.unit_price).sort()).toEqual([...prices].sort());
    expect(await snap(A, id)).toMatchObject({ items: 5, subtotal: '1235.86', total: '1235.86' });
    const detail = await as(A).get(`/invoices/${id}`);
    expect(detail.body).toMatchObject({ subtotal: '1235.86', total: '1235.86', amountDue: '1235.86' });
    expect(detail.body.items.map((i: { lineNo: number }) => i.lineNo)).toEqual([1, 2, 3, 4, 5]);
  });

  it.each<[State | 'void']>([['issued'], ['partially_paid'], ['paid'], ['void']])(
    'answers 409 invoice_locked for a %s invoice and changes nothing', async (state) => {
      const id = await invoiceWith(A, patA, [['Consultation', '1', '100.00']], state === 'void' ? 'issued' : state);
      if (state === 'void') await inClinic(db, A.clinicId, () => db.query(`update invoices set status = 'void' where id = $1`, [id]));
      const before = await snap(A, id);
      expect(before).toMatchObject({ status: state, items: 1, subtotal: '100.00' });
      const res = await as(A).post(`/invoices/${id}/items`, ITEM);
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('invoice_locked');
      expect(await snap(A, id)).toEqual(before);
    });

  const bad = (over: object) => ({ ...ITEM, ...over });
  it.each<[string, object, string]>([
    ['quantity 0', bad({ quantity: '0' }), 'quantity'],
    ['quantity 0.00', bad({ quantity: '0.00' }), 'quantity'],
    ['quantity with three decimals', bad({ quantity: '1.234' }), 'quantity'],
    ['a negative quantity', bad({ quantity: '-1' }), 'quantity'],
    ['quantity 100000 (six digits)', bad({ quantity: '100000' }), 'quantity'],
    ['a quantity that is not a number', bad({ quantity: 'abc' }), 'quantity'],
    ['an empty quantity', bad({ quantity: '' }), 'quantity'],
    ['a quantity sent as a JSON number', bad({ quantity: 1 }), 'quantity'],
    ['a missing quantity', bad({ quantity: undefined }), 'quantity'],
    ['a negative unit price', bad({ unitPrice: '-5' }), 'unitPrice'],
    ['a unit price with three decimals', bad({ unitPrice: '1.234' }), 'unitPrice'],
    ['a unit price that is not a number', bad({ unitPrice: 'ten' }), 'unitPrice'],
    ['a unit price sent as a JSON number', bad({ unitPrice: 10 }), 'unitPrice'],
    ['a missing unit price', bad({ unitPrice: undefined }), 'unitPrice'],
    ['an unknown item type', bad({ itemType: 'gift' }), 'itemType'],
    ['a missing item type', bad({ itemType: undefined }), 'itemType'],
    ['an empty description', bad({ description: '' }), 'description'],
    ['a blank description', bad({ description: '    ' }), 'description'],
    ['a 201-character description', bad({ description: 'd'.repeat(201) }), 'description'],
  ])('answers 400 for %s and writes nothing', async (_name, body, field) => {
    const id = await makeDraft(A, patA.id);
    const res = await as(A).post(`/invoices/${id}/items`, body);
    expectStatus(res, 400);
    expect(res.body.error.code).toBe('invalid');
    expect(res.body.error.fields).toHaveProperty([field]);
    expect(await snap(A, id)).toMatchObject({ items: 0, subtotal: '0.00', total: '0.00', status: 'draft' });
  });

  it('answers 400 (not 500) for a line whose amount does not fit the money column, and writes nothing', async () => {
    const id = await makeDraft(A, patA.id);
    await addLine(A, id, ['Existing', '1', '5.00']);
    const res = await as(A).post(`/invoices/${id}/items`, bad({ quantity: '99999', unitPrice: '9999999999.99' }));
    expectStatus(res, 400);
    expect(res.body.error.code).toBe('invalid');
    expect(await snap(A, id)).toMatchObject({ items: 1, subtotal: '5.00', total: '5.00' });
  });

  it('answers 404 for an unknown invoice id', async () => {
    const res = await as(A).post('/invoices/999999999/items', ITEM);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('not_found');
  });
});

// =============================================================================================
describe('POST /invoices/:id/issue', () => {
  it('issues a draft with lines: 200 issued, issuedAt set (now), status and issued_at stored', async () => {
    const id = await invoiceWith(A, patA, [['Consultation', '1', '250.00']]);
    expect(await snap(A, id)).toMatchObject({ status: 'draft', issued: false });
    const t0 = Date.now();
    const res = await issue(deskA, id);
    expectStatus(res, 200);
    expect(res.body).toMatchObject({ id, status: 'issued', total: '250.00', amountPaid: '0.00', amountDue: '250.00', payments: [] });
    expect(res.body.issuedAt).toMatch(ISO);
    expect(Math.abs(Date.parse(res.body.issuedAt) - t0)).toBeLessThan(60_000);
    expect(await snap(A, id)).toMatchObject({ status: 'issued', issued: true, items: 1 });
    expect(await rows(A, `select date_trunc('milliseconds', issued_at) = $2::timestamptz as same from invoices where id = $1`, [id, res.body.issuedAt])).toEqual([{ same: true }]);
  });

  it('answers 409 invoice_empty for a draft without lines and leaves it a draft', async () => {
    const id = await makeDraft(A, patA.id);
    const res = await issue(A, id);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('invoice_empty');
    expect(await snap(A, id)).toMatchObject({ status: 'draft', issued: false, items: 0 });
  });

  it.each<[State]>([['issued'], ['partially_paid'], ['paid']])(
    'answers 409 invalid_transition when issuing a %s invoice again, and keeps the first issue time', async (state) => {
      const id = await invoiceWith(A, patA, [['Consultation', '1', '100.00']], state);
      const before = await snap(A, id);
      const issuedAt = (await rows<{ t: string }>(A, `select issued_at::text as t from invoices where id = $1`, [id]))[0]!.t;
      const res = await issue(A, id);
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('invalid_transition');
      expect(await snap(A, id)).toEqual(before);
      expect(await rows(A, `select issued_at::text as t from invoices where id = $1`, [id])).toEqual([{ t: issuedAt }]);
    });

  it('answers 404 for an unknown invoice id', async () => {
    expect((await issue(A, '999999999')).status).toBe(404);
  });
});

// =============================================================================================
describe('POST /invoices/:id/payments', () => {
  it('records a partial payment (201 partially_paid, exact paid and due), then the final one makes it paid', async () => {
    const id = await invoiceWith(A, patA, [['Procedure', '3', '1234.56']], 'issued'); // 3703.68
    const first = await pay(deskA, id, '1000.01', 'card', 'XXXX-4242');
    expectStatus(first, 201);
    expect(first.body).toMatchObject({ id, status: 'partially_paid', total: '3703.68', amountPaid: '1000.01', amountDue: '2703.67' });
    expect(first.body.payments).toEqual([
      { id: expect.stringMatching(/^\d+$/), amount: '1000.01', method: 'card', reference: 'XXXX-4242', paidAt: expect.stringMatching(ISO), receivedBy: 'Test User' },
    ]);
    expect(await snap(A, id)).toMatchObject({ status: 'partially_paid', payments: 1, paid: '1000.01' });

    const last = await pay(deskA, id, '2703.67', 'upi');
    expectStatus(last, 201);
    expect(last.body).toMatchObject({ status: 'paid', amountPaid: '3703.68', amountDue: '0.00' });
    expect(last.body.payments.map((p: { amount: string }) => p.amount)).toEqual(['1000.01', '2703.67']);
    expect(await snap(A, id)).toMatchObject({ status: 'paid', payments: 2, paid: '3703.68' });
  });

  it('stores the signed-in user as received_by (and the method and reference) for each role', async () => {
    const id = await invoiceWith(A, patA, [['Consultation', '1', '300.00']], 'issued');
    expectStatus(await pay(deskA, id, '100.00', 'cash'), 201);
    expectStatus(await pay(adminA, id, '100.00', 'upi', 'UPI-REF-9'), 201);
    const last = await pay(A, id, '100.00', 'insurance', 'CLAIM-1');
    expectStatus(last, 201);
    expect(last.body.payments.map((p: { receivedBy: string }) => p.receivedBy)).toEqual(['Test User', 'Test User', 'Owner a']);
    expect(await rows(A, `select received_by::text, method::text, reference, amount::text from payments where invoice_id = $1 order by id`, [id])).toEqual([
      { received_by: deskA.userId, method: 'cash', reference: null, amount: '100.00' },
      { received_by: adminA.userId, method: 'upi', reference: 'UPI-REF-9', amount: '100.00' },
      { received_by: A.userId, method: 'insurance', reference: 'CLAIM-1', amount: '100.00' },
    ]);
    expect(deskA.userId).not.toBe(adminA.userId);
  });

  it('answers 409 overpayment above the amount due, stores no payment and leaves the status alone', async () => {
    const id = await invoiceWith(A, patA, [['Consultation', '1', '100.00']], 'issued');
    const before = await snap(A, id);
    const over = await pay(A, id, '100.01');
    expect(over.status).toBe(409);
    expect(over.body.error.code).toBe('overpayment');
    expect(await snap(A, id)).toEqual(before);
    expect(before).toMatchObject({ status: 'issued', payments: 0, paid: '0' });

    // after a partial payment the limit is the amount still due
    expectStatus(await pay(A, id, '60.00'), 201);
    const mid = await snap(A, id);
    expect(mid).toMatchObject({ status: 'partially_paid', payments: 1, paid: '60.00' });
    const over2 = await pay(A, id, '40.01');
    expect(over2.status).toBe(409);
    expect(over2.body.error.code).toBe('overpayment');
    expect(await snap(A, id)).toEqual(mid);
    const detail = await as(A).get(`/invoices/${id}`);
    expect(detail.body).toMatchObject({ status: 'partially_paid', amountPaid: '60.00', amountDue: '40.00' });
    expect(detail.body.payments).toHaveLength(1);
  });

  it.each<[string]>([['paid'], ['draft'], ['void']])(
    'answers 409 invoice_not_payable for a %s invoice and stores no payment', async (state) => {
      const id = await invoiceWith(A, patA, [['Consultation', '1', '100.00']], state === 'paid' ? 'paid' : state === 'void' ? 'issued' : 'draft');
      if (state === 'void') await inClinic(db, A.clinicId, () => db.query(`update invoices set status = 'void' where id = $1`, [id]));
      const before = await snap(A, id);
      const res = await pay(A, id, '1.00');
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('invoice_not_payable');
      expect(await snap(A, id)).toEqual(before);
      expect(before.status).toBe(state);
    });

  const base = { amount: '10.00', method: 'cash' };
  it.each<[string, object, string]>([
    ['amount 0', { ...base, amount: '0' }, 'amount'],
    ['amount 0.00', { ...base, amount: '0.00' }, 'amount'],
    ["amount '-5'", { ...base, amount: '-5' }, 'amount'],
    ['amount with three decimals (12.345)', { ...base, amount: '12.345' }, 'amount'],
    ['an amount that is not a number', { ...base, amount: 'ten' }, 'amount'],
    ['an amount sent as a JSON number', { ...base, amount: 10 }, 'amount'],
    ['a missing amount', { method: 'cash' }, 'amount'],
    ['an unknown method', { ...base, method: 'bitcoin' }, 'method'],
    ['an upper-case method', { ...base, method: 'CASH' }, 'method'],
    ['a missing method', { amount: '10.00' }, 'method'],
    ['a reference of 81 characters', { ...base, reference: 'r'.repeat(81) }, 'reference'],
  ])('answers 400 for %s and stores no payment', async (_name, body, field) => {
    const id = await invoiceWith(A, patA, [['Consultation', '1', '100.00']], 'issued');
    const res = await as(A).post(`/invoices/${id}/payments`, body);
    expectStatus(res, 400);
    expect(res.body.error.code).toBe('invalid');
    expect(res.body.error.fields).toHaveProperty([field]);
    expect(await snap(A, id)).toMatchObject({ status: 'issued', payments: 0, paid: '0' });
  });

  it('accepts a reference of exactly 80 characters and the four methods', async () => {
    const id = await invoiceWith(A, patA, [['Consultation', '1', '40.00']], 'issued');
    const ref = 'r'.repeat(80);
    const first = await pay(A, id, '10.00', 'cash', ref);
    expectStatus(first, 201);
    expect(first.body.payments[0].reference).toBe(ref);
    for (const m of ['upi', 'card', 'insurance']) expectStatus(await pay(A, id, '10.00', m), 201);
    expect(await rows(A, `select method::text from payments where invoice_id = $1 order by id`, [id]))
      .toEqual([{ method: 'cash' }, { method: 'upi' }, { method: 'card' }, { method: 'insurance' }]);
    expect(await snap(A, id)).toMatchObject({ status: 'paid', paid: '40.00' });
  });

  it('8 PARALLEL payments of 100.00 against 500.00 due: exactly 5 x 201 and 3 x 409, paid total 500.00, status paid', async () => {
    const id = await invoiceWith(A, patA, [['Ward charge', '1', '500.00']], 'issued');
    const who = [A, deskA, adminA, A, deskA, adminA, A, deskA];
    const results = await Promise.all(who.map((s) => pay(s, id, '100.00')));
    expect(results.map((r) => r.status).sort(), JSON.stringify(results.map((r) => r.body.error ?? null))).toEqual([201, 201, 201, 201, 201, 409, 409, 409]);
    // The invoice lock serializes the eight. The sixth payment can only run after the fifth made the invoice
    // `paid`, so the three refusals are always `invoice_not_payable`; none of them can be an overpayment.
    for (const r of results.filter((x) => x.status === 409)) expect(r.body.error.code).toBe('invoice_not_payable');
    expect(await snap(A, id)).toMatchObject({ status: 'paid', payments: 5, paid: '500.00' });
    const detail = await as(A).get(`/invoices/${id}`);
    expect(detail.body).toMatchObject({ status: 'paid', amountPaid: '500.00', amountDue: '0.00' });
    expect(detail.body.payments).toHaveLength(5);
  }, SLOW);

  it('8 PARALLEL payments of 150.00 against 500.00 due: 3 x 201, 5 x 409 overpayment, paid total 450.00, status partially_paid', async () => {
    const id = await invoiceWith(A, patA, [['Ward charge', '1', '500.00']], 'issued');
    const who = [A, deskA, adminA, A, deskA, adminA, A, deskA];
    const results = await Promise.all(who.map((s) => pay(s, id, '150.00')));
    expect(results.map((r) => r.status).sort(), JSON.stringify(results.map((r) => r.body.error ?? null))).toEqual([201, 201, 201, 409, 409, 409, 409, 409]);
    for (const r of results.filter((x) => x.status === 409)) expect(r.body.error.code).toBe('overpayment');
    expect(await snap(A, id)).toMatchObject({ status: 'partially_paid', payments: 3, paid: '450.00' });
    const detail = await as(A).get(`/invoices/${id}`);
    expect(detail.body).toMatchObject({ status: 'partially_paid', amountPaid: '450.00', amountDue: '50.00' });
  }, SLOW);

  it('answers 404 for an unknown invoice id', async () => {
    const res = await pay(A, '999999999', '10.00');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('not_found');
  });
});

// =============================================================================================
describe('GET /invoices (list)', () => {
  it('lists newest first with the exact row shape and per-row amountPaid / amountDue', async () => {
    const { o, patient } = await freshClinic();
    const draft = await invoiceWith(o, patient, [['Item one', '1', '0.10'], ['Item two', '1', '0.20']]);
    const partial = await invoiceWith(o, patient, [['Procedure', '1', '100.00']], 'issued');
    expectStatus(await pay(o, partial, '33.33'), 201);
    const paid = await invoiceWith(o, patient, [['Procedure', '3', '1234.56']], 'paid');

    const res = await as(o).get('/invoices');
    expectStatus(res, 200);
    expect(Object.keys(res.body).sort()).toEqual(['items', 'nextCursor']);
    expect(res.body.nextCursor).toBeNull();
    expect(ids(res.body)).toEqual([paid, partial, draft]);
    const row = (id: string, status: string, total: string, amountPaid: string, amountDue: string, issued: boolean) => ({
      id, invoiceNo: expect.stringMatching(INVOICE_NO), status,
      patient: { id: patient.id, fullName: patient.fullName, mrn: patient.mrn },
      total, amountPaid, amountDue,
      issuedAt: issued ? expect.stringMatching(ISO) : null,
      createdAt: expect.stringMatching(ISO),
    });
    expect(res.body.items).toEqual([
      row(paid, 'paid', '3703.68', '3703.68', '0.00', true),
      row(partial, 'partially_paid', '100.00', '33.33', '66.67', true),
      row(draft, 'draft', '0.30', '0.00', '0.30', false),
    ]);
    expect(Object.keys(res.body.items[0]).sort()).toEqual(['amountDue', 'amountPaid', 'createdAt', 'id', 'invoiceNo', 'issuedAt', 'patient', 'status', 'total']);
    const nos = res.body.items.map((i: { invoiceNo: string }) => i.invoiceNo);
    expect(new Set(nos).size).toBe(3);
  }, SLOW);

  it('filters by status: each of the five statuses returns only its own invoice', async () => {
    const { o, patient } = await freshClinic();
    const lines: Line[] = [['Procedure', '1', '100.00']];
    const draft = await invoiceWith(o, patient, lines);
    const issuedId = await invoiceWith(o, patient, lines, 'issued');
    const partial = await invoiceWith(o, patient, lines, 'partially_paid');
    const paid = await invoiceWith(o, patient, lines, 'paid');
    const voided = await invoiceWith(o, patient, lines, 'issued');
    await inClinic(db, o.clinicId, () => db.query(`update invoices set status = 'void' where id = $1`, [voided]));

    const all = await as(o).get('/invoices');
    expect(ids(all.body)).toEqual([voided, paid, partial, issuedId, draft]);
    const expected: Record<string, string> = { draft, issued: issuedId, partially_paid: partial, paid, void: voided };
    for (const [status, id] of Object.entries(expected)) {
      const res = await as(o).get(`/invoices?status=${status}`);
      expectStatus(res, 200);
      expect(ids(res.body), status).toEqual([id]);
      expect(res.body.items[0].status).toBe(status);
    }
  }, SLOW);

  it('filters by from / to (inclusive, on the issue date in Asia/Kolkata; a draft uses its creation date)', async () => {
    const { o, patient } = await freshClinic();
    const lines: Line[] = [['Procedure', '1', '10.00']];
    const jan10 = await invoiceWith(o, patient, lines, 'issued');
    const jan15 = await invoiceWith(o, patient, lines, 'issued'); // 00:30 IST = 14 Jan 19:00 UTC: the clinic date is the 15th
    const jan20 = await invoiceWith(o, patient, lines, 'issued');
    const draft = await invoiceWith(o, patient, lines); // created 17 Jan
    await inClinic(db, o.clinicId, async () => {
      const set = (id: string, ts: string) => db.query(`update invoices set issued_at = $2::timestamptz where id = $1`, [id, ts]);
      await set(jan10, '2026-01-10T10:00:00+05:30');
      await set(jan15, '2026-01-15T00:30:00+05:30');
      await set(jan20, '2026-01-20T12:00:00+05:30');
      await db.query(`update invoices set created_at = '2026-01-17T09:00:00+05:30'::timestamptz where id = $1`, [draft]);
    });
    const list = async (q: string) => ids((await as(o).get(`/invoices${q}`)).body);

    expect(await list('')).toEqual([draft, jan20, jan15, jan10]);
    expect(await list('?from=2026-01-15&to=2026-01-17')).toEqual([draft, jan15]); // both edges are inclusive
    expect(await list('?from=2026-01-15&to=2026-01-15')).toEqual([jan15]);
    expect(await list('?to=2026-01-14')).toEqual([jan10]); // a UTC-based filter would also return jan15
    expect(await list('?from=2026-01-16')).toEqual([draft, jan20]);
    expect(await list('?from=2026-01-20')).toEqual([jan20]);
    expect(await list('?from=2026-01-21')).toEqual([]);
    expect(await list('?to=2026-01-09')).toEqual([]);
    expect(await list('?from=2026-01-10&to=2026-01-20&status=issued')).toEqual([jan20, jan15, jan10]);
    expect(await list('?from=2026-01-10&to=2026-01-20&status=draft')).toEqual([draft]);
  }, SLOW);

  it('pages with limit=3 over 8 invoices: no duplicates, none missing, nextCursor null at the end, and an invoice added between pages is not in later pages', async () => {
    const { o, patient } = await freshClinic();
    const made: string[] = [];
    for (let n = 1; n <= 8; n++) made.push(await makeDraft(o, patient.id));
    const expected = [...made].reverse(); // newest first

    const p1 = await as(o).get('/invoices?limit=3');
    expectStatus(p1, 200);
    expect(p1.body.items).toHaveLength(3);
    expect(typeof p1.body.nextCursor).toBe('string');

    const late = await makeDraft(o, patient.id); // arrives after page 1 was read

    const p2 = await as(o).get(`/invoices?limit=3&cursor=${encodeURIComponent(p1.body.nextCursor)}`);
    expectStatus(p2, 200);
    expect(p2.body.items).toHaveLength(3);
    expect(typeof p2.body.nextCursor).toBe('string');
    const p3 = await as(o).get(`/invoices?limit=3&cursor=${encodeURIComponent(p2.body.nextCursor)}`);
    expectStatus(p3, 200);
    expect(p3.body.items).toHaveLength(2);
    expect(p3.body.nextCursor).toBeNull();

    const seen = [...ids(p1.body), ...ids(p2.body), ...ids(p3.body)];
    expect(seen).toEqual(expected);
    expect(new Set(seen).size).toBe(8);
    expect(seen).not.toContain(late);
    // a fresh read starts with the new invoice
    expect(ids((await as(o).get('/invoices?limit=3')).body)[0]).toBe(late);
  }, SLOW);

  it('ends with nextCursor null when the count is an exact multiple of the limit, and keeps the filter across pages', async () => {
    const { o, patient } = await freshClinic();
    const drafts: string[] = [];
    for (let n = 1; n <= 6; n++) drafts.push(await makeDraft(o, patient.id));
    const issuedId = await invoiceWith(o, patient, [['Procedure', '1', '10.00']], 'issued'); // newest, other status
    const p1 = await as(o).get('/invoices?status=draft&limit=3');
    expect(ids(p1.body)).toEqual(drafts.slice(3).reverse());
    expect(p1.body.nextCursor).not.toBeNull();
    const p2 = await as(o).get(`/invoices?status=draft&limit=3&cursor=${encodeURIComponent(p1.body.nextCursor)}`);
    expect(ids(p2.body)).toEqual(drafts.slice(0, 3).reverse());
    expect(p2.body.nextCursor).toBeNull();
    expect([...ids(p1.body), ...ids(p2.body)]).not.toContain(issuedId);
  }, SLOW);

  it('uses a default page of 25 and accepts limit=50', async () => {
    const { o, patient } = await freshClinic();
    await inClinic(db, o.clinicId, () => db.query(
      `insert into invoices (clinic_id, patient_id, status) select $1, $2, 'draft' from generate_series(1, 27)`, [o.clinicId, patient.id]));
    const def = await as(o).get('/invoices');
    expectStatus(def, 200);
    expect(def.body.items).toHaveLength(25);
    expect(def.body.nextCursor).not.toBeNull();
    const max = await as(o).get('/invoices?limit=50');
    expectStatus(max, 200);
    expect(max.body.items).toHaveLength(27);
    expect(max.body.nextCursor).toBeNull();
    const one = await as(o).get('/invoices?limit=1');
    expect(one.body.items).toHaveLength(1);
    expect(one.body.nextCursor).not.toBeNull();
  }, SLOW);

  it('returns an empty page for a clinic without invoices', async () => {
    const { o } = await freshClinic();
    const res = await as(o).get('/invoices');
    expectStatus(res, 200);
    expect(res.body).toEqual(noInvoicesBody);
  }, SLOW);

  const b64 = (v: string) => Buffer.from(v).toString('base64url');
  it.each<[string, string]>([
    ['text that is not base64 JSON', 'not-a-cursor!!'],
    ['valid base64 of text that is not JSON', b64('hello')],
    ['JSON null', b64('null')],
    ['JSON with another key', b64('{"x":"5"}')],
    ['a numeric id inside the cursor', b64('{"i":5}')],
    ['a non-numeric id', b64('{"i":"abc"}')],
    ['id 0', b64('{"i":"0"}')],
    ['a negative id', b64('{"i":"-3"}')],
    ['a cursor longer than 200 characters', 'a'.repeat(201)],
  ])('answers 400 with fields.cursor for %s', async (_name, cursor) => {
    const res = await as(A).get(`/invoices?cursor=${encodeURIComponent(cursor)}`);
    expectStatus(res, 400);
    expect(res.body.error.code).toBe('invalid');
    expect(res.body.error.fields).toHaveProperty('cursor');
  });

  it.each<[string, string, string]>([
    ['an unknown status', 'status=bogus', 'status'],
    ['an upper-case status', 'status=PAID', 'status'],
    ['a from date in the wrong format', 'from=15-01-2026', 'from'],
    ['a from date that does not exist', 'from=2026-02-30', 'from'],
    ['a to date with month 13', 'to=2026-13-01', 'to'],
    ['a to date that is not a date', 'to=yesterday', 'to'],
    ['limit=0', 'limit=0', 'limit'],
    ['limit=51', 'limit=51', 'limit'],
    ['limit=-1', 'limit=-1', 'limit'],
    ['limit=2.5', 'limit=2.5', 'limit'],
    ['limit=abc', 'limit=abc', 'limit'],
  ])('answers 400 for %s', async (_name, query, field) => {
    const res = await as(A).get(`/invoices?${query}`);
    expectStatus(res, 400);
    expect(res.body.error.code).toBe('invalid');
    expect(res.body.error.fields).toHaveProperty([field]);
  });
});

// =============================================================================================
describe('roles and tenancy', () => {
  type Route = [name: string, verb: Verb, url: string, body?: object];
  /** All six routes; `d` is a draft with one line (issue / items would succeed), `p` an issued invoice (pay would succeed). */
  const routes = (d: string, p: string): Route[] => [
    ['list', 'get', '/invoices'],
    ['detail', 'get', `/invoices/${d}`],
    ['add item', 'post', `/invoices/${d}/items`, ITEM],
    ['issue', 'post', `/invoices/${d}/issue`],
    ['pay', 'post', `/invoices/${p}/payments`, { amount: '10.00', method: 'cash' }],
    ['pdf', 'get', `/invoices/${p}/pdf`],
  ];
  const pair = async (o: Session, patient: Patient) => ({
    d: await invoiceWith(o, patient, [['Consultation', '1', '100.00']]),
    p: await invoiceWith(o, patient, [['Consultation', '1', '100.00']], 'issued'),
  });

  it('a doctor login gets 403 forbidden on every billing route and nothing changes', async () => {
    const { d, p } = await pair(A, patA);
    const before = [await snap(A, d), await snap(A, p)];
    for (const [name, verb, url, body] of routes(d, p)) {
      const res = await call(docA.session, verb, url, body);
      expect(res.status, name).toBe(403);
      expect(res.body.error.code, name).toBe('forbidden');
    }
    expect([await snap(A, d), await snap(A, p)]).toEqual(before);
  });

  it('a patient login gets 403 forbidden on every billing route and nothing changes', async () => {
    const { d, p } = await pair(A, patA);
    const before = [await snap(A, d), await snap(A, p)];
    for (const [name, verb, url, body] of routes(d, p)) {
      const res = await call(patientLoginA, verb, url, body);
      expect(res.status, name).toBe(403);
      expect(res.body.error.code, name).toBe('forbidden');
    }
    expect([await snap(A, d), await snap(A, p)]).toEqual(before);
  });

  it.each<[string, () => Session]>([
    ['owner', () => A],
    ['admin', () => adminA],
    ['receptionist', () => deskA],
  ])('%s may use every billing route', async (_role, who) => {
    const s = who();
    const { d, p } = await pair(A, patA);
    const out: Record<string, number> = {};
    for (const [name, verb, url, body] of routes(d, p)) out[name] = (await call(s, verb, url, body)).status;
    expect(out).toEqual({ list: 200, detail: 200, 'add item': 201, issue: 200, pay: 201, pdf: 200 });
    expect(await snap(A, d)).toMatchObject({ status: 'issued', items: 2 });
    expect(await snap(A, p)).toMatchObject({ status: 'partially_paid', payments: 1, paid: '10.00' });
  });

  it('answers 401 unauthenticated without a session cookie on every route and changes nothing', async () => {
    const { d, p } = await pair(A, patA);
    const before = [await snap(A, d), await snap(A, p)];
    for (const [name, verb, url, body] of routes(d, p)) {
      const res = await call(undefined, verb, url, body);
      expect(res.status, name).toBe(401);
      expect(res.body.error.code, name).toBe('unauthenticated');
    }
    expect([await snap(A, d), await snap(A, p)]).toEqual(before);
  });

  it("clinic B gets 404 not_found on clinic A's invoice ids for detail, items, issue, payments and pdf, with nothing changed", async () => {
    const { d, p } = await pair(A, patA);
    const before = [await snap(A, d), await snap(A, p)];
    for (const [name, verb, url, body] of routes(d, p).slice(1)) {
      const res = await call(B, verb, url, body);
      expect(res.status, name).toBe(404);
      expect(res.body.error.code, name).toBe('not_found');
    }
    expect([await snap(A, d), await snap(A, p)]).toEqual(before);
    expect(before[0]).toMatchObject({ status: 'draft', items: 1 });
    expect(before[1]).toMatchObject({ status: 'issued', payments: 0 });

    // and the other way round: A's owner on a clinic B invoice
    const bInv = await invoiceWith(B, patB, [['Consultation', '1', '100.00']], 'issued');
    const bBefore = await snap(B, bInv);
    expect((await as(A).get(`/invoices/${bInv}`)).status).toBe(404);
    expect((await pay(A, bInv, '10.00')).status).toBe(404);
    expect((await as(A).post(`/invoices/${bInv}/items`, ITEM)).status).toBe(404);
    expect((await getPdf(A, bInv)).status).toBe(404);
    expect(await snap(B, bInv)).toEqual(bBefore);
  });

  it("B's list never contains A's invoices (and the reverse)", async () => {
    const { d, p } = await pair(A, patA);
    const bInv = await invoiceWith(B, patB, [['Consultation', '1', '100.00']], 'issued');
    const listB = await as(B).get('/invoices?limit=50');
    expectStatus(listB, 200);
    expect(ids(listB.body)).toContain(bInv);
    expect(ids(listB.body)).not.toContain(d);
    expect(ids(listB.body)).not.toContain(p);
    for (const item of listB.body.items) expect(item.patient.id).not.toBe(patA.id);
    const listA = await as(A).get('/invoices?limit=50');
    expect(ids(listA.body)).toContain(d);
    expect(ids(listA.body)).not.toContain(bInv);
    // A's own invoices are never in B's filtered lists either
    expect(ids((await as(B).get('/invoices?status=issued&limit=50')).body)).not.toContain(p);
  });
});

// =============================================================================================
describe('GET /invoices/:id/pdf', () => {
  it('answers 200 application/pdf, inline with the invoice number in the filename, starting %PDF- and ending %%EOF, on exactly one page', async () => {
    const id = await invoiceWith(A, patA, [['OPD consultation', '1', '500.00'], ['Complete blood count (CBC)', '1', '300.00']], 'issued');
    expectStatus(await pay(A, id, '300.50', 'upi', 'UPI-PDF-1'), 201);
    const invoiceNo = (await as(A).get(`/invoices/${id}`)).body.invoiceNo as string;

    const res = await getPdf(deskA, id);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/^application\/pdf/);
    expect(res.headers['content-disposition']).toBe(`inline; filename="${invoiceNo}.pdf"`);
    expect(res.headers['cache-control']).toBe('private, no-store');
    const pdf = res.body as Buffer;
    expect(Buffer.isBuffer(pdf)).toBe(true);
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(pdf.subarray(-16).toString('latin1')).toContain('%%EOF');
    expect(pdf.length).toBeGreaterThan(2_000);
    expect(pageCount(pdf)).toBe(1);
    // the file is this invoice's: its Info Title is the plain literal "(Invoice INV-...)"
    expect(pdf.toString('latin1')).toContain(`(Invoice ${invoiceNo})`);
  });

  it('renders a draft and a fully paid invoice too, one page each', async () => {
    const draft = await invoiceWith(A, patA, [['Dressing', '1', '0.10'], ['Injection', '1', '0.20']]);
    const paid = await invoiceWith(A, patA, [['Procedure', '3', '1234.56']], 'paid');
    for (const id of [draft, paid]) {
      const res = await getPdf(A, id);
      expect(res.status).toBe(200);
      expect((res.body as Buffer).subarray(0, 5).toString('latin1')).toBe('%PDF-');
      expect(pageCount(res.body as Buffer)).toBe(1);
    }
  });

  it('spreads a 45-line invoice over several pages without an error', async () => {
    const id = await makeDraft(A, patA.id);
    await inClinic(db, A.clinicId, () => db.query(
      `insert into invoice_items (invoice_id, line_no, clinic_id, item_type, description, quantity, unit_price)
       select $1, n, $2, 'other', 'Service line number ' || n, 1, 10 + n from generate_series(1, 45) as n`, [id, A.clinicId]));
    expectStatus(await issue(A, id), 200);
    const res = await getPdf(A, id);
    expect(res.status).toBe(200);
    const pdf = res.body as Buffer;
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(pdf.subarray(-16).toString('latin1')).toContain('%%EOF');
    const pages = pageCount(pdf);
    expect(pages).toBeGreaterThan(1);
    expect(pages).toBeLessThanOrEqual(4); // 45 rows need 3 pages; more would mean stray blank pages
  }, SLOW);

  it('answers 404 for an unknown id and for another clinic\'s invoice, 400 for a malformed id, 403 for a doctor', async () => {
    const mine = await invoiceWith(A, patA, [['Consultation', '1', '100.00']], 'issued');
    const unknown = await as(A).get('/invoices/999999999/pdf');
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.code).toBe('not_found');
    const other = await as(B).get(`/invoices/${mine}/pdf`);
    expect(other.status).toBe(404);
    expect(other.body.error.code).toBe('not_found');
    expect(other.headers['content-type']).toMatch(/json/);
    const malformed = await as(A).get('/invoices/abc/pdf');
    expect(malformed.status).toBe(400);
    const doctor = await as(docA.session).get(`/invoices/${mine}/pdf`);
    expect(doctor.status).toBe(403);
    expect(doctor.body.error.code).toBe('forbidden');
    expect(doctor.headers['content-type']).toMatch(/json/);
  });
});

// =============================================================================================
describe('end to end: the OPD invoice from a completed consultation', () => {
  const LAB_CODE = `BILL-${run.toUpperCase()}`; // lab_tests_code_chk: 2-20 characters of A-Z 0-9 -
  const slot = (day: string, hh: number, mm: number) => {
    const s = new Date(`${day}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+05:30`);
    return { start: s.toISOString(), end: new Date(s.getTime() + 15 * 60_000).toISOString() };
  };

  it('is payable in two steps, shows the consultation fee and the lab line, locks its lines, and has a PDF', async () => {
    // a lab test of this clinic at an awkward price
    const labId = await inClinic(db, A.clinicId, async () =>
      (await db.query<{ id: string }>(
        `insert into lab_tests (clinic_id, code, name, price, is_active) values ($1, $2, 'Lipid profile', 250.50, true) returning id::text`,
        [A.clinicId, LAB_CODE])).rows[0]!.id);
    const patient = await makePatient(A);
    // an in-consultation visit for today, inserted directly (booking refuses past slots)
    const { start, end } = slot(todayA, 9, 0);
    const appt = await inClinic(db, A.clinicId, async () => {
      const aid = await insertAppointment(db, A.clinicId, { patientId: patient.id, doctorId: docA.id, start, end, visitDate: todayA, tokenNo: 1, status: 'in_consultation' });
      await db.query('update appointments set checked_in_at = now() where id = $1', [aid]);
      return aid;
    });

    const put = await as(docA.session).put(`/consultations/by-appointment/${appt}`, {
      chiefComplaint: 'Fever for 3 days', diagnoses: [{ icdCode: 'R50.9', isPrimary: true }],
    });
    expectStatus(put, 200);
    expectStatus(await as(docA.session).post(`/consultations/${put.body.id}/lab-orders`, { labTestIds: [labId] }), 201);
    const done = await as(docA.session).post(`/consultations/${put.body.id}/complete`);
    expectStatus(done, 200);
    expect(done.body.total).toBe('750.50');
    const id = done.body.invoiceId as string;

    // detail: issued, the fee and the lab line, nothing paid
    const detail = await as(deskA).get(`/invoices/${id}`);
    expectStatus(detail, 200);
    expect(detail.body).toMatchObject({
      id, invoiceNo: done.body.invoiceNo, status: 'issued', appointmentId: appt, admissionId: null,
      patient: { id: patient.id, fullName: patient.fullName, mrn: patient.mrn },
      subtotal: '750.50', total: '750.50', amountPaid: '0.00', amountDue: '750.50', payments: [],
      issuedAt: expect.stringMatching(ISO),
    });
    expect(detail.body.items).toEqual([
      { lineNo: 1, itemType: 'consultation', description: 'OPD consultation', quantity: '1.00', unitPrice: '500.00', amount: '500.00' },
      { lineNo: 2, itemType: 'lab', description: `Lipid profile (${LAB_CODE})`, quantity: '1.00', unitPrice: '250.50', amount: '250.50' },
    ]);

    // its lines are locked
    const late = await as(deskA).post(`/invoices/${id}/items`, ITEM);
    expect(late.status).toBe(409);
    expect(late.body.error.code).toBe('invoice_locked');

    // pay in two steps; an overpayment is refused
    const p1 = await pay(deskA, id, '300.25', 'cash');
    expectStatus(p1, 201);
    expect(p1.body).toMatchObject({ status: 'partially_paid', amountPaid: '300.25', amountDue: '450.25' });
    const over = await pay(deskA, id, '450.26', 'upi');
    expect(over.status).toBe(409);
    expect(over.body.error.code).toBe('overpayment');
    const p2 = await pay(adminA, id, '450.25', 'upi', 'UPI-E2E');
    expectStatus(p2, 201);
    expect(p2.body).toMatchObject({ status: 'paid', amountPaid: '750.50', amountDue: '0.00' });
    expect(p2.body.payments.map((p: { amount: string; receivedBy: string }) => [p.amount, p.receivedBy])).toEqual([['300.25', 'Test User'], ['450.25', 'Test User']]);
    expect(await snap(A, id)).toMatchObject({ status: 'paid', payments: 2, paid: '750.50', total: '750.50' });
    const none = await pay(deskA, id, '0.01');
    expect(none.status).toBe(409);
    expect(none.body.error.code).toBe('invoice_not_payable');

    // the list row and the PDF
    const list = await as(deskA).get('/invoices?status=paid&limit=50');
    const row = list.body.items.find((i: { id: string }) => i.id === id);
    expect(row).toMatchObject({ status: 'paid', total: '750.50', amountPaid: '750.50', amountDue: '0.00', patient: { id: patient.id } });
    const pdf = await getPdf(deskA, id);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-disposition']).toBe(`inline; filename="${done.body.invoiceNo}.pdf"`);
    expect((pdf.body as Buffer).subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(pageCount(pdf.body as Buffer)).toBe(1);
  }, SLOW);
});
