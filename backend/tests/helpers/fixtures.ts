// Small fixture builders for DB tests. All run as the given client inside the clinic's context.
import type pg from 'pg';
import { inClinic } from './db.js';

let seq = 0;
const unique = () => `${Date.now().toString(36)}${(++seq).toString(36)}`;

export async function createDepartment(app: pg.ClientBase, clinicId: string, name = 'General Medicine'): Promise<string> {
  return inClinic(app, clinicId, async () => {
    const existing = await app.query<{ id: string }>('select id from departments where name = $1', [name]);
    if (existing.rows[0]) return existing.rows[0].id;
    const { rows } = await app.query<{ id: string }>(
      'insert into departments (clinic_id, name) values ($1, $2) returning id',
      [clinicId, name],
    );
    return rows[0]!.id;
  });
}

/** A user with role doctor plus its doctors row. Returns the doctor's user id. */
export async function createDoctor(
  app: pg.ClientBase,
  clinicId: string,
  opts: { fee?: string; slotMinutes?: number } = {},
): Promise<string> {
  const departmentId = await createDepartment(app, clinicId);
  const tag = unique();
  return inClinic(app, clinicId, async () => {
    const u = await app.query<{ id: string }>(
      `insert into users (clinic_id, email, password_hash, full_name, role)
       values ($1, $2, 'not-a-real-hash', $3, 'doctor') returning id`,
      [clinicId, `dr-${tag}@example.in`, `Dr. Test ${tag}`],
    );
    const id = u.rows[0]!.id;
    await app.query(
      `insert into doctors (user_id, clinic_id, department_id, medical_reg_no, qualification, consultation_fee, slot_minutes)
       values ($1, $2, $3, $4, 'MBBS', $5, $6)`,
      [id, clinicId, departmentId, `REG-${tag}`, opts.fee ?? '400.00', opts.slotMinutes ?? 15],
    );
    return id;
  });
}

export async function createPatient(app: pg.ClientBase, clinicId: string, fullName = 'Asha Kulkarni'): Promise<string> {
  return inClinic(app, clinicId, async () => {
    const { rows } = await app.query<{ id: string }>(
      `insert into patients (clinic_id, full_name, gender, date_of_birth, phone)
       values ($1, $2, 'female', '1990-01-01', '9822012345') returning id`,
      [clinicId, fullName],
    );
    return rows[0]!.id;
  });
}

export interface AppointmentInput {
  patientId: string;
  doctorId: string;
  start: string; // ISO with offset
  end: string;
  visitDate: string;
  tokenNo: number;
  status?: string;
}

/** Inserts an appointment directly (book_appointment() arrives in T1.8). Must run inside inClinic. */
export async function insertAppointment(app: pg.ClientBase, clinicId: string, a: AppointmentInput): Promise<string> {
  const { rows } = await app.query<{ id: string }>(
    `insert into appointments (clinic_id, patient_id, doctor_id, slot_start, slot_end, visit_date, token_no, status, source)
     values ($1, $2, $3, $4, $5, $6, $7, coalesce($8::appointment_status, 'booked'), 'walk_in') returning id`,
    [clinicId, a.patientId, a.doctorId, a.start, a.end, a.visitDate, a.tokenNo, a.status ?? null],
  );
  return rows[0]!.id;
}
