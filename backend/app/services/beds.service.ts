// Ward map, admit, discharge. SQL: db/queries/beds/*.sql. Contract: API.md "Beds and admissions".
// The bed rules live in the database: partial unique indexes on open admissions decide double admissions,
// and discharge_patient() (005) discharges and bills in one step.
import type pg from 'pg';
import { sql } from '../db/sql.js';
import { withTenant } from '../db/tx.js';
import { AppError, notFound } from '../lib/errors.js';
import type { SessionClaims } from '../lib/session.js';

export interface Admission {
  id: string;
  patient: { id: string; fullName: string; mrn: string };
  bedId: string;
  bedCode: string;
  wardName: string;
  admittingDoctor: { id: string; fullName: string };
  admittedAt: string;
  reason: string | null;
  daysSoFar: number;
}
export interface Bed { id: string; bedCode: string; admission: Admission | null }
export interface Ward {
  id: string; name: string; wardType: string; dailyRate: string;
  beds: Bed[]; total: number; occupied: number; free: number;
}

interface MapRow {
  ward_id: string; ward_name: string; ward_type: string; daily_rate: string;
  bed_id: string | null; bed_code: string | null;
  admission_id: string | null; admitted_at: string | null; reason: string | null;
  patient_id: string | null; patient_name: string | null; mrn: string | null;
  doctor_id: string | null; doctor_name: string | null; days_so_far: number | null;
}

export const wardMap = (auth: SessionClaims) =>
  withTenant(auth, async (c) => {
    const rows = (await c.query<MapRow>(sql('beds/ward_map'))).rows;
    const wards = new Map<string, Ward>();
    for (const r of rows) {
      let w = wards.get(r.ward_id);
      if (!w) {
        w = { id: r.ward_id, name: r.ward_name, wardType: r.ward_type, dailyRate: r.daily_rate, beds: [], total: 0, occupied: 0, free: 0 };
        wards.set(r.ward_id, w);
      }
      if (!r.bed_id) continue; // a ward with no active beds
      const admission: Admission | null = r.admission_id
        ? {
            id: r.admission_id,
            patient: { id: r.patient_id!, fullName: r.patient_name!, mrn: r.mrn! },
            bedId: r.bed_id, bedCode: r.bed_code!, wardName: r.ward_name,
            admittingDoctor: { id: r.doctor_id!, fullName: r.doctor_name! },
            admittedAt: r.admitted_at!, reason: r.reason, daysSoFar: r.days_so_far!,
          }
        : null;
      w.beds.push({ id: r.bed_id, bedCode: r.bed_code!, admission });
      w.total += 1;
      if (admission) w.occupied += 1;
      else w.free += 1;
    }
    return { items: [...wards.values()] };
  });

interface AdmissionRow {
  id: string; admitted_at: string; reason: string | null;
  patient_id: string; patient_name: string; mrn: string;
  bed_id: string; bed_code: string; ward_name: string;
  doctor_id: string; doctor_name: string; days_so_far: number;
}

async function fetchAdmission(c: pg.PoolClient, id: string): Promise<Admission> {
  const r = (await c.query<AdmissionRow>(sql('beds/get_admission'), [id])).rows[0];
  if (!r) throw notFound('Admission');
  return {
    id: r.id,
    patient: { id: r.patient_id, fullName: r.patient_name, mrn: r.mrn },
    bedId: r.bed_id, bedCode: r.bed_code, wardName: r.ward_name,
    admittingDoctor: { id: r.doctor_id, fullName: r.doctor_name },
    admittedAt: r.admitted_at, reason: r.reason, daysSoFar: r.days_so_far,
  };
}

export interface NewAdmission { patientId: string; bedId: string; admittingDoctorId: string; reason?: string | undefined }

export const admit = (auth: SessionClaims, a: NewAdmission) =>
  withTenant(auth, async (c) => {
    const bed = (await c.query<{ id: string; is_active: boolean }>(sql('beds/lock_bed'), [a.bedId])).rows[0];
    if (!bed) throw notFound('Bed');
    if (!bed.is_active) throw new AppError(409, 'bed_inactive', 'That bed is not in use.');
    // Occupied bed / patient already admitted → 23505 on the partial unique indexes → bed_occupied / patient_admitted.
    // Another clinic's patient or doctor → 23503 on the composite foreign keys → 404.
    const { id } = (await c.query<{ id: string }>(sql('beds/admit'), [auth.clinicId, a.patientId, a.bedId, a.admittingDoctorId, a.reason ?? null])).rows[0]!;
    return fetchAdmission(c, id);
  });

export const discharge = (auth: SessionClaims, admissionId: string) =>
  withTenant(auth, async (c) => {
    const inv = (await c.query<{ invoice_id: string; invoice_no: string; total: string }>(sql('beds/discharge'), [admissionId])).rows[0]!;
    const days = (await c.query<{ days: number }>(sql('beds/billed_days'), [inv.invoice_id])).rows[0]!.days;
    return { invoiceId: inv.invoice_id, invoiceNo: inv.invoice_no, days, total: inv.total };
  });
