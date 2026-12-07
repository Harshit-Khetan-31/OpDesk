// Consultations, prescriptions, lab orders, completion and the lab worklist.
// SQL: db/queries/{consultations,catalog,lab}/*.sql. Contract: API.md "Consultations, prescriptions, lab".
import type pg from 'pg';
import { sql } from '../db/sql.js';
import { withTenant } from '../db/tx.js';
import { AppError, notFound } from '../lib/errors.js';
import type { SessionClaims } from '../lib/session.js';
import { fetchOne, type Appointment } from './appointments.service.js';

// ---------------------------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------------------------
export interface Vitals {
  bpSystolic: number | null;
  bpDiastolic: number | null;
  pulse: number | null;
  temperatureC: number | null;
  weightKg: number | null;
  spo2: number | null;
}
export interface PrescriptionItem {
  lineNo: number;
  medicineId: string;
  medicine: string;
  dose: string;
  frequency: string;
  durationDays: number;
  timing: string;
  instructions: string | null;
}
export interface Prescription { id: string; advice: string | null; items: PrescriptionItem[] }
export interface LabItem {
  labTestId: string;
  code: string;
  name: string;
  priceAtOrder: string;
  resultValue: string | null;
  isAbnormal: boolean | null;
}
export interface LabOrder { id: string; status: string; orderedAt: string; items: LabItem[] }
export interface Consultation {
  id: string;
  appointmentId: string;
  chiefComplaint: string;
  notes: string | null;
  vitals: Vitals;
  followUpDate: string | null;
  diagnoses: { icdCode: string; title: string; isPrimary: boolean }[];
  prescription: Prescription | null;
  labOrders: LabOrder[];
}

interface Gate { appointment_id: string; doctor_id: string; patient_id: string; status: string; consultation_id?: string }

const NOT_OPEN: Record<string, string> = {
  booked: 'The patient has not been checked in and called in yet.',
  checked_in: 'Call the patient in before writing the consultation.',
  completed: 'This visit is already completed and can no longer be changed.',
  cancelled: 'This visit was cancelled.',
  no_show: 'This visit was marked as a no-show.',
};

/**
 * Locks the visit and decides whether this session may write to it.
 * A doctor writes only its own visits (for any other doctor the visit does not exist: 404). With `requireOpen`
 * the visit must be in consultation; "complete" skips that check so the state machine answers invalid_transition.
 */
async function gate(
  c: pg.PoolClient,
  auth: SessionClaims,
  by: { appointmentId: string } | { consultationId: string },
  requireOpen: boolean,
): Promise<Gate> {
  const row =
    'appointmentId' in by
      ? (await c.query<Gate>(sql('consultations/gate_by_appointment'), [by.appointmentId])).rows[0]
      : (await c.query<Gate>(sql('consultations/gate_by_consultation'), [by.consultationId])).rows[0];
  if (!row) throw notFound('Consultation');
  if (auth.role === 'doctor' && row.doctor_id !== auth.userId) throw notFound('Consultation');
  if (requireOpen && row.status !== 'in_consultation') {
    throw new AppError(409, 'consultation_not_open', NOT_OPEN[row.status] ?? 'This visit is not open for writing.');
  }
  return row;
}

// ---------------------------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------------------------
interface ConsultationRow {
  id: string; appointment_id: string; chief_complaint: string; notes: string | null;
  bp_systolic: number | null; bp_diastolic: number | null; pulse: number | null;
  temperature_c: number | null; weight_kg: number | null; spo2: number | null; follow_up_date: string | null;
}
interface LabOrderRow { id: string; status: string; ordered_at: string; items: LabItem[] }

async function build(c: pg.PoolClient, r: ConsultationRow): Promise<Consultation> {
  const diagnoses = (await c.query<{ icd_code: string; title: string; is_primary: boolean }>(sql('consultations/diagnoses_list'), [r.id])).rows;
  const rx = (await c.query<{ id: string; advice: string | null; items: PrescriptionItem[] }>(sql('consultations/prescription_get'), [r.id])).rows[0];
  const labs = (await c.query<LabOrderRow>(sql('consultations/lab_orders_get'), [r.id])).rows;
  return {
    id: r.id,
    appointmentId: r.appointment_id,
    chiefComplaint: r.chief_complaint,
    notes: r.notes,
    vitals: {
      bpSystolic: r.bp_systolic, bpDiastolic: r.bp_diastolic, pulse: r.pulse,
      temperatureC: r.temperature_c, weightKg: r.weight_kg, spo2: r.spo2,
    },
    followUpDate: r.follow_up_date,
    diagnoses: diagnoses.map((d) => ({ icdCode: d.icd_code, title: d.title, isPrimary: d.is_primary })),
    prescription: rx ? { id: rx.id, advice: rx.advice, items: rx.items } : null,
    labOrders: labs.map((l) => ({ id: l.id, status: l.status, orderedAt: l.ordered_at, items: l.items })),
  };
}

async function consultationOf(c: pg.PoolClient, appointmentId: string): Promise<Consultation | null> {
  const r = (await c.query<ConsultationRow>(sql('consultations/get'), [appointmentId])).rows[0];
  return r ? build(c, r) : null;
}

export const getView = (auth: SessionClaims, appointmentId: string) =>
  withTenant(auth, async (c) => {
    const appointment: Appointment = await fetchOne(c, appointmentId); // 404 for another clinic
    if (auth.role === 'doctor' && appointment.doctor.id !== auth.userId) throw notFound('Consultation');
    const patient = (
      await c.query<{ id: string; full_name: string; mrn: string; date_of_birth: string; gender: string; blood_group: string | null;
        allergies: { allergen: string; severity: string; notes: string | null }[] }>(sql('consultations/patient_ctx'), [appointment.patient.id])
    ).rows[0]!;
    const history = (
      await c.query<{ appointment_id: string; visit_date: string; doctor_name: string; chief_complaint: string | null; diagnosis: string | null }>(
        sql('consultations/history'), [appointment.patient.id, appointmentId],
      )
    ).rows;
    return {
      appointment,
      consultation: await consultationOf(c, appointmentId),
      patient: {
        id: patient.id, fullName: patient.full_name, mrn: patient.mrn, dateOfBirth: patient.date_of_birth,
        gender: patient.gender, bloodGroup: patient.blood_group, allergies: patient.allergies,
      },
      history: history.map((h) => ({
        appointmentId: h.appointment_id, visitDate: h.visit_date, doctorName: h.doctor_name,
        chiefComplaint: h.chief_complaint, diagnosis: h.diagnosis,
      })),
    };
  });

// ---------------------------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------------------------
const invalid = (fields: Record<string, string>) => new AppError(400, 'invalid', 'Check the highlighted fields.', fields);

export interface ConsultationInput {
  chiefComplaint: string;
  notes?: string | undefined;
  vitals?: Partial<Vitals> | undefined;
  diagnoses: { icdCode: string; isPrimary: boolean }[];
  followUpDate?: string | undefined;
}

/** Consultation row + diagnoses in one transaction (upsert, then replace the diagnosis list). */
export const putConsultation = (auth: SessionClaims, appointmentId: string, input: ConsultationInput) =>
  withTenant(auth, async (c) => {
    await gate(c, auth, { appointmentId }, true);
    const codes = input.diagnoses.map((d) => d.icdCode);
    if (codes.length) {
      const known = new Set((await c.query<{ code: string }>(sql('consultations/icd_known'), [codes])).rows.map((r) => r.code));
      const missing = codes.filter((x) => !known.has(x));
      if (missing.length) throw invalid({ diagnoses: `Unknown ICD code: ${missing.join(', ')}` });
    }
    const v = input.vitals ?? {};
    const id = (
      await c.query<{ id: string }>(sql('consultations/upsert'), [
        auth.clinicId, appointmentId, input.chiefComplaint, input.notes ?? null,
        v.bpSystolic ?? null, v.bpDiastolic ?? null, v.pulse ?? null, v.temperatureC ?? null, v.weightKg ?? null, v.spo2 ?? null,
        input.followUpDate ?? null,
      ])
    ).rows[0]!.id;
    await c.query(sql('consultations/diagnoses_delete'), [id]);
    if (codes.length) await c.query(sql('consultations/diagnoses_insert'), [auth.clinicId, id, codes, input.diagnoses.map((d) => d.isPrimary)]);
    return (await consultationOf(c, appointmentId))!;
  });

export interface PrescriptionInput {
  advice?: string | undefined;
  items: { medicineId: string; dose: string; frequency: string; durationDays: number; timing: string; instructions?: string | undefined }[];
}

/** Replaces the prescription: upsert the header, delete the old lines, insert the new ones numbered 1..n. */
export const putPrescription = (auth: SessionClaims, consultationId: string, input: PrescriptionInput) =>
  withTenant(auth, async (c) => {
    await gate(c, auth, { consultationId }, true);
    const ids = input.items.map((i) => i.medicineId);
    if (ids.length) {
      const known = new Set((await c.query<{ id: string }>(sql('consultations/medicines_known'), [ids])).rows.map((r) => r.id));
      if (ids.some((x) => !known.has(x))) throw invalid({ items: 'One of the medicines is not in the catalog.' });
    }
    const rxId = (await c.query<{ id: string }>(sql('consultations/prescription_upsert'), [auth.clinicId, consultationId, input.advice ?? null])).rows[0]!.id;
    await c.query(sql('consultations/prescription_items_delete'), [rxId]);
    if (input.items.length) {
      await c.query(sql('consultations/prescription_items_insert'), [
        auth.clinicId, rxId, ids,
        input.items.map((i) => i.dose), input.items.map((i) => i.frequency), input.items.map((i) => i.durationDays),
        input.items.map((i) => i.timing), input.items.map((i) => i.instructions ?? null),
      ]);
    }
    return (await c.query<{ id: string; advice: string | null; items: PrescriptionItem[] }>(sql('consultations/prescription_get'), [consultationId])).rows[0]!;
  });

/** One lab order with the given tests, each priced at today's catalog price. */
export const createLabOrder = (auth: SessionClaims, consultationId: string, testIds: string[]) =>
  withTenant(auth, async (c) => {
    await gate(c, auth, { consultationId }, true);
    const order = (await c.query<{ id: string; status: string; ordered_at: string }>(sql('consultations/lab_order_create'), [auth.clinicId, consultationId])).rows[0]!;
    const added = (await c.query(sql('consultations/lab_order_items_insert'), [auth.clinicId, order.id, testIds])).rowCount ?? 0;
    // Unknown, inactive or other-clinic tests are absent from `added`; throwing rolls the empty order back too.
    if (added !== testIds.length) throw invalid({ labTestIds: 'One of the tests is unknown or no longer offered.' });
    const row = (await c.query<LabOrderRow>(sql('consultations/lab_orders_get'), [consultationId])).rows.find((r) => r.id === order.id)!;
    return { id: row.id, status: row.status, orderedAt: row.ordered_at, items: row.items } satisfies LabOrder;
  });

/** Completes the visit and issues the OPD invoice in one transaction. */
export const complete = (auth: SessionClaims, consultationId: string) =>
  withTenant(auth, async (c) => {
    const g = await gate(c, auth, { consultationId }, false);
    // The state machine (005) refuses anything but in_consultation → completed (409 invalid_transition),
    // which also makes a second "complete" a no-op error instead of a second invoice.
    await c.query(sql('appointments/set_status'), [g.appointment_id, 'completed']);
    const inv = (await c.query<{ id: string; invoice_no: string; total: string }>(sql('consultations/complete_invoice'), [g.appointment_id])).rows[0]!;
    return { invoiceId: inv.id, invoiceNo: inv.invoice_no, total: inv.total };
  });

// ---------------------------------------------------------------------------------------------
// Catalogs and the lab worklist
// ---------------------------------------------------------------------------------------------
/** The pattern is built in SQL as '%' || $1 || '%', so wildcards typed by the user are escaped here. */
const likeEscape = (q: string) => q.trim().replace(/[\\%_]/g, (m) => `\\${m}`);

export const searchIcd = (auth: SessionClaims, q: string) =>
  withTenant(auth, async (c) => (await c.query<{ code: string; title: string }>(sql('catalog/icd'), [likeEscape(q)])).rows);

export const searchMedicines = (auth: SessionClaims, q: string) =>
  withTenant(auth, async (c) =>
    (await c.query<{ id: string; generic_name: string; brand_name: string; form: string; strength: string }>(sql('catalog/medicines'), [likeEscape(q)])).rows.map(
      (m) => ({ id: m.id, genericName: m.generic_name, brandName: m.brand_name, form: m.form, strength: m.strength }),
    ),
  );

export const listLabTests = (auth: SessionClaims) =>
  withTenant(auth, async (c) =>
    (await c.query<{ id: string; code: string; name: string; price: string; sample_type: string | null; unit: string | null; reference_range: string | null; turnaround_hours: number | null }>(sql('catalog/lab_tests'))).rows.map(
      (t) => ({ id: t.id, code: t.code, name: t.name, price: t.price, sampleType: t.sample_type, unit: t.unit, referenceRange: t.reference_range, turnaroundHours: t.turnaround_hours }),
    ),
  );

interface WorkRow {
  id: string; status: string; ordered_at: string; appointment_id: string; patient_id: string; patient_name: string; mrn: string; doctor_name: string;
  items: (LabItem & { unit: string | null; referenceRange: string | null })[];
}
const toRow = (r: WorkRow) => ({
  id: r.id, status: r.status, orderedAt: r.ordered_at, appointmentId: r.appointment_id,
  patient: { id: r.patient_id, fullName: r.patient_name, mrn: r.mrn }, doctorName: r.doctor_name, items: r.items,
});

export const listLabOrders = (auth: SessionClaims, status?: string) =>
  withTenant(auth, async (c) => (await c.query<WorkRow>(sql('lab/list'), [status ?? null, null])).rows.map(toRow));

export const setLabResult = (auth: SessionClaims, orderId: string, testId: string, result: { resultValue: string; isAbnormal: boolean }) =>
  withTenant(auth, async (c) => {
    const order = (await c.query<{ status: string }>(sql('lab/order_lock'), [orderId])).rows[0];
    if (!order) throw notFound('Lab order');
    if (order.status === 'cancelled') throw new AppError(409, 'conflict', 'This lab order was cancelled.');
    if ((await c.query(sql('lab/set_result'), [orderId, testId, result.resultValue, result.isAbnormal])).rowCount === 0) throw notFound('Lab test');
    await c.query(sql('lab/advance_order'), [orderId]);
    return toRow((await c.query<WorkRow>(sql('lab/list'), [null, orderId])).rows[0]!);
  });
