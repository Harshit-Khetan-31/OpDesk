// Renders one invoice as an A4 PDF in the OPDesk look: serif heading, ledger rules, mono numbers, rupee amounts
// in Indian grouping, clinic GSTIN when present, "Computer-generated invoice" in the footer.
// pdfkit's built-in fonts have no rupee sign, so IBM Plex (SIL Open Font Licence, backend/assets/fonts) is embedded.
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import type { Invoice } from '../services/billing.service.js';

const FONT = (f: string) => fileURLToPath(new URL(`../../assets/fonts/${f}`, import.meta.url));
// Print colours follow the paper / ink palette (tokens.css, light theme).
const INK = '#1D2622';
const INK2 = '#4A554F';
const INK3 = '#6B746E';
const RULE = '#D8CFBE';
const SUNK = '#E9E2D4';
const CLAY = '#B04E26';
// The OPDesk mark on a 32 × 32 grid; same paths as TICKET_OUTLINE / TICKET_PLUS in frontend/src/components/brand/Seal.tsx.
const TICKET_OUTLINE = 'M5 7H27a2 2 0 0 1 2 2V13a3 3 0 0 0 0 6V23a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V19a3 3 0 0 0 0-6V9a2 2 0 0 1 2-2Z';
const TICKET_PLUS = 'M14.25 10.5h3.5v3.75h3.75v3.5h-3.75v3.75h-3.5v-3.75H10.5v-3.5h3.75Z';

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2 });
/** Money strings come from SQL; they are only formatted here, never added up. */
const money = (v: string) => inr.format(Number(v));
const dt = (iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(new Date(iso))
    : '—';

export interface ClinicBlock { name: string; city: string; state: string; phone: string | null; gstin: string | null }

export function renderInvoicePdf(inv: Invoice, clinic: ClinicBlock): PDFKit.PDFDocument {
  const doc = new PDFDocument({
    size: 'A4',
    margin: 48,
    info: { Title: `Invoice ${inv.invoiceNo}`, Author: clinic.name, Subject: 'Invoice' },
  });
  doc.registerFont('sans', FONT('IBMPlexSans-Regular.ttf'));
  doc.registerFont('sans-b', FONT('IBMPlexSans-SemiBold.ttf'));
  doc.registerFont('mono', FONT('IBMPlexMono-Regular.ttf'));
  doc.registerFont('serif-b', FONT('IBMPlexSerif-SemiBold.ttf'));

  const L = 48;
  const R = doc.page.width - 48;
  const W = R - L;

  // ---- header: the OPDesk mark (token ticket + clay plus, same paths as the web LogoMark), then the clinic block
  doc.save().translate(L, 47).scale(0.875);
  doc.path(TICKET_OUTLINE).lineWidth(2.25).lineJoin('round').strokeColor(INK).stroke();
  doc.path(TICKET_PLUS).fillColor(CLAY).fill();
  doc.restore();
  const HX = L + 36; // clinic block starts right of the 28pt mark
  doc.font('serif-b').fontSize(20).fillColor(INK).text(clinic.name, HX, 48, { width: W * 0.6 - 36 });
  doc.font('sans').fontSize(9).fillColor(INK2);
  doc.text([clinic.city, clinic.state].join(', ') + (clinic.phone ? `  ·  ${clinic.phone}` : ''), HX, doc.y + 2, { width: W * 0.6 - 36 });
  if (clinic.gstin) doc.font('mono').fontSize(9).fillColor(INK2).text(`GSTIN ${clinic.gstin}`, HX, doc.y + 1);
  doc.font('sans-b').fontSize(9).fillColor(INK3).text('INVOICE', L + W * 0.62, 50, { width: W * 0.38, align: 'right', characterSpacing: 1.5 });
  doc.font('mono').fontSize(12).fillColor(INK).text(inv.invoiceNo, L + W * 0.55, 64, { width: W * 0.45, align: 'right' });
  doc.font('sans').fontSize(9).fillColor(INK2).text(`${inv.issuedAt ? 'Issued' : 'Created'} ${dt(inv.issuedAt ?? inv.createdAt)}`, L + W * 0.55, 82, { width: W * 0.45, align: 'right' });

  let y = Math.max(doc.y, 100) + 14;
  doc.moveTo(L, y).lineTo(R, y).lineWidth(1.2).strokeColor(INK).stroke();
  doc.moveTo(L, y + 3).lineTo(R, y + 3).lineWidth(0.5).strokeColor(INK).stroke();
  y += 18;

  // ---- patient
  doc.font('sans').fontSize(8).fillColor(INK3).text('BILLED TO', L, y, { characterSpacing: 1 });
  doc.font('sans-b').fontSize(12).fillColor(INK).text(inv.patient.fullName, L, y + 12);
  doc.font('mono').fontSize(9).fillColor(INK2).text(inv.patient.mrn, L, doc.y + 1);
  doc.font('sans-b').fontSize(9).fillColor(inv.status === 'paid' ? '#4C6838' : inv.status === 'void' ? INK3 : CLAY)
    .text(inv.status.replace('_', ' ').toUpperCase(), L + W * 0.6, y + 12, { width: W * 0.4, align: 'right', characterSpacing: 1 });
  y = doc.y + 18;

  // ---- lines
  const cols = { n: L, desc: L + 26, qty: L + W * 0.58, rate: L + W * 0.72, amt: L + W * 0.86 };
  const header = (yy: number) => {
    doc.rect(L, yy, W, 20).fill(SUNK);
    doc.font('sans-b').fontSize(8).fillColor(INK2);
    doc.text('#', cols.n + 6, yy + 6, { width: 20 });
    doc.text('DESCRIPTION', cols.desc, yy + 6, { characterSpacing: 0.8 });
    doc.text('QTY', cols.qty, yy + 6, { width: W * 0.12, align: 'right' });
    doc.text('RATE', cols.rate, yy + 6, { width: W * 0.13, align: 'right' });
    doc.text('AMOUNT', cols.amt, yy + 6, { width: R - cols.amt - 6, align: 'right' });
    return yy + 20;
  };
  y = header(y);
  for (const it of inv.items) {
    if (y > doc.page.height - 190) {
      doc.addPage();
      y = header(48);
    }
    doc.font('mono').fontSize(9).fillColor(INK3).text(String(it.lineNo), cols.n + 6, y + 7, { width: 20 });
    doc.font('sans').fontSize(10).fillColor(INK).text(it.description, cols.desc, y + 6, { width: cols.qty - cols.desc - 8, lineBreak: false, ellipsis: true });
    doc.font('mono').fontSize(9).fillColor(INK2);
    doc.text(Number(it.quantity).toString(), cols.qty, y + 7, { width: W * 0.12, align: 'right' });
    doc.text(money(it.unitPrice), cols.rate, y + 7, { width: W * 0.13, align: 'right' });
    doc.fillColor(INK).text(money(it.amount), cols.amt, y + 7, { width: R - cols.amt - 6, align: 'right' });
    y += 24;
    doc.moveTo(L, y).lineTo(R, y).lineWidth(0.5).strokeColor(RULE).stroke();
  }

  // ---- totals (right block)
  if (y > doc.page.height - 200) {
    doc.addPage();
    y = 48;
  }
  y += 14;
  const tx = L + W * 0.55;
  const tw = R - tx;
  const row = (label: string, value: string, opts: { bold?: boolean; color?: string } = {}) => {
    doc.font(opts.bold ? 'sans-b' : 'sans').fontSize(opts.bold ? 11 : 10).fillColor(opts.color ?? INK2).text(label, tx, y, { width: tw * 0.5 });
    doc.font('mono').fontSize(opts.bold ? 11 : 10).fillColor(opts.color ?? INK).text(value, tx + tw * 0.4, y, { width: tw * 0.6, align: 'right' });
    y += opts.bold ? 20 : 16;
  };
  row('Subtotal', money(inv.subtotal));
  if (Number(inv.discount) > 0) row('Discount', `− ${money(inv.discount)}`);
  if (Number(inv.tax) > 0) row('Tax', money(inv.tax));
  doc.moveTo(tx, y).lineTo(R, y).lineWidth(0.8).strokeColor(INK).stroke();
  y += 6;
  row('Total', money(inv.total), { bold: true, color: INK });
  row('Paid', money(inv.amountPaid));
  row('Amount due', money(inv.amountDue), { bold: true, color: Number(inv.amountDue) > 0 ? CLAY : '#4C6838' });

  // ---- payments
  if (inv.payments.length > 0) {
    y += 8;
    doc.font('sans-b').fontSize(8).fillColor(INK3).text('PAYMENTS', L, y, { characterSpacing: 1 });
    y += 14;
    for (const p of inv.payments) {
      if (y > doc.page.height - 90) {
        doc.addPage();
        y = 48;
      }
      doc.font('sans').fontSize(9).fillColor(INK2).text(dt(p.paidAt), L, y, { width: 90 });
      doc.text(`${p.method.toUpperCase()}${p.reference ? ` · ${p.reference}` : ''}`, L + 96, y, { width: W * 0.5 });
      doc.font('mono').fontSize(9).fillColor(INK).text(money(p.amount), R - 120, y, { width: 120, align: 'right' });
      y += 15;
    }
  }

  // ---- footer on the last page
  // The footer sits inside the bottom margin; pdfkit starts a new page for any text that crosses it, so the
  // margin is released for these two lines (otherwise every invoice grows two blank pages).
  doc.page.margins.bottom = 0;
  const fy = doc.page.height - 64;
  doc.moveTo(L, fy).lineTo(R, fy).lineWidth(0.5).strokeColor(RULE).stroke();
  doc.font('sans').fontSize(8).fillColor(INK3).text('Computer-generated invoice. No signature required.', L, fy + 8, { width: W * 0.7 });
  doc.font('mono').fontSize(8).fillColor(INK3).text(inv.invoiceNo, R - 140, fy + 8, { width: 140, align: 'right' });
  return doc;
}
