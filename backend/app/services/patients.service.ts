// Patients: search, register, profile, edit, timeline.
// SQL: db/queries/patients/*.sql and search_patients() (migration 008). Contract: API.md "Patients".
import type pg from 'pg';
import { sql } from '../db/sql.js';
import { withTenant } from '../db/tx.js';
import { AppError, notFound } from '../lib/errors.js';
import type { SessionClaims } from '../lib/session.js';

// ---------------------------------------------------------------------------------------------
// Opaque keyset cursors: base64url JSON of the last row's sort key. The client only echoes them back.
// ---------------------------------------------------------------------------------------------
const badCursor = () => new AppError(400, 'invalid', 'Check the highlighted fields.', { cursor: 'Not a valid cursor' });
const encodeCursor = (v: Record<string, string>) => Buffer.from(JSON.stringify(v)).toString('base64url');

function decodeCursor<K extends string>(cursor: string | undefined, keys: readonly K[]): Record<K, string> | null {
  if (cursor === undefined) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    throw badCursor();
  }
  if (typeof parsed !== 'object' || parsed === null) throw badCursor();
  const out = {} as Record<K, string>;
  for (const k of keys) {
    const v = (parsed as Record<string, unknown>)[k];
    if (typeof v !== 'string' || v.length === 0 || v.length > 64) throw badCursor();
    out[k] = v;
  }
  return out;
}
const ID = /^[1-9][0-9]{0,17}$/;
const SCORE = /^(0|1|0?\.[0-9]+|[0-9](\.[0-9]+)?(e-?[0-9]+)?)$/;

// ---------------------------------------------------------------------------------------------
// Search / list
// ---------------------------------------------------------------------------------------------
export interface PatientListItem {
  id: string;
  mrn: string;
  fullName: string;
  gender: string;
  dateOfBirth: string;
  phone: string;
  city: string | null;
  match: 'mrn' | 'phone' | 'name' | 'similar' | null;
}
interface ListRow {
  id: string;
  mrn: string;
  full_name: string;
  gender: string;
  date_of_birth: string;
  phone: string;
  city: string | null;
  match: PatientListItem['match'];
  score: string | null;
}

export async function searchPatients(
  auth: SessionClaims,
  q: string,
  limit: number,
  cursor: string | undefined,
): Promise<{ items: PatientListItem[]; nextCursor: string | null }> {
  const term = q.trim();
  return withTenant(auth, async (c) => {
    let rows: ListRow[];
    if (term === '') {
      const after = decodeCursor(cursor, ['i'] as const);
      if (after && !ID.test(after.i)) throw badCursor();
      rows = (await c.query<ListRow>(sql('patients/list'), [after?.i ?? null, limit + 1])).rows;
    } else {
      const after = decodeCursor(cursor, ['s', 'i'] as const);
      if (after && (!ID.test(after.i) || !SCORE.test(after.s))) throw badCursor();
      rows = (await c.query<ListRow>(sql('patients/search'), [term, limit + 1, after?.s ?? null, after?.i ?? null]))
        .rows;
    }
    const more = rows.length > limit;
    const page = more ? rows.slice(0, limit) : rows;
    const last = page.at(-1);
    let nextCursor: string | null = null;
    if (more && last) nextCursor = encodeCursor(term === '' ? { i: last.id } : { s: last.score!, i: last.id });
    return {
      items: page.map((r) => ({
        id: r.id,
        mrn: r.mrn,
        fullName: r.full_name,
        gender: r.gender,
        dateOfBirth: r.date_of_birth,
        phone: r.phone,
        city: r.city,
        match: r.match,
      })),
      nextCursor,
    };
  });
}

// ---------------------------------------------------------------------------------------------
// Profile
// ---------------------------------------------------------------------------------------------
export interface Allergy {
  allergen: string;
  severity: 'mild' | 'moderate' | 'severe';
  notes?: string | null | undefined;
}
export interface Patient {
  id: string;
  mrn: string;
  fullName: string;
  gender: string;
  dateOfBirth: string;
  phone: string;
  email: string | null;
  addressLine: string | null;
  city: string | null;
  pincode: string | null;
  bloodGroup: string | null;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
  createdAt: Date;
  allergies: { allergen: string; severity: string; notes: string | null }[];
  summary: { visits: number; lastVisit: string | null; totalBilled: string; outstanding: string };
}
interface PatientRow {
  id: string;
  mrn: string;
  full_name: string;
  gender: string;
  date_of_birth: string;
  phone: string;
  email: string | null;
  address_line: string | null;
  city: string | null;
  pincode: string | null;
  blood_group: string | null;
  emergency_contact_name: string | null;
  emergency_contact_phone: string | null;
  created_at: Date;
  allergies: Patient['allergies'];
  visits: number;
  last_visit: string | null;
  total_billed: string;
  outstanding: string;
}

async function fetchPatient(c: pg.PoolClient, id: string): Promise<Patient> {
  const r = (await c.query<PatientRow>(sql('patients/get'), [id])).rows[0];
  if (!r) throw notFound('Patient');
  return {
    id: r.id,
    mrn: r.mrn,
    fullName: r.full_name,
    gender: r.gender,
    dateOfBirth: r.date_of_birth,
    phone: r.phone,
    email: r.email,
    addressLine: r.address_line,
    city: r.city,
    pincode: r.pincode,
    bloodGroup: r.blood_group,
    emergencyContactName: r.emergency_contact_name,
    emergencyContactPhone: r.emergency_contact_phone,
    createdAt: r.created_at,
    allergies: r.allergies,
    summary: { visits: r.visits, lastVisit: r.last_visit, totalBilled: r.total_billed, outstanding: r.outstanding },
  };
}

export const getPatient = (auth: SessionClaims, id: string) => withTenant(auth, (c) => fetchPatient(c, id));

// ---------------------------------------------------------------------------------------------
// Register / edit
// ---------------------------------------------------------------------------------------------
/** The editable columns. Optional text columns are null when not set. */
interface PatientFields {
  fullName: string;
  gender: string;
  dateOfBirth: string;
  phone: string;
  email: string | null;
  addressLine: string | null;
  city: string | null;
  pincode: string | null;
  bloodGroup: string | null;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
}
export type NewPatient = Partial<Omit<PatientFields, 'fullName' | 'gender' | 'dateOfBirth' | 'phone'>> &
  Pick<PatientFields, 'fullName' | 'gender' | 'dateOfBirth' | 'phone'> & { allergies?: Allergy[] | undefined };
export type PatientPatch = { [K in keyof PatientFields]?: PatientFields[K] | undefined } & {
  allergies?: Allergy[] | undefined;
};

const fieldParams = (f: PatientFields) => [
  f.fullName,
  f.gender,
  f.dateOfBirth,
  f.phone,
  f.email,
  f.addressLine,
  f.city,
  f.pincode,
  f.bloodGroup,
  f.emergencyContactName,
  f.emergencyContactPhone,
];

async function replaceAllergies(c: pg.PoolClient, clinicId: string, patientId: string, list: Allergy[]) {
  await c.query(sql('patients/allergies_delete'), [patientId]);
  if (list.length === 0) return;
  await c.query(sql('patients/allergies_insert'), [
    clinicId,
    patientId,
    list.map((a) => a.allergen),
    list.map((a) => a.severity),
    list.map((a) => a.notes ?? null),
  ]);
}

/** Patient row and allergy rows in one transaction: a bad allergy rolls back the registration (and its MRN). */
export const createPatient = (auth: SessionClaims, input: NewPatient) =>
  withTenant(auth, async (c) => {
    const fields: PatientFields = {
      fullName: input.fullName,
      gender: input.gender,
      dateOfBirth: input.dateOfBirth,
      phone: input.phone,
      email: input.email ?? null,
      addressLine: input.addressLine ?? null,
      city: input.city ?? null,
      pincode: input.pincode ?? null,
      bloodGroup: input.bloodGroup ?? null,
      emergencyContactName: input.emergencyContactName ?? null,
      emergencyContactPhone: input.emergencyContactPhone ?? null,
    };
    const id = (await c.query<{ id: string }>(sql('patients/create'), [auth.clinicId, ...fieldParams(fields)])).rows[0]!
      .id;
    if (input.allergies?.length) await replaceAllergies(c, auth.clinicId, id, input.allergies);
    return fetchPatient(c, id);
  });

interface LockedRow {
  full_name: string;
  gender: string;
  date_of_birth: string;
  phone: string;
  email: string | null;
  address_line: string | null;
  city: string | null;
  pincode: string | null;
  blood_group: string | null;
  emergency_contact_name: string | null;
  emergency_contact_phone: string | null;
}

/** Read-modify-write under a row lock: absent fields keep their value, null clears an optional field. */
export const updatePatient = (auth: SessionClaims, id: string, patch: PatientPatch) =>
  withTenant(auth, async (c) => {
    const cur = (await c.query<LockedRow>(sql('patients/lock'), [id])).rows[0];
    if (!cur) throw notFound('Patient');
    const pick = <T>(v: T | undefined, old: T): T => (v === undefined ? old : v);
    const merged: PatientFields = {
      fullName: pick(patch.fullName, cur.full_name),
      gender: pick(patch.gender, cur.gender),
      dateOfBirth: pick(patch.dateOfBirth, cur.date_of_birth),
      phone: pick(patch.phone, cur.phone),
      email: pick(patch.email, cur.email),
      addressLine: pick(patch.addressLine, cur.address_line),
      city: pick(patch.city, cur.city),
      pincode: pick(patch.pincode, cur.pincode),
      bloodGroup: pick(patch.bloodGroup, cur.blood_group),
      emergencyContactName: pick(patch.emergencyContactName, cur.emergency_contact_name),
      emergencyContactPhone: pick(patch.emergencyContactPhone, cur.emergency_contact_phone),
    };
    await c.query(sql('patients/update'), [id, ...fieldParams(merged)]);
    if (patch.allergies !== undefined) await replaceAllergies(c, auth.clinicId, id, patch.allergies);
    return fetchPatient(c, id);
  });

// ---------------------------------------------------------------------------------------------
// Timeline
// ---------------------------------------------------------------------------------------------
export interface TimelineEntry {
  kind: 'appointment' | 'prescription' | 'lab_order' | 'invoice' | 'admission';
  id: string;
  at: Date;
  title: string;
  status: string | null;
  detail: Record<string, unknown>;
}
interface TimelineRow extends TimelineEntry {
  at_key: string;
}
/** timestamptz text as Postgres prints it, e.g. 2026-12-04 10:00:00.123456+05:30 */
const AT = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d{1,6})?[+-]\d{2}(:\d{2})?$/;
const KINDS = new Set(['appointment', 'prescription', 'lab_order', 'invoice', 'admission']);

export const getTimeline = (auth: SessionClaims, id: string, limit: number, cursor: string | undefined) =>
  withTenant(auth, async (c) => {
    const after = decodeCursor(cursor, ['a', 'k', 'i'] as const);
    if (after && (!ID.test(after.i) || !KINDS.has(after.k) || !AT.test(after.a))) throw badCursor();
    if ((await c.query(sql('patients/exists'), [id])).rowCount === 0) throw notFound('Patient');
    const rows = (
      await c.query<TimelineRow>(sql('patients/timeline'), [id, limit + 1, after?.a ?? null, after?.k ?? null, after?.i ?? null])
    ).rows;
    const more = rows.length > limit;
    const page = more ? rows.slice(0, limit) : rows;
    const last = page.at(-1);
    return {
      items: page.map(({ kind, id: entryId, at, title, status, detail }) => ({ kind, id: entryId, at, title, status, detail })),
      nextCursor: more && last ? encodeCursor({ a: last.at_key, k: last.kind, i: last.id }) : null,
    };
  });
