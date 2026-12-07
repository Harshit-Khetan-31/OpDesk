// /api/v1/appointments. Contract: contracts/API.md "Appointments and queue".
import { Router } from 'express';
import { z } from 'zod';
import { id, IdParams, isoDate } from '../lib/schemas.js';
import { STAFF_ROLES } from '../lib/session.js';
import { authOf, requireAuth, requireRole } from '../middleware/auth.js';
import { validate, validated } from '../middleware/validate.js';
import * as appointments from '../services/appointments.service.js';

const staffOnly = requireRole(...STAFF_ROLES);
const staffOrPatient = requireRole(...STAFF_ROLES, 'patient');

const status = z.enum(appointments.APPOINTMENT_STATUSES, { message: 'Not an appointment status' });

/** `status=booked&status=checked_in` or `status=booked,checked_in`. */
const statusList = z
  .union([z.string(), z.array(z.string())])
  .transform((v) => (Array.isArray(v) ? v : [v]).flatMap((s) => s.split(',')).map((s) => s.trim()).filter(Boolean))
  .pipe(z.array(status).max(6));

const DayQuery = z.object({ date: isoDate.optional(), doctorId: id.optional(), status: statusList.optional() });

const NewBooking = z.object({
  patientId: id.optional(), // required for staff (checked in the service); patients may leave it out
  doctorId: id,
  slotStart: z.iso.datetime({ offset: true, message: 'Use an ISO time with offset, e.g. 2026-12-05T10:30:00+05:30' }),
  source: z.enum(appointments.BOOKING_SOURCES, { message: 'Source must be walk_in, phone or online' }),
  reason: z.string().trim().min(1).max(300).optional(),
});
const StatusBody = z.object({ status });

export function appointmentsRouter() {
  const r = Router();

  r.get('/appointments', requireAuth, staffOnly, validate({ query: DayQuery }), async (req, res) => {
    const q = validated<typeof DayQuery>(req, 'query');
    res.json({ items: await appointments.listAppointments(authOf(req), { date: q.date, doctorId: q.doctorId, statuses: q.status }) });
  });
  r.post('/appointments', requireAuth, staffOrPatient, validate({ body: NewBooking }), async (req, res) => {
    res.status(201).json(await appointments.bookAppointment(authOf(req), validated<typeof NewBooking>(req, 'body')));
  });
  r.post(
    '/appointments/:id/status',
    requireAuth, staffOnly,
    validate({ params: IdParams, body: StatusBody }),
    async (req, res) => {
      const { id: appointmentId } = validated<typeof IdParams>(req, 'params');
      res.json(await appointments.setStatus(authOf(req), appointmentId, validated<typeof StatusBody>(req, 'body').status));
    },
  );

  return r;
}
