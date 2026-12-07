// Today's queue per doctor and call-next. SQL: db/queries/queue/*.sql. Contract: API.md "Appointments and queue".
import { sql } from '../db/sql.js';
import { withTenant } from '../db/tx.js';
import { AppError, notFound } from '../lib/errors.js';
import type { SessionClaims } from '../lib/session.js';
import { fetchOne } from './appointments.service.js';

export interface QueueDoctor {
  doctorId: string;
  name: string;
  room: string | null;
  nowServing: { appointmentId: string; tokenNo: number; patientName: string; since: string } | null;
  waiting: { appointmentId: string; tokenNo: number; patientName: string; checkedInAt: string }[];
  bookedCount: number;
  completedCount: number;
  avgWaitMinutes: number | null;
}
interface Row {
  doctor_id: string;
  name: string;
  room: string | null;
  now_serving: QueueDoctor['nowServing'];
  waiting: QueueDoctor['waiting'];
  booked_count: number;
  completed_count: number;
  avg_wait_minutes: number | null;
}

export const getToday = (auth: SessionClaims, doctorId?: string) =>
  withTenant(auth, async (c) =>
    (await c.query<Row>(sql('queue/today'), [doctorId ?? null])).rows.map(
      (r): QueueDoctor => ({
        doctorId: r.doctor_id,
        name: r.name,
        room: r.room,
        nowServing: r.now_serving,
        waiting: r.waiting,
        bookedCount: r.booked_count,
        completedCount: r.completed_count,
        avgWaitMinutes: r.avg_wait_minutes,
      }),
    ),
  );

/**
 * Calls the next checked-in patient of one doctor in. One transaction:
 *   1. lock the doctor row (serializes call-next, and bookings, for this doctor),
 *   2. refuse if that doctor already has someone in consultation,
 *   3. pick the lowest checked-in token today with FOR UPDATE SKIP LOCKED (see queue/next_waiting.sql),
 *   4. move it to in_consultation through the state machine function (005).
 */
export const callNext = (auth: SessionClaims, doctorId: string) =>
  withTenant(auth, async (c) => {
    // A doctor calls only its own queue; for them another doctor's queue does not exist.
    if (auth.role === 'doctor' && doctorId !== auth.userId) throw notFound('Doctor');
    if ((await c.query(sql('queue/lock_doctor'), [doctorId])).rowCount === 0) throw notFound('Doctor');
    if ((await c.query(sql('queue/serving'), [doctorId])).rowCount !== 0) {
      throw new AppError(409, 'already_serving', 'This doctor already has a patient in consultation. Complete that visit first.');
    }
    const next = (await c.query<{ id: string }>(sql('queue/next_waiting'), [doctorId])).rows[0];
    if (!next) throw new AppError(409, 'queue_empty', 'Nobody is checked in for this doctor.');
    await c.query(sql('appointments/set_status'), [next.id, 'in_consultation']);
    return fetchOne(c, next.id);
  });
