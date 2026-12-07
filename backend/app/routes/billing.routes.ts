// /api/v1/invoices. Contract: contracts/API.md "Billing". Owner, admin and receptionist only.
import { Router } from 'express';
import { z } from 'zod';
import { IdParams, isoDate, money } from '../lib/schemas.js';
import { renderInvoicePdf } from '../lib/invoicePdf.js';
import { authOf, requireAuth, requireRole } from '../middleware/auth.js';
import { validate, validated } from '../middleware/validate.js';
import * as billing from '../services/billing.service.js';

const deskOnly = requireRole('owner', 'admin', 'receptionist');

const ListQuery = z.object({
  status: z.enum(['draft', 'issued', 'partially_paid', 'paid', 'void']).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  limit: z.coerce.number().int().min(1).max(50).default(25),
  cursor: z.string().max(200).optional(),
});

const positive = (s: string) => Number(s) > 0;
const NewItem = z.object({
  itemType: z.enum(['consultation', 'lab', 'bed', 'procedure', 'medicine', 'other'], { message: 'Choose a line type' }),
  description: z.string().trim().min(1, 'Enter a description').max(200),
  quantity: z.string().trim().regex(/^\d{1,5}(\.\d{1,2})?$/, 'Enter a quantity like 1 or 2.5').refine(positive, 'Quantity must be above 0'),
  unitPrice: money,
});
const NewPayment = z.object({
  amount: money.refine(positive, 'Amount must be above 0'),
  method: z.enum(['cash', 'upi', 'card', 'insurance'], { message: 'Choose cash, UPI, card or insurance' }),
  reference: z.string().trim().min(1).max(80).optional(),
});

export function billingRouter() {
  const r = Router();

  r.get('/invoices', requireAuth, deskOnly, validate({ query: ListQuery }), async (req, res) => {
    res.json(await billing.listInvoices(authOf(req), validated<typeof ListQuery>(req, 'query')));
  });
  r.get('/invoices/:id', requireAuth, deskOnly, validate({ params: IdParams }), async (req, res) => {
    res.json(await billing.getInvoice(authOf(req), validated<typeof IdParams>(req, 'params').id));
  });
  r.post('/invoices/:id/items', requireAuth, deskOnly, validate({ params: IdParams, body: NewItem }), async (req, res) => {
    res.status(201).json(await billing.addItem(authOf(req), validated<typeof IdParams>(req, 'params').id, validated<typeof NewItem>(req, 'body')));
  });
  r.post('/invoices/:id/issue', requireAuth, deskOnly, validate({ params: IdParams }), async (req, res) => {
    res.json(await billing.issueInvoice(authOf(req), validated<typeof IdParams>(req, 'params').id));
  });
  r.post('/invoices/:id/payments', requireAuth, deskOnly, validate({ params: IdParams, body: NewPayment }), async (req, res) => {
    res.status(201).json(await billing.recordPayment(authOf(req), validated<typeof IdParams>(req, 'params').id, validated<typeof NewPayment>(req, 'body')));
  });
  r.get('/invoices/:id/pdf', requireAuth, deskOnly, validate({ params: IdParams }), async (req, res) => {
    const { invoice, clinic } = await billing.pdfData(authOf(req), validated<typeof IdParams>(req, 'params').id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${invoice.invoiceNo}.pdf"`);
    res.setHeader('Cache-Control', 'private, no-store');
    const doc = renderInvoicePdf(invoice, clinic);
    doc.on('error', () => res.destroy());
    doc.pipe(res);
    doc.end();
  });

  return r;
}
