// /api/v1/consultations, /catalog, /lab-tests, /lab-orders. Contract: contracts/API.md "Consultations, prescriptions, lab".
// Consultation bodies hold clinical notes: they are never logged (backend/CLAUDE.md).
import { Router } from 'express';
import { z } from 'zod';
import { id, IdParams, isoDate } from '../lib/schemas.js';
import { STAFF_ROLES } from '../lib/session.js';
import { authOf, requireAuth, requireRole } from '../middleware/auth.js';
import { validate, validated } from '../middleware/validate.js';
import * as svc from '../services/consultations.service.js';

const staffOnly = requireRole(...STAFF_ROLES);
const doctorOnly = requireRole('doctor');

const int = (min: number, max: number) => z.number().int().min(min).max(max);
const dec1 = (min: number, max: number) =>
  z.number().min(min).max(max).refine((n) => Math.abs(n * 10 - Math.round(n * 10)) < 1e-9, 'Use at most one decimal');

const Vitals = z
  .object({
    bpSystolic: int(60, 260).nullish(),
    bpDiastolic: int(30, 160).nullish(),
    pulse: int(20, 250).nullish(),
    temperatureC: dec1(30, 45).nullish(),
    weightKg: dec1(0.5, 400).nullish(),
    spo2: int(50, 100).nullish(),
  })
  .refine((v) => v.bpSystolic == null || v.bpDiastolic == null || v.bpSystolic > v.bpDiastolic, {
    message: 'Systolic must be higher than diastolic',
    path: ['bpSystolic'],
  });

const Diagnoses = z
  .array(z.object({ icdCode: z.string().trim().toUpperCase().regex(/^[A-Z][0-9]{2}(\.[0-9A-Z]{1,4})?$/, 'Not an ICD-10 code'), isPrimary: z.boolean() }))
  .max(20, 'At most 20 diagnoses')
  .refine((l) => new Set(l.map((d) => d.icdCode)).size === l.length, 'Each diagnosis only once')
  .refine((l) => l.length === 0 || l.filter((d) => d.isPrimary).length === 1, 'Choose exactly one primary diagnosis');

const Consultation = z.object({
  chiefComplaint: z.string().trim().min(2, 'Enter the chief complaint').max(500),
  notes: z.string().trim().max(4000).optional(),
  vitals: Vitals.optional(),
  diagnoses: Diagnoses,
  followUpDate: isoDate.optional(),
});

const Prescription = z.object({
  advice: z.string().trim().max(1000).optional(),
  items: z
    .array(
      z.object({
        medicineId: id,
        dose: z.string().trim().min(1, 'Enter the dose').max(40),
        frequency: z.string().trim().regex(/^[0-9½]-[0-9½]-[0-9½]$/, 'Use a pattern like 1-0-1'),
        durationDays: int(1, 365),
        timing: z.enum(['before_food', 'after_food', 'any'], { message: 'Choose before food, after food or any' }),
        instructions: z.string().trim().max(200).optional(),
      }),
    )
    .max(20, 'At most 20 medicines'),
});

const LabOrder = z.object({
  labTestIds: z.array(id).min(1, 'Choose at least one test').max(20, 'At most 20 tests').refine((l) => new Set(l).size === l.length, 'Each test only once'),
});

const Search = z.object({ q: z.string().trim().max(80).default('') });
const OrdersQuery = z.object({ status: z.enum(['ordered', 'sample_collected', 'resulted', 'cancelled']).optional() });
const ResultParams = z.object({ id, testId: id });
const Result = z.object({ resultValue: z.string().trim().min(1, 'Enter the result').max(200), isAbnormal: z.boolean() });
const ByAppointment = z.object({ appointmentId: id });

export function consultationsRouter() {
  const r = Router();

  r.get('/consultations/by-appointment/:appointmentId', requireAuth, staffOnly, validate({ params: ByAppointment }), async (req, res) => {
    res.json(await svc.getView(authOf(req), validated<typeof ByAppointment>(req, 'params').appointmentId));
  });
  r.put('/consultations/by-appointment/:appointmentId', requireAuth, doctorOnly, validate({ params: ByAppointment, body: Consultation }), async (req, res) => {
    res.json(await svc.putConsultation(authOf(req), validated<typeof ByAppointment>(req, 'params').appointmentId, validated<typeof Consultation>(req, 'body')));
  });
  r.put('/consultations/:id/prescription', requireAuth, doctorOnly, validate({ params: IdParams, body: Prescription }), async (req, res) => {
    res.json(await svc.putPrescription(authOf(req), validated<typeof IdParams>(req, 'params').id, validated<typeof Prescription>(req, 'body')));
  });
  r.post('/consultations/:id/lab-orders', requireAuth, doctorOnly, validate({ params: IdParams, body: LabOrder }), async (req, res) => {
    res.status(201).json(await svc.createLabOrder(authOf(req), validated<typeof IdParams>(req, 'params').id, validated<typeof LabOrder>(req, 'body').labTestIds));
  });
  r.post('/consultations/:id/complete', requireAuth, doctorOnly, validate({ params: IdParams }), async (req, res) => {
    res.json(await svc.complete(authOf(req), validated<typeof IdParams>(req, 'params').id));
  });

  r.get('/catalog/icd', requireAuth, staffOnly, validate({ query: Search }), async (req, res) => {
    res.json({ items: await svc.searchIcd(authOf(req), validated<typeof Search>(req, 'query').q) });
  });
  r.get('/catalog/medicines', requireAuth, staffOnly, validate({ query: Search }), async (req, res) => {
    res.json({ items: await svc.searchMedicines(authOf(req), validated<typeof Search>(req, 'query').q) });
  });
  r.get('/lab-tests', requireAuth, staffOnly, async (req, res) => {
    res.json({ items: await svc.listLabTests(authOf(req)) });
  });
  r.get('/lab-orders', requireAuth, staffOnly, validate({ query: OrdersQuery }), async (req, res) => {
    res.json({ items: await svc.listLabOrders(authOf(req), validated<typeof OrdersQuery>(req, 'query').status) });
  });
  r.patch('/lab-orders/:id/items/:testId', requireAuth, staffOnly, validate({ params: ResultParams, body: Result }), async (req, res) => {
    const p = validated<typeof ResultParams>(req, 'params');
    res.json(await svc.setLabResult(authOf(req), p.id, p.testId, validated<typeof Result>(req, 'body')));
  });

  return r;
}
