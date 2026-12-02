// Migration 005: book_appointment, set_appointment_status, generate_opd_invoice, discharge_patient,
// signup_clinic and auth_find_user, plus a 10-way booking race. All calls run as opdesk_app.
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appClient, inClinic, pgError } from '../helpers/db.js';
import { createDoctor, createPatient } from '../helpers/fixtures.js';

let app: pg.Client;
let clinic: string;
let owner: string; // the clinic owner's user id
let doctor: string;
let patient: string;
let patient2: string;

// 4 Jan 2027 is a Monday (weekday 1). Times are IST, the clinic's default timezone.
const MON = '2027-01-04';
const ist = (date: string, hhmm: string) => `${date}T${hhmm}:00+05:30`;

const q = <T extends pg.QueryResultRow = Record<string, string>>(sql: string, params: unknown[] = []) =>
  inClinic(app, clinic, async () => (await app.query<T>(sql, params)).rows, owner);

const book = (start: string, patientId = patient) =>
  q<{ id: string; token_no: number; visit_date: string; slot_end: Date; status: string }>(
    `select id::text, token_no, to_char(visit_date, 'YYYY-MM-DD') as visit_date, slot_end, status::text
       from book_appointment($1, $2, $3, 'walk_in')`,
    [patientId, doctor, start],
  ).then((r) => r[0]!);

const setStatus = (id: string, status: string) =>
  q<{ status: string; checked_in_at: Date | null; called_at: Date | null; completed_at: Date | null }>(
    'select status::text, checked_in_at, called_at, completed_at from set_appointment_status($1, $2)', [id, status],
  ).then((r) => r[0]!);

beforeAll(async () => {
  app = await appClient();
  const slug = `fn-${Date.now()}`;
  const signup = await app.query<{ clinic_id: string; user_id: string }>(
    `select clinic_id::text, user_id::text from signup_clinic('Sunrise Clinic', $1, 'Pune', 'Maharashtra', '9822000000',
       'Dr. Owner', 'Owner@Sunrise.in', '$2a$10$fakehashfakehashfakehashfakehashfakehashfakehashfake')`,
    [slug],
  );
  clinic = signup.rows[0]!.clinic_id;
  owner = signup.rows[0]!.user_id;
  doctor = await createDoctor(app, clinic, { slotMinutes: 15, fee: '500.00' });
  patient = await createPatient(app, clinic, 'Asha Kulkarni');
  patient2 = await createPatient(app, clinic, 'Rohan Deshpande');
  // Monday 10:00–13:00 and 17:00–19:00; on leave Tuesday 5 Jan.
  await q(`insert into doctor_schedules (clinic_id, doctor_id, weekday, start_time, end_time) values
           ($1, $2, 1, '10:00', '13:00'), ($1, $2, 1, '17:00', '19:00')`, [clinic, doctor]);
  await q(`insert into doctor_leaves (clinic_id, doctor_id, leave_date) values ($1, $2, '2027-01-05')`, [clinic, doctor]);
});

afterAll(async () => {
  await app.end();
});

describe('signup_clinic and auth_find_user (security definer)', () => {
  it('creates the clinic, its counters and the owner; login lookup finds the owner by slug + email', async () => {
    const slug = (await q<{ slug: string }>('select slug from clinics'))[0]!.slug;
    const found = await app.query('select user_id::text, clinic_id::text, role::text, is_active from auth_find_user($1, $2)',
      [slug, 'OWNER@sunrise.in']);
    expect(found.rows).toEqual([{ user_id: owner, clinic_id: clinic, role: 'owner', is_active: true }]);
    expect((await app.query('select * from auth_find_user($1, $2)', ['no-such-clinic', 'owner@sunrise.in'])).rows).toEqual([]);
  });

  it('does not leave a tenant context behind and rejects a taken slug', async () => {
    const slug = (await q<{ slug: string }>('select slug from clinics'))[0]!.slug;
    const err = await pgError(app.query(
      `select * from signup_clinic('Copy', $1, 'Pune', 'MH', null, 'X Y', 'x@y.in', 'h')`, [slug]));
    expect(err.message).toMatch(/^slug_taken:/);
    // Outside a transaction the app still sees no clinic rows at all.
    expect((await app.query('select count(*)::int as n from clinics')).rows[0].n).toBe(0);
  });
});

describe('book_appointment', () => {
  it('books aligned slots inside the schedule and numbers tokens 1, 2, … per doctor per day', async () => {
    const a = await book(ist(MON, '10:00'));
    const b = await book(ist(MON, '10:30'), patient2);
    expect([a.token_no, b.token_no]).toEqual([1, 2]);
    expect(a.visit_date).toBe(MON);
    expect(a.status).toBe('booked');
    expect(new Date(a.slot_end).toISOString()).toBe(new Date(ist(MON, '10:15')).toISOString());
  });

  it('rejects a taken slot with 23P01 (exclusion constraint)', async () => {
    const err = await pgError(book(ist(MON, '10:00'), patient2));
    expect(err.code).toBe('23P01');
  });

  it('rejects a slot outside the schedule, a misaligned slot, a leave day and a past slot', async () => {
    expect((await pgError(book(ist(MON, '14:00')))).message).toMatch(/^outside_schedule:/);
    expect((await pgError(book(ist(MON, '12:50')))).message).toMatch(/^outside_schedule:/); // would end 13:05
    expect((await pgError(book(ist(MON, '10:05')))).message).toMatch(/^slot_misaligned:/);
    expect((await pgError(book(ist('2027-01-05', '10:00')))).message).toMatch(/^doctor_on_leave:/);
    expect((await pgError(book(ist('2020-01-06', '10:00')))).message).toMatch(/^slot_in_past:/);
  });

  it('cannot book another clinic’s doctor (not visible under RLS)', async () => {
    const other = await app.query<{ clinic_id: string }>(
      `select clinic_id::text from signup_clinic('Other', $1, 'Indore', 'MP', null, 'O W', 'o@w.in', 'h')`, [`fn-o-${Date.now()}`]);
    const err = await pgError(inClinic(app, other.rows[0]!.clinic_id, () =>
      app.query(`select * from book_appointment($1, $2, $3, 'walk_in')`, [patient, doctor, ist(MON, '11:00')])));
    expect(err.message).toMatch(/^not_found: doctor/);
  });

  it('lets exactly 1 of 10 parallel bookings for the same slot succeed', async () => {
    const clients = await Promise.all(Array.from({ length: 10 }, () => appClient()));
    try {
      const results = await Promise.allSettled(
        clients.map((c, i) =>
          inClinic(c, clinic, () =>
            c.query(`select * from book_appointment($1, $2, $3, 'phone')`, [i % 2 ? patient : patient2, doctor, ist(MON, '17:00')]),
          ),
        ),
      );
      const ok = results.filter((r) => r.status === 'fulfilled');
      const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
      expect(ok).toHaveLength(1);
      expect(failed).toHaveLength(9);
      expect(new Set(failed.map((f) => (f.reason as { code?: string }).code))).toEqual(new Set(['23P01']));
      const rows = await q('select count(*)::int as n from appointments where slot_start = $1', [ist(MON, '17:00')]);
      expect(rows[0]!.n).toBe(1);
    } finally {
      await Promise.all(clients.map((c) => c.end()));
    }
  });
});

describe('set_appointment_status', () => {
  it('follows booked → checked_in → in_consultation → completed and stamps each time', async () => {
    const a = await book(ist(MON, '11:30'));
    expect((await setStatus(a.id, 'checked_in')).checked_in_at).not.toBeNull();
    expect((await setStatus(a.id, 'in_consultation')).called_at).not.toBeNull();
    const done = await setStatus(a.id, 'completed');
    expect(done.status).toBe('completed');
    expect(done.completed_at).not.toBeNull();
  });

  it('rejects illegal transitions', async () => {
    const a = await book(ist(MON, '11:45'));
    expect((await pgError(setStatus(a.id, 'completed'))).message).toBe('invalid_transition: booked -> completed is not allowed');
    await setStatus(a.id, 'cancelled');
    expect((await pgError(setStatus(a.id, 'checked_in'))).message).toMatch(/^invalid_transition: cancelled -> checked_in/);
  });

  it('frees a cancelled slot for a new booking', async () => {
    const again = await book(ist(MON, '11:45'), patient2);
    expect(again.status).toBe('booked');
  });
});

describe('generate_opd_invoice', () => {
  it('bills the consultation fee plus the lab tests at their order-day price, and issues the invoice', async () => {
    const a = await book(ist(MON, '12:00'));
    await setStatus(a.id, 'checked_in');
    await setStatus(a.id, 'in_consultation');
    await q(`insert into lab_tests (clinic_id, code, name, price) values ($1, 'TSH', 'Thyroid stimulating hormone', 450)`, [clinic]);
    await inClinic(app, clinic, async () => {
      const c = await app.query<{ id: string }>(
        `insert into consultations (clinic_id, appointment_id, chief_complaint) values ($1, $2, 'Tiredness') returning id`, [clinic, a.id]);
      const o = await app.query<{ id: string }>(`insert into lab_orders (clinic_id, consultation_id) values ($1, $2) returning id`, [clinic, c.rows[0]!.id]);
      await app.query(`insert into lab_order_items (lab_order_id, lab_test_id, clinic_id, price_at_order)
                       select $1, id, clinic_id, price from lab_tests where code = 'TSH'`, [o.rows[0]!.id]);
    });
    const inv = (await q<{ id: string; invoice_no: string; status: string; total: string }>(
      'select id::text, invoice_no, status::text, total from generate_opd_invoice($1)', [a.id]))[0]!;
    expect(inv.status).toBe('issued');
    expect(inv.total).toBe('950.00');
    expect(inv.invoice_no).toMatch(/^INV-\d{4}-000001$/);
    const lines = await q<{ line_no: number; item_type: string; amount: string }>(
      'select line_no, item_type::text, amount from invoice_items where invoice_id = $1 order by line_no', [inv.id]);
    expect(lines).toEqual([
      { line_no: 1, item_type: 'consultation', amount: '500.00' },
      { line_no: 2, item_type: 'lab', amount: '450.00' },
    ]);
    expect((await pgError(q('select * from generate_opd_invoice($1)', [a.id]))).message).toMatch(/^invoice_exists:/);
  });

  it('refuses to bill a visit that has not started', async () => {
    const a = await book(ist(MON, '12:15'));
    expect((await pgError(q('select * from generate_opd_invoice($1)', [a.id]))).message).toMatch(/^invalid_transition:/);
  });
});

describe('discharge_patient', () => {
  let admissionId: string;
  let bedId: string;

  beforeAll(async () => {
    const ward = await q<{ id: string }>(
      `insert into wards (clinic_id, name, ward_type, daily_rate) values ($1, 'General Ward', 'general', 1500) returning id`, [clinic]);
    bedId = (await q<{ id: string }>(`insert into beds (clinic_id, ward_id, bed_code) values ($1, $2, 'G-02') returning id`,
      [clinic, ward[0]!.id]))[0]!.id;
    admissionId = (await q<{ id: string }>(
      `insert into admissions (clinic_id, patient_id, bed_id, admitting_doctor_id, admitted_at)
       values ($1, $2, $3, $4, now() - interval '2 days 3 hours') returning id`,
      [clinic, patient, bedId, doctor]))[0]!.id;
  });

  it('rolls back completely when a step fails (discharge before admission): the patient stays admitted', async () => {
    const err = await pgError(q(`select * from discharge_patient($1, now() - interval '10 days')`, [admissionId]));
    expect(err.code).toBe('23514');
    const rows = await q<{ discharged_at: Date | null }>('select discharged_at from admissions where id = $1', [admissionId]);
    expect(rows[0]!.discharged_at).toBeNull();
    const invoices = await q<{ n: number }>('select count(*)::int as n from invoices where admission_id = $1', [admissionId]);
    expect(invoices[0]!.n).toBe(0);
  });

  it('discharges, bills 3 bed-days (2 days 3 hours rounds up) and frees the bed', async () => {
    const inv = (await q<{ id: string; status: string; total: string }>(
      'select id::text, status::text, total from discharge_patient($1)', [admissionId]))[0]!;
    expect(inv).toMatchObject({ status: 'issued', total: '4500.00' });
    const line = await q<{ quantity: string; description: string }>('select quantity, description from invoice_items where invoice_id = $1', [inv.id]);
    expect(line[0]).toEqual({ quantity: '3.00', description: 'General Ward bed G-02, 3 days' });
    // The bed is free again: a new admission is accepted.
    await q('insert into admissions (clinic_id, patient_id, bed_id, admitting_doctor_id) values ($1, $2, $3, $4)',
      [clinic, patient2, bedId, doctor]);
    expect((await pgError(q('select * from discharge_patient($1)', [admissionId]))).message).toMatch(/^already_discharged:/);
  });
});
