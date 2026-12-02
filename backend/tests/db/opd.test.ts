// Migration 002 (OPD flow): no double booking (EXCLUDE), token uniqueness, one primary diagnosis
// (partial unique index), 1:1 consultation, prescription item checks, RLS. Runs as opdesk_app.
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appClient, createClinic, inClinic, ownerClient, pgError } from '../helpers/db.js';
import { createDoctor, createPatient, insertAppointment } from '../helpers/fixtures.js';

let owner: pg.Client;
let app: pg.Client;
let clinicA: string;
let clinicB: string;
let doctor: string;
let doctor2: string;
let patient: string;
let patient2: string;

const DAY = '2026-12-07';
const at = (hhmm: string) => `${DAY}T${hhmm}:00+05:30`;

beforeAll(async () => {
  owner = await ownerClient();
  app = await appClient();
  clinicA = await createClinic(owner, `opd-a-${Date.now()}`);
  clinicB = await createClinic(owner, `opd-b-${Date.now()}`);
  doctor = await createDoctor(app, clinicA);
  doctor2 = await createDoctor(app, clinicA);
  patient = await createPatient(app, clinicA, 'Asha Kulkarni');
  patient2 = await createPatient(app, clinicA, 'Imran Shaikh');
  // Global catalogs are loaded by the owner (the app role can only read them).
  await owner.query(`
    insert into icd_codes (code, title, chapter) values
      ('J06.9', 'Acute upper respiratory infection, unspecified', 'Respiratory'),
      ('R50.9', 'Fever, unspecified', 'Symptoms'),
      ('E11.9', 'Type 2 diabetes mellitus without complications', 'Endocrine')
    on conflict do nothing`);
  await owner.query(`
    insert into medicines (generic_name, brand_name, form, strength) values
      ('Paracetamol', 'Dolo', 'tablet', '650 mg')
    on conflict do nothing`);
});

afterAll(async () => {
  await app.end();
  await owner.end();
});

const book = (start: string, end: string, tokenNo: number, opts: { doctorId?: string; patientId?: string; status?: string } = {}) =>
  inClinic(app, clinicA, () =>
    insertAppointment(app, clinicA, {
      patientId: opts.patientId ?? patient,
      doctorId: opts.doctorId ?? doctor,
      start: at(start),
      end: at(end),
      visitDate: DAY,
      tokenNo,
      ...(opts.status ? { status: opts.status } : {}),
    }),
  );

describe('appointments: no double booking', () => {
  it('rejects an overlapping appointment for the same doctor with SQLSTATE 23P01', async () => {
    await book('10:00', '10:15', 1);
    const err = await pgError(book('10:05', '10:20', 2, { patientId: patient2 }));
    expect(err.code).toBe('23P01');
    expect(err.constraint).toBe('appointments_no_overlap_excl');
  });

  it('allows touching slots (half-open ranges) and the same time with another doctor', async () => {
    await book('10:15', '10:30', 3, { patientId: patient2 });
    await book('10:00', '10:15', 1, { doctorId: doctor2, patientId: patient2 });
  });

  it('allows a new booking over a cancelled one, and over a no-show', async () => {
    await book('11:00', '11:15', 4, { status: 'cancelled' });
    await book('11:00', '11:15', 5, { patientId: patient2 });           // overlaps only the cancelled one
    await book('12:00', '12:15', 6, { status: 'no_show' });
    await book('12:00', '12:15', 7, { patientId: patient2 });
    // …but two live ones still collide
    const err = await pgError(book('11:10', '11:25', 8));
    expect(err.code).toBe('23P01');
  });

  it('rejects a reused token number for the same doctor and day', async () => {
    const err = await pgError(book('15:00', '15:15', 1));
    expect(err.code).toBe('23505');
    expect(err.constraint).toBe('appointments_token_uniq');
  });

  it('rejects an end before the start and out-of-order queue timestamps', async () => {
    const e1 = await pgError(book('16:00', '15:45', 20));
    expect(e1.constraint).toBe('appointments_slot_chk');
    const e2 = await pgError(
      inClinic(app, clinicA, () =>
        app.query(
          `update appointments set checked_in_at = $1, called_at = $2 where token_no = 3 and doctor_id = $3`,
          [at('10:20'), at('10:10'), doctor],
        ),
      ),
    );
    expect(e2.constraint).toBe('appointments_times_chk');
  });

  it('hides clinic A appointments from clinic B', async () => {
    const n = await inClinic(app, clinicB, async () => (await app.query('select count(*)::int as n from appointments')).rows[0].n);
    expect(n).toBe(0);
  });
});

describe('consultations, diagnoses, prescriptions', () => {
  let consultationId: string;

  beforeAll(async () => {
    const apptId = await book('17:00', '17:15', 30);
    consultationId = await inClinic(app, clinicA, async () =>
      (await app.query<{ id: string }>(
        `insert into consultations (clinic_id, appointment_id, chief_complaint, bp_systolic, bp_diastolic, temperature_c)
         values ($1, $2, 'Fever and sore throat for 3 days', 120, 80, 38.4) returning id`,
        [clinicA, apptId],
      )).rows[0]!.id,
    );
  });

  it('allows only one consultation per appointment', async () => {
    const err = await pgError(
      inClinic(app, clinicA, async () => {
        const { rows } = await app.query<{ appointment_id: string }>('select appointment_id from consultations where id = $1', [consultationId]);
        await app.query(
          `insert into consultations (clinic_id, appointment_id, chief_complaint) values ($1, $2, 'again')`,
          [clinicA, rows[0]!.appointment_id],
        );
      }),
    );
    expect(err.constraint).toBe('consultations_appointment_uniq');
  });

  it('rejects a second primary diagnosis on one consultation, but allows secondary ones', async () => {
    const add = (code: string, isPrimary: boolean) =>
      inClinic(app, clinicA, () =>
        app.query(
          'insert into consultation_diagnoses (clinic_id, consultation_id, icd_code, is_primary) values ($1, $2, $3, $4)',
          [clinicA, consultationId, code, isPrimary],
        ),
      );
    await add('J06.9', true);
    await add('R50.9', false);
    const err = await pgError(add('E11.9', true));
    expect(err.code).toBe('23505');
    expect(err.constraint).toBe('consultation_diagnoses_one_primary_uniq');
  });

  it('rejects impossible vitals', async () => {
    const err = await pgError(
      inClinic(app, clinicA, () => app.query('update consultations set bp_systolic = 70, bp_diastolic = 90 where id = $1', [consultationId])),
    );
    expect(err.constraint).toBe('consultations_bp_order_chk');
  });

  it('checks prescription item frequency and duration', async () => {
    const result = await inClinic(app, clinicA, async () => {
      const p = await app.query<{ id: string }>(
        `insert into prescriptions (clinic_id, consultation_id, advice) values ($1, $2, 'Warm fluids') returning id`,
        [clinicA, consultationId],
      );
      const med = await app.query<{ id: string }>("select id from medicines where brand_name = 'Dolo'");
      await app.query(
        `insert into prescription_items (prescription_id, line_no, clinic_id, medicine_id, dose, frequency, duration_days)
         values ($1, 1, $2, $3, '1 tab', '1-0-1', 5)`,
        [p.rows[0]!.id, clinicA, med.rows[0]!.id],
      );
      return { prescriptionId: p.rows[0]!.id, medicineId: med.rows[0]!.id };
    });
    const err = await pgError(
      inClinic(app, clinicA, () =>
        app.query(
          `insert into prescription_items (prescription_id, line_no, clinic_id, medicine_id, dose, frequency, duration_days)
           values ($1, 2, $2, $3, '1 tab', 'twice daily', 5)`,
          [result.prescriptionId, clinicA, result.medicineId],
        ),
      ),
    );
    expect(err.constraint).toBe('prescription_items_frequency_chk');
  });

  it('keeps the catalogs read-only for the app role', async () => {
    const err = await pgError(app.query("insert into icd_codes (code, title) values ('Z00.0', 'x')"));
    expect(err.code).toBe('42501');
  });
});
