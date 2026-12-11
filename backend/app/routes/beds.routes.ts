// /api/v1/wards and /api/v1/admissions. Contract: contracts/API.md "Beds and admissions".
import { Router } from 'express';
import { z } from 'zod';
import { id, IdParams } from '../lib/schemas.js';
import { STAFF_ROLES } from '../lib/session.js';
import { authOf, requireAuth, requireRole } from '../middleware/auth.js';
import { validate, validated } from '../middleware/validate.js';
import * as beds from '../services/beds.service.js';

const staffOnly = requireRole(...STAFF_ROLES);
// Discharge issues a bill, so it stays with the front desk (like the billing routes).
const deskOnly = requireRole('owner', 'admin', 'receptionist');

const NewAdmission = z.object({
  patientId: id,
  bedId: id,
  admittingDoctorId: id,
  reason: z.string().trim().min(1).max(300).optional(),
});

export function bedsRouter() {
  const r = Router();

  r.get('/wards', requireAuth, staffOnly, async (req, res) => {
    res.json(await beds.wardMap(authOf(req)));
  });
  r.post('/admissions', requireAuth, staffOnly, validate({ body: NewAdmission }), async (req, res) => {
    res.status(201).json(await beds.admit(authOf(req), validated<typeof NewAdmission>(req, 'body')));
  });
  r.post('/admissions/:id/discharge', requireAuth, deskOnly, validate({ params: IdParams }), async (req, res) => {
    res.json(await beds.discharge(authOf(req), validated<typeof IdParams>(req, 'params').id));
  });

  return r;
}
