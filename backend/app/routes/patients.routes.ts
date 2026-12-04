// /api/v1/patients. Contract: contracts/API.md "Patients".
// Request bodies here hold patient data: they are never logged (backend/CLAUDE.md).
import { Router } from 'express';
import { z } from 'zod';
import { email, IdParams, isoDate, personName, phone } from '../lib/schemas.js';
import { STAFF_ROLES } from '../lib/session.js';
import { authOf, requireAuth, requireRole } from '../middleware/auth.js';
import { validate, validated } from '../middleware/validate.js';
import * as patients from '../services/patients.service.js';

const staffOnly = requireRole(...STAFF_ROLES);
const deskOnly = requireRole('owner', 'admin', 'receptionist'); // doctors read patients, they do not edit them

const gender = z.enum(['female', 'male', 'other', 'undisclosed'], { message: 'Choose a gender' });
const bloodGroup = z.enum(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'], { message: 'Not a blood group' });
const pincode = z.string().trim().regex(/^[1-9][0-9]{5}$/, 'Enter a 6-digit pincode');
const text = (max: number) => z.string().trim().min(1).max(max);

/** Not before 1900. "Not in the future" is left to patients_dob_chk (current_date on the server), which
 *  becomes 400 invalid, so the API and the database cannot disagree about what "today" is. */
const dateOfBirth = isoDate.refine((d) => d >= '1900-01-01', 'Date of birth is too early');

const Allergy = z.object({
  allergen: z.string().trim().min(1, 'Enter the allergen').max(80),
  severity: z.enum(['mild', 'moderate', 'severe'], { message: 'Severity must be mild, moderate or severe' }),
  notes: z.string().trim().max(200).nullish(),
});
const Allergies = z
  .array(Allergy)
  .max(20, 'At most 20 allergies')
  .refine((list) => new Set(list.map((a) => a.allergen.toLowerCase())).size === list.length, 'Each allergen only once');

const NewPatient = z.object({
  fullName: personName(),
  gender,
  dateOfBirth,
  phone,
  email: email.optional(),
  addressLine: text(200).optional(),
  city: text(120).optional(),
  pincode: pincode.optional(),
  bloodGroup: bloodGroup.optional(),
  emergencyContactName: personName('emergency contact name').optional(),
  emergencyContactPhone: phone.optional(),
  allergies: Allergies.optional(),
});
// Required fields may be changed but not cleared; optional ones may be set to null to clear them.
const PatientPatch = z
  .object({
    fullName: personName().optional(),
    gender: gender.optional(),
    dateOfBirth: dateOfBirth.optional(),
    phone: phone.optional(),
    email: email.nullable().optional(),
    addressLine: text(200).nullable().optional(),
    city: text(120).nullable().optional(),
    pincode: pincode.nullable().optional(),
    bloodGroup: bloodGroup.nullable().optional(),
    emergencyContactName: personName('emergency contact name').nullable().optional(),
    emergencyContactPhone: phone.nullable().optional(),
    allergies: Allergies.optional(),
  })
  .strict()
  .refine((p) => Object.keys(p).length > 0, { message: 'Send at least one field to change', path: ['body'] });

const limit = z.coerce.number().int().min(1).max(50).default(25);
const cursor = z.string().max(400).optional();
const SearchQuery = z.object({ q: z.string().max(120).default(''), limit, cursor });
const PageQuery = z.object({ limit, cursor });

export function patientsRouter() {
  const r = Router();

  r.get('/patients', requireAuth, staffOnly, validate({ query: SearchQuery }), async (req, res) => {
    const { q, limit: n, cursor: after } = validated<typeof SearchQuery>(req, 'query');
    res.json(await patients.searchPatients(authOf(req), q, n, after));
  });
  r.post('/patients', requireAuth, deskOnly, validate({ body: NewPatient }), async (req, res) => {
    res.status(201).json(await patients.createPatient(authOf(req), validated<typeof NewPatient>(req, 'body')));
  });
  r.get('/patients/:id', requireAuth, staffOnly, validate({ params: IdParams }), async (req, res) => {
    res.json(await patients.getPatient(authOf(req), validated<typeof IdParams>(req, 'params').id));
  });
  r.patch('/patients/:id', requireAuth, deskOnly, validate({ params: IdParams, body: PatientPatch }), async (req, res) => {
    const { id } = validated<typeof IdParams>(req, 'params');
    res.json(await patients.updatePatient(authOf(req), id, validated<typeof PatientPatch>(req, 'body')));
  });
  r.get('/patients/:id/timeline', requireAuth, staffOnly, validate({ params: IdParams, query: PageQuery }), async (req, res) => {
    const { id } = validated<typeof IdParams>(req, 'params');
    const { limit: n, cursor: after } = validated<typeof PageQuery>(req, 'query');
    res.json(await patients.getTimeline(authOf(req), id, n, after));
  });

  return r;
}
