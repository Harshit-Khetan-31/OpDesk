// Migration 001 (core and tenancy tables): constraints, gap-free MRN, composite FKs, exclusion constraint,
// and Row-Level Security. Data is written and read as opdesk_app, the role the API uses.
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appClient, createClinic, inClinic, ownerClient, pgError } from '../helpers/db.js';

let owner: pg.Client;
let app: pg.Client;
let clinicA: string;
let clinicB: string;

const patient = (overrides: Record<string, unknown> = {}) => ({
  full_name: 'Asha Kulkarni',
  gender: 'female',
  date_of_birth: '1992-04-18',
  phone: '9822012345',
  mrn: null as string | null,
  ...overrides,
});

async function insertPatient(c: pg.ClientBase, p: ReturnType<typeof patient>, clinicId: string) {
  const { rows } = await c.query<{ id: string; mrn: string; clinic_id: string }>(
    `insert into patients (clinic_id, full_name, gender, date_of_birth, phone, mrn)
     values ($1, $2, $3, $4, $5, $6) returning id, mrn, clinic_id`,
    [clinicId, p.full_name, p.gender, p.date_of_birth, p.phone, p.mrn],
  );
  return rows[0]!;
}

beforeAll(async () => {
  owner = await ownerClient();
  app = await appClient();
  clinicA = await createClinic(owner, `core-a-${Date.now()}`);
  clinicB = await createClinic(owner, `core-b-${Date.now()}`);
});

afterAll(async () => {
  await app.end();
  await owner.end();
});

describe('patients: constraints and MRN', () => {
  it('assigns gap-free MRNs per clinic, starting at OPD-000001 in each clinic', async () => {
    const a1 = await inClinic(app, clinicA, () => insertPatient(app, patient(), clinicA));
    const a2 = await inClinic(app, clinicA, () => insertPatient(app, patient({ full_name: 'Imran Shaikh', phone: '9765432100' }), clinicA));
    const b1 = await inClinic(app, clinicB, () => insertPatient(app, patient({ full_name: 'Meera Joshi' }), clinicB));
    expect([a1.mrn, a2.mrn]).toEqual(['OPD-000001', 'OPD-000002']);
    // The same MRN in another clinic is allowed: uniqueness is (clinic_id, mrn).
    expect(b1.mrn).toBe('OPD-000001');
  });

  it('rejects a duplicate MRN inside the same clinic', async () => {
    const err = await pgError(
      inClinic(app, clinicA, () => insertPatient(app, patient({ mrn: 'OPD-000001', full_name: 'Copy Cat' }), clinicA)),
    );
    expect(err.code).toBe('23505');
    expect(err.constraint).toBe('patients_clinic_mrn_uniq');
  });

  it('rejects a phone number that is not a 10-digit Indian mobile', async () => {
    for (const phone of ['12345', '5822012345', '98220123456', '98220-1234']) {
      const err = await pgError(inClinic(app, clinicA, () => insertPatient(app, patient({ phone }), clinicA)));
      expect(err.code).toBe('23514');
      expect(err.constraint).toBe('patients_phone_chk');
    }
  });

  it('rejects a date of birth in the future', async () => {
    const err = await pgError(
      inClinic(app, clinicA, () => insertPatient(app, patient({ date_of_birth: '2999-01-01' }), clinicA)),
    );
    expect(err.constraint).toBe('patients_dob_chk');
  });
});

describe('Row-Level Security', () => {
  it('shows only the current clinic’s rows', async () => {
    const seenByA = await inClinic(app, clinicA, async () => {
      const { rows } = await app.query<{ clinic_id: string }>('select distinct clinic_id::text from patients');
      return rows.map((r) => r.clinic_id);
    });
    expect(seenByA).toEqual([clinicA]);

    // Asking for clinic B's rows explicitly still returns nothing.
    const bRowsFromA = await inClinic(app, clinicA, async () => {
      const { rows } = await app.query('select * from patients where clinic_id = $1', [clinicB]);
      return rows.length;
    });
    expect(bRowsFromA).toBe(0);
  });

  it('blocks writing a row into another clinic (WITH CHECK)', async () => {
    const err = await pgError(inClinic(app, clinicA, () => insertPatient(app, patient(), clinicB)));
    expect(err.code).toBe('42501');
    expect(err.message).toMatch(/row-level security/);
  });

  it('shows nothing (and does not error) with no tenant context, including after a SET LOCAL ended', async () => {
    const { rows } = await app.query('select count(*)::int as n from patients');
    expect(rows[0].n).toBe(0);
  });

  it('cannot update another clinic’s rows', async () => {
    const updated = await inClinic(app, clinicA, async () => {
      const r = await app.query("update patients set city = 'Hacked' where clinic_id = $1", [clinicB]);
      return r.rowCount;
    });
    expect(updated).toBe(0);
  });

  it('gives the app role no DELETE on patients and no INSERT on clinics', async () => {
    const del = await pgError(inClinic(app, clinicA, () => app.query('delete from patients')));
    expect(del.code).toBe('42501');
    const ins = await pgError(
      inClinic(app, clinicA, () => app.query("insert into clinics (name, slug, city, state) values ('X', 'xx-x', 'P', 'M')")),
    );
    expect(ins.code).toBe('42501');
  });
});

describe('staff tables', () => {
  async function makeDoctor(clinicId: string, departmentClinicId: string, email: string) {
    return inClinic(app, clinicId, async () => {
      const u = await app.query<{ id: string }>(
        `insert into users (clinic_id, email, password_hash, full_name, role)
         values ($1, $2, 'x', 'Dr. Test', 'doctor') returning id`,
        [clinicId, email],
      );
      const d = await app.query<{ id: string }>(
        `select id from departments where clinic_id = $1 and name = 'General Medicine'`,
        [departmentClinicId],
      );
      let deptId = d.rows[0]?.id;
      if (!deptId) {
        // Only reachable for the caller's own clinic; another clinic's department is invisible under RLS.
        deptId = (await app.query<{ id: string }>(
          `insert into departments (clinic_id, name) values ($1, 'General Medicine') returning id`, [clinicId],
        )).rows[0]!.id;
      }
      await app.query(
        `insert into doctors (user_id, clinic_id, department_id, medical_reg_no, qualification, consultation_fee)
         values ($1, $2, $3, $4, 'MBBS', 400)`,
        [u.rows[0]!.id, clinicId, deptId, `REG-${email}`],
      );
      return u.rows[0]!.id;
    });
  }

  it('rejects a doctor linked to another clinic’s department (same-clinic composite FK)', async () => {
    await makeDoctor(clinicB, clinicB, `b-${Date.now()}@example.in`);
    const deptB = await inClinic(app, clinicB, async () =>
      (await app.query<{ id: string }>("select id from departments where name = 'General Medicine'")).rows[0]!.id,
    );
    const err = await pgError(
      inClinic(app, clinicA, async () => {
        const u = await app.query<{ id: string }>(
          `insert into users (clinic_id, email, password_hash, full_name, role)
           values ($1, $2, 'x', 'Dr. Cross', 'doctor') returning id`,
          [clinicA, `cross-${Date.now()}@example.in`],
        );
        await app.query(
          `insert into doctors (user_id, clinic_id, department_id, medical_reg_no, qualification, consultation_fee)
           values ($1, $2, $3, 'REG-CROSS', 'MBBS', 400)`,
          [u.rows[0]!.id, clinicA, deptB],
        );
      }),
    );
    expect(err.code).toBe('23503');
    expect(err.constraint).toBe('doctors_department_fk');
  });

  it('rejects overlapping schedule sessions for one doctor on one weekday (EXCLUDE, 23P01)', async () => {
    const doctorId = await makeDoctor(clinicA, clinicA, `a-${Date.now()}@example.in`);
    const add = (start: string, end: string, weekday = 1) =>
      inClinic(app, clinicA, () =>
        app.query(
          'insert into doctor_schedules (clinic_id, doctor_id, weekday, start_time, end_time) values ($1, $2, $3, $4, $5)',
          [clinicA, doctorId, weekday, start, end],
        ),
      );
    await add('10:00', '13:00');
    await add('17:00', '20:00');           // later the same day: fine
    await add('13:00', '14:00');           // touches 13:00 but half-open ranges do not overlap
    await add('12:00', '14:00', 2);        // another weekday: fine
    const err = await pgError(add('12:00', '14:00'));
    expect(err.code).toBe('23P01');
    expect(err.constraint).toBe('doctor_schedules_no_overlap_excl');
  });

  it('stores emails lower-cased only', async () => {
    const err = await pgError(
      inClinic(app, clinicA, () =>
        app.query(
          `insert into users (clinic_id, email, password_hash, full_name, role) values ($1, 'Asha@Example.in', 'x', 'Asha K', 'receptionist')`,
          [clinicA],
        ),
      ),
    );
    expect(err.constraint).toBe('users_email_chk');
  });
});
