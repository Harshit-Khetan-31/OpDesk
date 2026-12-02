// Migration 004: invoice totals, payment status and overpayment, the audit trail, and LISTEN/NOTIFY.
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appClient, createClinic, inClinic, ownerClient, pgError } from '../helpers/db.js';
import { createDoctor, createPatient, insertAppointment } from '../helpers/fixtures.js';

let owner: pg.Client;
let app: pg.Client;
let clinic: string;
let doctor: string;
let patient: string;
let cashier: string;

const q = <T extends pg.QueryResultRow = Record<string, string>>(sql: string, params: unknown[] = [], userId?: string) =>
  inClinic(app, clinic, async () => (await app.query<T>(sql, params)).rows, userId);

beforeAll(async () => {
  owner = await ownerClient();
  app = await appClient();
  clinic = await createClinic(owner, `trg-${Date.now()}`);
  doctor = await createDoctor(app, clinic);
  patient = await createPatient(app, clinic, 'Meera Joshi');
  cashier = (await q<{ id: string }>(
    `insert into users (clinic_id, email, password_hash, full_name, role) values ($1, $2, 'x', 'Front Desk', 'receptionist') returning id`,
    [clinic, `desk-${Date.now()}@example.in`],
  ))[0]!.id;
});

afterAll(async () => {
  await app.end();
  await owner.end();
});

const invoiceTotals = (id: string) =>
  q<{ subtotal: string; discount: string; tax: string; total: string; status: string }>(
    'select subtotal, discount, tax, total, status::text from invoices where id = $1', [id]).then((r) => r[0]!);

describe('invoice totals', () => {
  let inv: string;

  it('re-sums subtotal and total when lines are added, changed and removed', async () => {
    inv = (await q<{ id: string }>('insert into invoices (clinic_id, patient_id) values ($1, $2) returning id', [clinic, patient]))[0]!.id;
    const add = (line: number, qty: string, price: string) =>
      q(`insert into invoice_items (invoice_id, line_no, clinic_id, item_type, description, quantity, unit_price)
         values ($1, $2, $3, 'lab', 'line', $4, $5)`, [inv, line, clinic, qty, price]);

    await add(1, '1', '400.00');
    await add(2, '2', '350.00');
    expect(await invoiceTotals(inv)).toMatchObject({ subtotal: '1100.00', total: '1100.00' });

    await q('update invoice_items set quantity = 1 where invoice_id = $1 and line_no = 2', [inv]);
    expect(await invoiceTotals(inv)).toMatchObject({ subtotal: '750.00', total: '750.00' });

    await q('delete from invoice_items where invoice_id = $1 and line_no = 1', [inv]);
    expect(await invoiceTotals(inv)).toMatchObject({ subtotal: '350.00', total: '350.00' });

    await q('update invoices set discount = 50, tax = 18 where id = $1', [inv]);
    expect(await invoiceTotals(inv)).toMatchObject({ subtotal: '350.00', discount: '50.00', tax: '18.00', total: '318.00' });
  });

  it('locks the lines once the invoice is issued', async () => {
    await q("update invoices set status = 'issued', issued_at = now() where id = $1", [inv]);
    const err = await pgError(
      q(`insert into invoice_items (invoice_id, line_no, clinic_id, item_type, description, unit_price)
         values ($1, 9, $2, 'other', 'late add', 10)`, [inv, clinic]),
    );
    expect(err.message).toMatch(/^invoice_locked:/);
  });
});

describe('payments', () => {
  let inv: string;

  beforeAll(async () => {
    inv = (await q<{ id: string }>('insert into invoices (clinic_id, patient_id) values ($1, $2) returning id', [clinic, patient]))[0]!.id;
    await q(`insert into invoice_items (invoice_id, line_no, clinic_id, item_type, description, unit_price)
             values ($1, 1, $2, 'consultation', 'OPD consultation', 1000)`, [inv, clinic]);
  });

  const pay = (amount: string) =>
    q(`insert into payments (clinic_id, invoice_id, amount, method, received_by) values ($1, $2, $3, 'upi', $4)`,
      [clinic, inv, amount, cashier]);

  it('refuses payment on a draft invoice', async () => {
    const err = await pgError(pay('100'));
    expect(err.message).toMatch(/^invoice_not_payable:/);
  });

  it('moves issued → partially_paid → paid, and a payment equal to the due amount sets paid', async () => {
    await q("update invoices set status = 'issued', issued_at = now() where id = $1", [inv]);
    await pay('400');
    expect((await invoiceTotals(inv)).status).toBe('partially_paid');
    await pay('600'); // exactly the remaining due
    expect((await invoiceTotals(inv)).status).toBe('paid');
  });

  it('raises overpayment (P0001) and keeps nothing of the failed payment', async () => {
    const inv2 = (await q<{ id: string }>('insert into invoices (clinic_id, patient_id) values ($1, $2) returning id', [clinic, patient]))[0]!.id;
    await q(`insert into invoice_items (invoice_id, line_no, clinic_id, item_type, description, unit_price)
             values ($1, 1, $2, 'lab', 'CBC', 300)`, [inv2, clinic]);
    await q("update invoices set status = 'issued', issued_at = now() where id = $1", [inv2]);
    const err = await pgError(
      q(`insert into payments (clinic_id, invoice_id, amount, method, received_by) values ($1, $2, 300.01, 'cash', $3)`,
        [clinic, inv2, cashier]),
    );
    expect(err.code).toBe('P0001');
    expect(err.message).toMatch(/^overpayment: 300\.01 would bring the paid amount to 300\.01, but the invoice total is 300\.00/);
    const n = await q<{ n: number }>('select count(*)::int as n from payments where invoice_id = $1', [inv2]);
    expect(n[0]!.n).toBe(0);
  });
});

describe('audit trail', () => {
  it('writes an audit row with old and new JSON when an appointment status changes', async () => {
    const apptId = await inClinic(app, clinic, () =>
      insertAppointment(app, clinic, {
        patientId: patient, doctorId: doctor, start: '2026-12-10T10:00:00+05:30', end: '2026-12-10T10:15:00+05:30',
        visitDate: '2026-12-10', tokenNo: 1,
      }), cashier);
    await q("update appointments set status = 'checked_in', checked_in_at = now() where id = $1", [apptId], cashier);

    const rows = await q<{ action: string; changed_by: string; old_status: string; new_status: string }>(
      `select action, changed_by::text, old_row ->> 'status' as old_status, new_row ->> 'status' as new_status
         from audit_log where table_name = 'appointments' and row_pk = $1 order by id`, [apptId]);
    expect(rows).toEqual([
      { action: 'I', changed_by: cashier, old_status: null, new_status: 'booked' },
      { action: 'U', changed_by: cashier, old_status: 'booked', new_status: 'checked_in' },
    ]);
  });

  it('uses composite keys for weak entities (invoice_id:line_no)', async () => {
    const inv = (await q<{ id: string }>('insert into invoices (clinic_id, patient_id) values ($1, $2) returning id', [clinic, patient]))[0]!.id;
    await q(`insert into invoice_items (invoice_id, line_no, clinic_id, item_type, description, unit_price)
             values ($1, 3, $2, 'other', 'Dressing', 150)`, [inv, clinic]);
    const rows = await q<{ row_pk: string }>(
      "select row_pk from audit_log where table_name = 'invoice_items' and row_pk = $1", [`${inv}:3`]);
    expect(rows).toHaveLength(1);
  });
});

describe('LISTEN / NOTIFY', () => {
  it('delivers a queue_<clinic> notification to a second connection when the status change commits', async () => {
    const listener = await appClient();
    try {
      const received = new Promise<{ channel: string; payload: Record<string, unknown> }>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('no notification within 3s')), 3000);
        listener.on('notification', (msg) => {
          clearTimeout(timer);
          resolve({ channel: msg.channel, payload: JSON.parse(msg.payload ?? '{}') });
        });
      });
      await listener.query(`listen queue_${clinic}`); // clinic id comes from the sequence, not user input

      const apptId = await inClinic(app, clinic, () =>
        insertAppointment(app, clinic, {
          patientId: patient, doctorId: doctor, start: '2026-12-10T11:00:00+05:30', end: '2026-12-10T11:15:00+05:30',
          visitDate: '2026-12-10', tokenNo: 2,
        }));
      const first = await received;
      expect(first.channel).toBe(`queue_${clinic}`);
      expect(first.payload).toMatchObject({ appointmentId: apptId, doctorId: doctor, status: 'booked', tokenNo: 2 });
    } finally {
      await listener.end();
    }
  });
});
