// Migration 006: every v_* view against a small fixture with hand-computed answers, the materialized view
// through its clinic-filtered wrapper, and the opdesk_ai role's access (ai_* views yes, base tables no).
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { aiClient, appClient, createClinic, inClinic, ownerClient, pgError } from '../helpers/db.js';
import { createDoctor, createPatient } from '../helpers/fixtures.js';

let owner: pg.Client;
let app: pg.Client;
let clinic: string;
let otherClinic: string;
let doctor: string;
let asha: string;
let imran: string;
let staff: string;

const q = <T extends pg.QueryResultRow = Record<string, unknown>>(sql: string, params: unknown[] = [], clinicId = clinic) =>
  inClinic(app, clinicId, async () => (await app.query<T>(sql, params)).rows);

/** Inserts a past appointment directly (book_appointment refuses past slots) with the given outcome. */
async function visit(patientId: string, day: string, hhmm: string, token: number, status: 'completed' | 'no_show' | 'cancelled') {
  const start = `${day}T${hhmm}:00+05:30`;
  const rows = await q<{ id: string }>(
    `insert into appointments (clinic_id, patient_id, doctor_id, slot_start, slot_end, visit_date, token_no, source, status,
                               checked_in_at, called_at, completed_at)
     values ($1, $2, $3, $4::timestamptz, $4::timestamptz + interval '15 min', $5, $6, 'walk_in', $7::appointment_status,
             case when $7::text = 'completed' then $4::timestamptz end,
             case when $7::text = 'completed' then $4::timestamptz + interval '10 min' end,
             case when $7::text = 'completed' then $4::timestamptz + interval '22 min' end)
     returning id`,
    [clinic, patientId, doctor, start, day, token, status]);
  return rows[0]!.id;
}

beforeAll(async () => {
  owner = await ownerClient();
  app = await appClient();
  clinic = await createClinic(owner, `views-${Date.now()}`);
  otherClinic = await createClinic(owner, `views-o-${Date.now()}`);
  doctor = await createDoctor(app, clinic, { fee: '500.00' });
  asha = await createPatient(app, clinic, 'Asha Kulkarni');
  imran = await createPatient(app, clinic, 'Imran Shaikh');
  staff = (await q<{ id: string }>(
    `insert into users (clinic_id, email, password_hash, full_name, role) values ($1, $2, 'x', 'Desk', 'receptionist') returning id`,
    [clinic, `desk-v-${Date.now()}@example.in`]))[0]!.id;
  // The other clinic has data too, which must never show up in this clinic's views.
  const otherDoctor = await createDoctor(app, otherClinic);
  const otherPatient = await createPatient(app, otherClinic, 'Other Patient');
  await q(`insert into appointments (clinic_id, patient_id, doctor_id, slot_start, slot_end, visit_date, token_no, source, status)
           values ($1, $2, $3, '2026-11-02T10:00:00+05:30', '2026-11-02T10:15:00+05:30', '2026-11-02', 1, 'walk_in', 'no_show')`,
    [otherClinic, otherPatient, otherDoctor], otherClinic);

  await owner.query(`insert into icd_codes (code, title, chapter) values
    ('J06.9', 'Acute upper respiratory infection, unspecified', 'Respiratory'),
    ('E11.9', 'Type 2 diabetes mellitus without complications', 'Endocrine') on conflict do nothing`);

  // Monday 2 Nov 2026, 10:00 hour: 3 completed + 1 no-show (25 % no-show); one cancelled at 11:00.
  const v1 = await visit(asha, '2026-11-02', '10:00', 1, 'completed');
  const v2 = await visit(imran, '2026-11-02', '10:15', 2, 'completed');
  await visit(asha, '2026-11-02', '10:30', 3, 'no_show');
  const v4 = await visit(imran, '2026-11-02', '10:45', 4, 'completed');
  await visit(asha, '2026-11-02', '11:00', 5, 'cancelled');

  // Diagnoses: J06.9 ×2, E11.9 ×1 in November.
  for (const [apptId, code] of [[v1, 'J06.9'], [v2, 'E11.9'], [v4, 'J06.9']] as const) {
    await inClinic(app, clinic, async () => {
      const c = await app.query<{ id: string }>(
        `insert into consultations (clinic_id, appointment_id, chief_complaint) values ($1, $2, 'complaint') returning id`, [clinic, apptId]);
      await app.query(`insert into consultation_diagnoses (clinic_id, consultation_id, icd_code, is_primary) values ($1, $2, $3, true)`,
        [clinic, c.rows[0]!.id, code]);
    });
  }

  // Invoices issued 2 Nov: Asha 500 (paid in two parts, 200 on 2 Nov + 300 on 3 Nov), Imran 500 + 500 (100 paid).
  const issue = async (patientId: string, apptId: string, amount: string) => {
    const inv = (await q<{ id: string }>('insert into invoices (clinic_id, patient_id, appointment_id) values ($1, $2, $3) returning id',
      [clinic, patientId, apptId]))[0]!.id;
    await q(`insert into invoice_items (invoice_id, line_no, clinic_id, item_type, description, unit_price) values ($1, 1, $2, 'consultation', 'OPD', $3)`,
      [inv, clinic, amount]);
    await q(`update invoices set status = 'issued', issued_at = '2026-11-02T13:00:00+05:30' where id = $1`, [inv]);
    return inv;
  };
  const invAsha = await issue(asha, v1, '500');
  const invImran1 = await issue(imran, v2, '500');
  await issue(imran, v4, '500');
  const pay = (inv: string, amount: string, at: string) =>
    q(`insert into payments (clinic_id, invoice_id, amount, method, received_by, paid_at) values ($1, $2, $3, 'upi', $4, $5)`,
      [clinic, inv, amount, staff, at]);
  await pay(invAsha, '200', '2026-11-02T13:05:00+05:30');
  await pay(invAsha, '300', '2026-11-03T09:00:00+05:30');
  await pay(invImran1, '100', '2026-11-02T13:10:00+05:30');

  // Beds: ward with 3 beds, 1 occupied now, 1 discharged earlier.
  const ward = (await q<{ id: string }>(`insert into wards (clinic_id, name, ward_type, daily_rate) values ($1, 'General', 'general', 1000) returning id`, [clinic]))[0]!.id;
  const beds: string[] = [];
  for (const code of ['G-1', 'G-2', 'G-3']) {
    beds.push((await q<{ id: string }>(`insert into beds (clinic_id, ward_id, bed_code) values ($1, $2, $3) returning id`, [clinic, ward, code]))[0]!.id);
  }
  await q(`insert into admissions (clinic_id, patient_id, bed_id, admitting_doctor_id, admitted_at, discharged_at)
           values ($1, $2, $3, $4, '2026-10-01T10:00:00+05:30', '2026-10-03T10:00:00+05:30')`, [clinic, asha, beds[0], doctor]);
  await q(`insert into admissions (clinic_id, patient_id, bed_id, admitting_doctor_id) values ($1, $2, $3, $4)`, [clinic, imran, beds[1], doctor]);
});

afterAll(async () => {
  await app.end();
  await owner.end();
});

describe('dashboard views (hand-computed fixture)', () => {
  it('v_doctor_load counts booked / completed / no-shows / cancelled and average consult minutes', async () => {
    const rows = await q('select booked, completed, no_shows, cancelled, avg_consult_minutes::text, avg_wait_minutes::text from v_doctor_load where visit_date = $1', ['2026-11-02']);
    expect(rows).toEqual([{ booked: '4', completed: '3', no_shows: '1', cancelled: '1', avg_consult_minutes: '12.0', avg_wait_minutes: '10.0' }]);
  });

  it('v_no_show_by_slot: Monday 10:00 = 1 of 4 visits missed (25 %), and only this clinic', async () => {
    const rows = await q('select iso_weekday, hour, visits, no_shows, no_show_pct::text from v_no_show_by_slot');
    expect(rows).toEqual([{ iso_weekday: 1, hour: 10, visits: '4', no_shows: '1', no_show_pct: '25.0' }]);
  });

  it('v_daily_revenue: invoiced and collected per day, with no double counting of multi-payment invoices', async () => {
    const rows = await q('select day::text, invoices, invoiced::text, payments, collected::text, outstanding::text from v_daily_revenue order by day');
    expect(rows).toEqual([
      { day: '2026-11-02', invoices: '3', invoiced: '1500.00', payments: '2', collected: '300.00', outstanding: '900.00' },
      { day: '2026-11-03', invoices: '0', invoiced: '0.00', payments: '1', collected: '300.00', outstanding: '0.00' },
    ]);
  });

  it('v_outstanding_invoices lists the two unpaid invoices with their due amounts', async () => {
    const rows = await q<{ patient_name: string; due: string }>('select patient_name, due::text from v_outstanding_invoices order by due');
    expect(rows).toEqual([{ patient_name: 'Imran Shaikh', due: '400.00' }, { patient_name: 'Imran Shaikh', due: '500.00' }]);
  });

  it('v_top_diagnoses ranks J06.9 first in November 2026', async () => {
    const rows = await q('select icd_code, cases, rank_in_month from v_top_diagnoses where month = $1 order by rank_in_month', ['2026-11-01']);
    expect(rows).toEqual([{ icd_code: 'J06.9', cases: '2', rank_in_month: '1' }, { icd_code: 'E11.9', cases: '1', rank_in_month: '2' }]);
  });

  it('v_bed_occupancy: 3 beds, 1 occupied', async () => {
    const rows = await q('select ward, beds, occupied, free, occupancy_pct::text from v_bed_occupancy');
    expect(rows).toEqual([{ ward: 'General', beds: '3', occupied: '1', free: '2', occupancy_pct: '33.3' }]);
  });

  it('v_patient_visit_summary: visits, billed and outstanding per patient', async () => {
    const rows = await q('select full_name, visits, lifetime_billed::text, outstanding::text from v_patient_visit_summary order by full_name');
    expect(rows).toEqual([
      { full_name: 'Asha Kulkarni', visits: '1', lifetime_billed: '500.00', outstanding: '0.00' },
      { full_name: 'Imran Shaikh', visits: '2', lifetime_billed: '1000.00', outstanding: '900.00' },
    ]);
  });
});

describe('materialized view', () => {
  it('refreshes through refresh_monthly_stats() and shows only the caller’s clinic through the wrapper', async () => {
    await app.query('select refresh_monthly_stats()');
    const mine = await q('select month::text, appointments, completed, no_shows, invoiced::text, collected::text from v_monthly_clinic_stats order by month');
    expect(mine).toContainEqual({ month: '2026-11-01', appointments: '4', completed: '3', no_shows: '1', invoiced: '1500.00', collected: '600.00' });
    const others = await q<{ clinic_id: string }>('select distinct clinic_id::text from v_monthly_clinic_stats');
    expect(others.map((r) => r.clinic_id)).toEqual([clinic]);
  });

  it('refuses direct reads of the raw materialized view by the app', async () => {
    const err = await pgError(q('select * from mv_monthly_clinic_stats'));
    expect(err.code).toBe('42501');
  });
});

describe('opdesk_ai role', () => {
  it('can read ai_appointments for its clinic but gets permission denied on patients', async () => {
    const ai = await aiClient();
    try {
      const rows = await inClinic(ai, clinic, async () =>
        (await ai.query<{ status: string; n: string }>('select status, count(*)::text as n from ai_appointments group by status order by status')).rows);
      expect(rows).toEqual([
        { status: 'cancelled', n: '1' },
        { status: 'completed', n: '3' },
        { status: 'no_show', n: '1' },
      ]);
      const err = await pgError(inClinic(ai, clinic, () => ai.query('select * from patients')));
      expect(err.code).toBe('42501');
      expect(err.message).toBe('permission denied for table patients');
      // Without a clinic context the ai views are empty, not "all clinics".
      expect((await ai.query('select count(*)::int as n from ai_appointments')).rows[0].n).toBe(0);
      // And the ai_patients view carries no name, phone or address columns.
      const cols = (await ai.query(`select column_name from information_schema.columns where table_name = 'ai_patients' order by ordinal_position`)).rows.map((r) => r.column_name);
      expect(cols).toEqual(['patient_id', 'gender', 'age_years', 'blood_group', 'registered_on']);
    } finally {
      await ai.end();
    }
  });

  it('is read-only even through a view', async () => {
    const ai = await aiClient();
    try {
      const err = await pgError(inClinic(ai, clinic, () => ai.query('create table ai_scratch (id int)')));
      expect(err.code).toBe('25006'); // read-only transaction
    } finally {
      await ai.end();
    }
  });
});
