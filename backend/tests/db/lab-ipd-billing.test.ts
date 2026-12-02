// Migration 003: one active admission per bed, the generated invoice_items.amount, invoice arithmetic checks,
// invoice numbers, historical lab prices, and the insert-only audit_log. Runs as opdesk_app.
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appClient, createClinic, inClinic, ownerClient, pgError } from '../helpers/db.js';
import { createDoctor, createPatient } from '../helpers/fixtures.js';

let owner: pg.Client;
let app: pg.Client;
let clinic: string;
let doctor: string;
let p1: string;
let p2: string;
let bed: string;

const q = <T extends pg.QueryResultRow = Record<string, string>>(sql: string, params: unknown[] = []) =>
  inClinic(app, clinic, async () => (await app.query<T>(sql, params)).rows);

beforeAll(async () => {
  owner = await ownerClient();
  app = await appClient();
  clinic = await createClinic(owner, `bill-${Date.now()}`);
  doctor = await createDoctor(app, clinic);
  p1 = await createPatient(app, clinic, 'Suresh Patil');
  p2 = await createPatient(app, clinic, 'Kavya Nair');
  const ward = await q<{ id: string }>(
    `insert into wards (clinic_id, name, ward_type, daily_rate) values ($1, 'General Ward', 'general', 1200) returning id`,
    [clinic],
  );
  const b = await q<{ id: string }>(
    `insert into beds (clinic_id, ward_id, bed_code) values ($1, $2, 'G-01') returning id`,
    [clinic, ward[0]!.id],
  );
  bed = b[0]!.id;
});

afterAll(async () => {
  await app.end();
  await owner.end();
});

describe('admissions', () => {
  it('rejects a second active admission on the same bed', async () => {
    await q('insert into admissions (clinic_id, patient_id, bed_id, admitting_doctor_id) values ($1, $2, $3, $4)', [clinic, p1, bed, doctor]);
    const err = await pgError(
      q('insert into admissions (clinic_id, patient_id, bed_id, admitting_doctor_id) values ($1, $2, $3, $4)', [clinic, p2, bed, doctor]),
    );
    expect(err.code).toBe('23505');
    expect(err.constraint).toBe('admissions_bed_active_uniq');
  });

  it('frees the bed once the first admission is discharged', async () => {
    await q(
      "update admissions set discharged_at = admitted_at + interval '2 days' where bed_id = $1 and discharged_at is null",
      [bed],
    );
    const rows = await q('insert into admissions (clinic_id, patient_id, bed_id, admitting_doctor_id) values ($1, $2, $3, $4) returning id', [clinic, p2, bed, doctor]);
    expect(rows).toHaveLength(1);
  });

  it('rejects a discharge before the admission', async () => {
    const err = await pgError(
      q("update admissions set discharged_at = admitted_at - interval '1 hour' where patient_id = $1 and discharged_at is null", [p2]),
    );
    expect(err.constraint).toBe('admissions_discharge_chk');
  });
});

describe('invoices and items', () => {
  let invoiceId: string;

  it('numbers invoices INV-<year>-000001, 000002 per clinic', async () => {
    const a = await q<{ id: string; invoice_no: string }>(
      'insert into invoices (clinic_id, patient_id) values ($1, $2) returning id, invoice_no', [clinic, p1]);
    const b = await q<{ invoice_no: string }>('insert into invoices (clinic_id, patient_id) values ($1, $2) returning invoice_no', [clinic, p2]);
    invoiceId = a[0]!.id;
    expect(a[0]!.invoice_no).toMatch(/^INV-\d{4}-000001$/);
    expect(b[0]!.invoice_no).toMatch(/^INV-\d{4}-000002$/);
  });

  it('computes invoice_items.amount = quantity × unit_price in the database', async () => {
    const rows = await q<{ amount: string }>(
      `insert into invoice_items (invoice_id, line_no, clinic_id, item_type, description, quantity, unit_price)
       values ($1, 1, $2, 'bed', 'General ward bed-day', 3, 1200.50) returning amount`,
      [invoiceId, clinic],
    );
    expect(rows[0]!.amount).toBe('3601.50'); // numeric comes back as a string: exact, no float rounding
  });

  it('refuses a value written into the generated column', async () => {
    const err = await pgError(
      q(`insert into invoice_items (invoice_id, line_no, clinic_id, item_type, description, unit_price, amount)
         values ($1, 2, $2, 'other', 'x', 10, 999)`, [invoiceId, clinic]),
    );
    expect(err.code).toBe('428C9'); // cannot insert a non-DEFAULT value into a generated column
  });

  it('keeps total = subtotal − discount + tax and rejects discount > subtotal', async () => {
    // The invoices_total trigger (004) overwrites a hand-written total with the arithmetic one,
    // and invoices_total_chk (003) would reject any row where they still differed.
    const rows = await q<{ subtotal: string; total: string }>(
      'update invoices set total = 1 where id = $1 returning subtotal, total', [invoiceId]);
    expect(rows[0]!.total).toBe(rows[0]!.subtotal);
    const err = await pgError(q('update invoices set discount = 999999 where id = $1', [invoiceId]));
    expect(err.constraint).toBe('invoices_amounts_chk');
  });

  it('rejects an invoice that points at both an appointment and an admission', async () => {
    const adm = await q<{ id: string }>('select id from admissions where patient_id = $1 limit 1', [p1]);
    const appt = await q<{ id: string }>(
      `insert into appointments (clinic_id, patient_id, doctor_id, slot_start, slot_end, visit_date, token_no, source)
       values ($1, $2, $3, '2026-12-08T10:00:00+05:30', '2026-12-08T10:15:00+05:30', '2026-12-08', 1, 'walk_in') returning id`,
      [clinic, p1, doctor],
    );
    const err = await pgError(
      q('insert into invoices (clinic_id, patient_id, appointment_id, admission_id) values ($1, $2, $3, $4)',
        [clinic, p1, appt[0]!.id, adm[0]!.id]),
    );
    expect(err.constraint).toBe('invoices_source_chk');
  });

  it('allows payments to be recorded but never edited or deleted by the app', async () => {
    const user = await q<{ id: string }>('select user_id as id from doctors where user_id = $1', [doctor]);
    await q("update invoices set status = 'issued', issued_at = now() where id = $1", [invoiceId]);
    await q(`insert into payments (clinic_id, invoice_id, amount, method, received_by) values ($1, $2, 500, 'upi', $3)`,
      [clinic, invoiceId, user[0]!.id]);
    const err = await pgError(q('update payments set amount = 1 where invoice_id = $1', [invoiceId]));
    expect(err.code).toBe('42501');
  });
});

describe('lab orders keep the price of the day', () => {
  it('keeps price_at_order when the catalog price changes later', async () => {
    const rows = await inClinic(app, clinic, async () => {
      const t = await app.query<{ id: string }>(
        `insert into lab_tests (clinic_id, code, name, price) values ($1, 'CBC', 'Complete blood count', 300) returning id`, [clinic]);
      const appt = await app.query<{ id: string }>(
        `insert into appointments (clinic_id, patient_id, doctor_id, slot_start, slot_end, visit_date, token_no, source)
         values ($1, $2, $3, '2026-12-09T10:00:00+05:30', '2026-12-09T10:15:00+05:30', '2026-12-09', 1, 'walk_in') returning id`,
        [clinic, p2, doctor]);
      const c = await app.query<{ id: string }>(
        `insert into consultations (clinic_id, appointment_id, chief_complaint) values ($1, $2, 'Fatigue') returning id`, [clinic, appt.rows[0]!.id]);
      const o = await app.query<{ id: string }>(
        `insert into lab_orders (clinic_id, consultation_id) values ($1, $2) returning id`, [clinic, c.rows[0]!.id]);
      await app.query(
        `insert into lab_order_items (lab_order_id, lab_test_id, clinic_id, price_at_order)
         select $1, id, clinic_id, price from lab_tests where id = $2`, [o.rows[0]!.id, t.rows[0]!.id]);
      await app.query(`update lab_tests set price = 350 where id = $1`, [t.rows[0]!.id]);
      return (await app.query<{ price_at_order: string; price: string }>(
        `select loi.price_at_order, lt.price from lab_order_items loi join lab_tests lt on lt.id = loi.lab_test_id
         where loi.lab_order_id = $1`, [o.rows[0]!.id])).rows;
    });
    expect(rows).toEqual([{ price_at_order: '300.00', price: '350.00' }]);
  });
});

describe('audit_log is insert-only for the app', () => {
  it('allows INSERT and SELECT but refuses UPDATE and DELETE', async () => {
    await q(
      `insert into audit_log (clinic_id, table_name, row_pk, action, new_row) values ($1, 'patients', $2, 'I', '{"id": 1}'::jsonb)`,
      [clinic, p1],
    );
    const seen = await q<{ n: number }>('select count(*)::int as n from audit_log');
    expect(seen[0]!.n).toBeGreaterThan(0);

    const upd = await pgError(q("update audit_log set table_name = 'x'"));
    expect(upd.code).toBe('42501');
    expect(upd.message).toMatch(/permission denied for table audit_log/);
    const del = await pgError(q('delete from audit_log'));
    expect(del.code).toBe('42501');
  });
});
