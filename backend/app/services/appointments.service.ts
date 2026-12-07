// Appointments: day list, booking, status changes.
// SQL: db/queries/appointments/*.sql over book_appointment() / set_appointment_status() (005).
// Contract: API.md "Appointments and queue".
import type pg from 'pg';
import { sql } from '../db/sql.js';
import { withTenant } from '../db/tx.js';
import { AppError, notFound } from '../lib/errors.js';
import type { SessionClaims } from '../lib/session.js';

export const APPOINTMENT_STATUSES = [
  'booked',
  'checked_in',
  'in_consultation',
  'completed',
  'cancelled',
  'no_show',
] as const;
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];
export const BOOKING_SOURCES = ['walk_in', 'phone', 'online'] as const;
export type BookingSource = (typeof BOOKING_SOURCES)[number];

export interface Appointment {
  id: string;
  patient: { id: string; fullName: string; mrn: string };
  doctor: { id: string; fullName: string; room: string | null };
  slotStart: Date;
  slotEnd: Date;
  visitDate: string;
  tokenNo: number;
  status: AppointmentStatus;
  source: BookingSource;
  reason: string | null;
  checkedInAt: Date | null;
  calledAt: Date | null;
  completedAt: Date | null;
  cancelledAt: Date | null;
}
interface Row {
  id: string;
  patient_id: string;
  patient_name: string;
  mrn: string;
  doctor_id: string;
  doctor_name: string;
  room_label: string | null;
  slot_start: Date;
  slot_end: Date;
  visit_date: string;
  token_no: number;
  status: AppointmentStatus;
  source: BookingSource;
  reason: string | null;
  checked_in_at: Date | null;
  called_at: Date | null;
  completed_at: Date | null;
  cancelled_at: Date | null;
}
const toAppointment = (r: Row): Appointment => ({
  id: r.id,
  patient: { id: r.patient_id, fullName: r.patient_name, mrn: r.mrn },
  doctor: { id: r.doctor_id, fullName: r.doctor_name, room: r.room_label },
  slotStart: r.slot_start,
  slotEnd: r.slot_end,
  visitDate: r.visit_date,
  tokenNo: r.token_no,
  status: r.status,
  source: r.source,
  reason: r.reason,
  checkedInAt: r.checked_in_at,
  calledAt: r.called_at,
  completedAt: r.completed_at,
  cancelledAt: r.cancelled_at,
});

export async function fetchOne(c: pg.PoolClient, id: string): Promise<Appointment> {
  const row = (await c.query<Row>(sql('appointments/list'), [null, null, null, id])).rows[0];
  if (!row) throw notFound('Appointment');
  return toAppointment(row);
}

export interface DayFilter {
  date?: string | undefined;
  doctorId?: string | undefined;
  statuses?: AppointmentStatus[] | undefined;
}
export const listAppointments = (auth: SessionClaims, f: DayFilter) =>
  withTenant(auth, async (c) =>
    (
      await c.query<Row>(sql('appointments/list'), [
        f.date ?? null,
        f.doctorId ?? null,
        f.statuses?.length ? f.statuses : null,
        null,
      ])
    ).rows.map(toAppointment),
  );

export interface Booking {
  patientId?: string | undefined;
  doctorId: string;
  slotStart: string;
  source: BookingSource;
  reason?: string | undefined;
}

const forbidden = (message: string) => new AppError(403, 'forbidden', message);

/**
 * Staff book for any patient of the clinic. A patient session books only for the patient record linked to
 * its login (patients.user_id), and always as an online booking.
 */
export const bookAppointment = (auth: SessionClaims, b: Booking) =>
  withTenant(auth, async (c) => {
    let patientId = b.patientId;
    let source = b.source;
    if (auth.role === 'patient') {
      const own = (await c.query<{ id: string }>(sql('appointments/own_patient'), [auth.userId])).rows[0]?.id;
      if (!own) throw forbidden('This login is not linked to a patient record.');
      if (patientId !== undefined && patientId !== own) throw forbidden('You can only book for yourself.');
      patientId = own;
      source = 'online';
    }
    if (patientId === undefined) {
      throw new AppError(400, 'invalid', 'Check the highlighted fields.', { patientId: 'Choose a patient' });
    }
    const id = (
      await c.query<{ id: string }>(sql('appointments/book'), [patientId, b.doctorId, b.slotStart, source, b.reason ?? null])
    ).rows[0]!.id;
    return fetchOne(c, id);
  });

/** A doctor moves only its own appointments; for them another doctor's appointment does not exist (404). */
export const setStatus = (auth: SessionClaims, id: string, status: AppointmentStatus) =>
  withTenant(auth, async (c) => {
    if (auth.role === 'doctor') {
      const owner = (await c.query<{ doctor_id: string }>(sql('appointments/doctor_of'), [id])).rows[0]?.doctor_id;
      if (owner !== auth.userId) throw notFound('Appointment');
    }
    await c.query(sql('appointments/set_status'), [id, status]);
    return fetchOne(c, id);
  });
