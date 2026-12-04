// /api/v1/staff, /api/v1/departments, /api/v1/doctors. Contract: contracts/API.md "Staff and setup".
import { Router } from 'express';
import { z } from 'zod';
import { hhmm, id, IdParams, isoDate, email, money, password, personName, phone } from '../lib/schemas.js';
import { ADMIN_ROLES, STAFF_ROLES } from '../lib/session.js';
import { authOf, requireAuth, requireRole } from '../middleware/auth.js';
import { validate, validated } from '../middleware/validate.js';
import * as doctors from '../services/doctors.service.js';
import * as staff from '../services/staff.service.js';

// Each route names its own guards (requireAuth, then a role check) instead of router.use, so unknown
// /api/v1 paths still fall through to the 404 handler.
const staffOnly = requireRole(...STAFF_ROLES);
const adminOnly = requireRole(...ADMIN_ROLES);
const staffOrPatient = requireRole(...STAFF_ROLES, 'patient');

const StaffRole = z.enum(['admin', 'receptionist'], { message: 'Role must be admin or receptionist' });
const NewStaff = z.object({ fullName: personName(), email, role: StaffRole, phone: phone.optional(), password });
const StaffPatch = z
  .object({ role: StaffRole.optional(), isActive: z.boolean().optional() })
  .refine((p) => p.role !== undefined || p.isActive !== undefined, { message: 'Send role or isActive', path: ['role'] });

const NewDepartment = z.object({
  name: z.string().trim().min(2, 'Enter the department name').max(80),
  description: z.string().trim().max(500).optional(),
});

const slotMinutes = z.union([z.literal(10), z.literal(15), z.literal(20), z.literal(30)], {
  message: 'Slot length must be 10, 15, 20 or 30 minutes',
});
const experienceYears = z.number().int().min(0).max(60);
const regNo = z.string().trim().min(3, 'Enter the registration number').max(40);
const qualification = z.string().trim().min(2, 'Enter the qualification').max(120);
const roomLabel = z.string().trim().min(1).max(40);

const NewDoctor = z.object({
  fullName: personName(),
  email,
  password,
  phone: phone.optional(),
  departmentId: id,
  medicalRegNo: regNo,
  qualification,
  consultationFee: money,
  slotMinutes,
  roomLabel: roomLabel.optional(),
  experienceYears: experienceYears.optional(),
});
const DoctorPatch = z
  .object({
    fullName: personName().optional(),
    phone: phone.optional(),
    isActive: z.boolean().optional(),
    departmentId: id.optional(),
    qualification: qualification.optional(),
    consultationFee: money.optional(),
    slotMinutes: slotMinutes.optional(),
    roomLabel: roomLabel.optional(),
    experienceYears: experienceYears.optional(),
  })
  .refine((p) => Object.keys(p).length > 0, { message: 'Send at least one field to change', path: ['body'] });

const HHMM = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const Block = z
  .object({ weekday: z.number().int().min(0).max(6), startTime: hhmm, endTime: hhmm })
  // Compare only well-formed times ("HH:MM" strings sort like the times they name); a malformed time
  // already has its own message.
  .refine((b) => !HHMM.test(b.startTime) || !HHMM.test(b.endTime) || b.endTime > b.startTime, {
    message: 'End time must be after start time',
    path: ['endTime'],
  });
const Schedule = z.object({ blocks: z.array(Block).max(28, 'At most 28 blocks a week') });

const NewLeave = z.object({ leaveDate: isoDate, reason: z.string().trim().max(200).optional() });
const LeaveParams = z.object({ id, leaveId: id });
const DoctorsQuery = z.object({ departmentId: id.optional() });
const SlotsQuery = z.object({ date: isoDate });

export function setupRouter() {
  const r = Router();

  // ---- staff -------------------------------------------------------------------------------
  r.get('/staff', requireAuth, adminOnly, async (req, res) => {
    res.json({ items: await staff.listStaff(authOf(req)) });
  });
  r.post('/staff', requireAuth, adminOnly, validate({ body: NewStaff }), async (req, res) => {
    res.status(201).json(await staff.createStaff(authOf(req), validated<typeof NewStaff>(req, 'body')));
  });
  r.patch('/staff/:id', requireAuth, adminOnly, validate({ params: IdParams, body: StaffPatch }), async (req, res) => {
    const { id: staffId } = validated<typeof IdParams>(req, 'params');
    res.json(await staff.updateStaff(authOf(req), staffId, validated<typeof StaffPatch>(req, 'body')));
  });

  // ---- departments --------------------------------------------------------------------------
  r.get('/departments', requireAuth, staffOnly, async (req, res) => {
    res.json({ items: await doctors.listDepartments(authOf(req)) });
  });
  r.post('/departments', requireAuth, adminOnly, validate({ body: NewDepartment }), async (req, res) => {
    res.status(201).json(await doctors.createDepartment(authOf(req), validated<typeof NewDepartment>(req, 'body')));
  });

  // ---- doctors ------------------------------------------------------------------------------
  r.get('/doctors', requireAuth, staffOnly, validate({ query: DoctorsQuery }), async (req, res) => {
    const { departmentId } = validated<typeof DoctorsQuery>(req, 'query');
    res.json({ items: await doctors.listDoctors(authOf(req), departmentId) });
  });
  r.post('/doctors', requireAuth, adminOnly, validate({ body: NewDoctor }), async (req, res) => {
    res.status(201).json(await doctors.createDoctor(authOf(req), validated<typeof NewDoctor>(req, 'body')));
  });
  r.get('/doctors/:id', requireAuth, staffOnly, validate({ params: IdParams }), async (req, res) => {
    res.json(await doctors.getDoctor(authOf(req), validated<typeof IdParams>(req, 'params').id));
  });
  r.patch('/doctors/:id', requireAuth, adminOnly, validate({ params: IdParams, body: DoctorPatch }), async (req, res) => {
    const { id: doctorId } = validated<typeof IdParams>(req, 'params');
    res.json(await doctors.updateDoctor(authOf(req), doctorId, validated<typeof DoctorPatch>(req, 'body')));
  });
  r.put('/doctors/:id/schedule', requireAuth, adminOnly, validate({ params: IdParams, body: Schedule }), async (req, res) => {
    const { id: doctorId } = validated<typeof IdParams>(req, 'params');
    const { blocks } = validated<typeof Schedule>(req, 'body');
    res.json({ blocks: await doctors.replaceSchedule(authOf(req), doctorId, blocks) });
  });

  // ---- leaves -------------------------------------------------------------------------------
  r.get('/doctors/:id/leaves', requireAuth, staffOnly, validate({ params: IdParams }), async (req, res) => {
    res.json({ items: await doctors.listLeaves(authOf(req), validated<typeof IdParams>(req, 'params').id) });
  });
  r.post('/doctors/:id/leaves', requireAuth, adminOnly, validate({ params: IdParams, body: NewLeave }), async (req, res) => {
    const { id: doctorId } = validated<typeof IdParams>(req, 'params');
    res.status(201).json(await doctors.createLeave(authOf(req), doctorId, validated<typeof NewLeave>(req, 'body')));
  });
  r.delete('/doctors/:id/leaves/:leaveId', requireAuth, adminOnly, validate({ params: LeaveParams }), async (req, res) => {
    const p = validated<typeof LeaveParams>(req, 'params');
    await doctors.deleteLeave(authOf(req), p.id, p.leaveId);
    res.status(204).end();
  });

  // ---- slots (staff and patients) -----------------------------------------------------------
  r.get(
    '/doctors/:id/slots',
    requireAuth, staffOrPatient,
    validate({ params: IdParams, query: SlotsQuery }),
    async (req, res) => {
      const { id: doctorId } = validated<typeof IdParams>(req, 'params');
      res.json(await doctors.getSlots(authOf(req), doctorId, validated<typeof SlotsQuery>(req, 'query').date));
    },
  );

  return r;
}
