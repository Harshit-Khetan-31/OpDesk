// Invoices: list, detail, add a line (draft), issue, pay. SQL: db/queries/invoices/*.sql. Contract: API.md "Billing".
// Every amount is a string produced by the database (numeric → text); nothing is added up in JavaScript.
import type pg from 'pg';
import { sql } from '../db/sql.js';
import { withTenant } from '../db/tx.js';
import { badCursor, decodeCursor, encodeCursor } from '../lib/cursor.js';
import { AppError, notFound } from '../lib/errors.js';
import type { SessionClaims } from '../lib/session.js';

export interface InvoiceRow {
  id: string;
  invoiceNo: string;
  status: string;
  patient: { id: string; fullName: string; mrn: string };
  total: string;
  amountPaid: string;
  amountDue: string;
  issuedAt: string | null;
  createdAt: string;
}
export interface Invoice {
  id: string;
  invoiceNo: string;
  status: string;
  patient: { id: string; fullName: string; mrn: string };
  appointmentId: string | null;
  admissionId: string | null;
  items: { lineNo: number; itemType: string; description: string; quantity: string; unitPrice: string; amount: string }[];
  subtotal: string;
  discount: string;
  tax: string;
  total: string;
  amountPaid: string;
  amountDue: string;
  payments: { id: string; amount: string; method: string; reference: string | null; paidAt: string; receivedBy: string }[];
  issuedAt: string | null;
  createdAt: string;
  notes: string | null;
}

const ID = /^[1-9][0-9]{0,17}$/;

interface ListRow {
  id: string; invoice_no: string; status: string; patient_id: string; patient_name: string; mrn: string;
  total: string; amount_paid: string; amount_due: string; issued_at: string | null; created_at: string;
}

export interface ListFilter { status?: string | undefined; from?: string | undefined; to?: string | undefined; limit: number; cursor?: string | undefined }

export const listInvoices = (auth: SessionClaims, f: ListFilter) =>
  withTenant(auth, async (c) => {
    const after = decodeCursor(f.cursor, ['i'] as const);
    if (after && !ID.test(after.i)) throw badCursor();
    const rows = (
      await c.query<ListRow>(sql('invoices/list'), [f.status ?? null, f.from ?? null, f.to ?? null, after?.i ?? null, f.limit + 1])
    ).rows;
    const more = rows.length > f.limit;
    const page = more ? rows.slice(0, f.limit) : rows;
    return {
      items: page.map(
        (r): InvoiceRow => ({
          id: r.id, invoiceNo: r.invoice_no, status: r.status,
          patient: { id: r.patient_id, fullName: r.patient_name, mrn: r.mrn },
          total: r.total, amountPaid: r.amount_paid, amountDue: r.amount_due, issuedAt: r.issued_at, createdAt: r.created_at,
        }),
      ),
      nextCursor: more ? encodeCursor({ i: page.at(-1)!.id }) : null,
    };
  });

interface GetRow {
  id: string; invoice_no: string; status: string; appointment_id: string | null; admission_id: string | null;
  patient_id: string; patient_name: string; mrn: string; subtotal: string; discount: string; tax: string; total: string;
  amount_paid: string; amount_due: string; issued_at: string | null; created_at: string; notes: string | null;
}

export async function fetchInvoice(c: pg.PoolClient, id: string): Promise<Invoice> {
  const r = (await c.query<GetRow>(sql('invoices/get'), [id])).rows[0];
  if (!r) throw notFound('Invoice');
  const items = (await c.query<{ line_no: number; item_type: string; description: string; quantity: string; unit_price: string; amount: string }>(sql('invoices/items'), [id])).rows;
  const payments = (await c.query<{ id: string; amount: string; method: string; reference: string | null; paid_at: string; received_by: string }>(sql('invoices/payments'), [id])).rows;
  return {
    id: r.id, invoiceNo: r.invoice_no, status: r.status,
    patient: { id: r.patient_id, fullName: r.patient_name, mrn: r.mrn },
    appointmentId: r.appointment_id, admissionId: r.admission_id,
    items: items.map((i) => ({ lineNo: i.line_no, itemType: i.item_type, description: i.description, quantity: i.quantity, unitPrice: i.unit_price, amount: i.amount })),
    subtotal: r.subtotal, discount: r.discount, tax: r.tax, total: r.total, amountPaid: r.amount_paid, amountDue: r.amount_due,
    payments: payments.map((p) => ({ id: p.id, amount: p.amount, method: p.method, reference: p.reference, paidAt: p.paid_at, receivedBy: p.received_by })),
    issuedAt: r.issued_at, createdAt: r.created_at, notes: r.notes,
  };
}

export const getInvoice = (auth: SessionClaims, id: string) => withTenant(auth, (c) => fetchInvoice(c, id));

/** Locks the invoice for the rest of the transaction; 404 when it is not in this clinic. */
async function lock(c: pg.PoolClient, id: string): Promise<{ status: string; item_count: number }> {
  const row = (await c.query<{ status: string; item_count: number }>(sql('invoices/lock'), [id])).rows[0];
  if (!row) throw notFound('Invoice');
  return row;
}

export interface NewItem { itemType: string; description: string; quantity: string; unitPrice: string }

export const addItem = (auth: SessionClaims, id: string, item: NewItem) =>
  withTenant(auth, async (c) => {
    const inv = await lock(c, id);
    if (inv.status !== 'draft') {
      throw new AppError(409, 'invoice_locked', `Lines can only be added while the invoice is a draft (it is ${inv.status.replace('_', ' ')}).`);
    }
    await c.query(sql('invoices/add_item'), [id, item.itemType, item.description, item.quantity, item.unitPrice]);
    return fetchInvoice(c, id);
  });

export const issueInvoice = (auth: SessionClaims, id: string) =>
  withTenant(auth, async (c) => {
    const inv = await lock(c, id);
    if (inv.status !== 'draft') throw new AppError(409, 'invalid_transition', `Only a draft can be issued (this invoice is ${inv.status.replace('_', ' ')}).`);
    if (inv.item_count === 0) throw new AppError(409, 'invoice_empty', 'Add at least one line before issuing the invoice.');
    await c.query(sql('invoices/issue'), [id]);
    return fetchInvoice(c, id);
  });

export interface NewPayment { amount: string; method: string; reference?: string | undefined }

/** The payments trigger (004) decides: not payable → 409, overpayment → 409 and nothing is stored. */
export const recordPayment = (auth: SessionClaims, id: string, p: NewPayment) =>
  withTenant(auth, async (c) => {
    await lock(c, id);
    await c.query(sql('invoices/pay'), [auth.clinicId, id, p.amount, p.method, p.reference ?? null, auth.userId]);
    return fetchInvoice(c, id);
  });

export const pdfData = (auth: SessionClaims, id: string) =>
  withTenant(auth, async (c) => {
    const invoice = await fetchInvoice(c, id);
    const clinic = (await c.query<{ name: string; city: string; state: string; phone: string | null; gstin: string | null }>(sql('invoices/clinic'))).rows[0]!;
    return { invoice, clinic };
  });
