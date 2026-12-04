// Departments, doctors, weekly schedules, leaves and bookable slots.
// SQL: db/queries/departments/*.sql and db/queries/doctors/*.sql. Contract: API.md "Staff and setup".
import type pg from 'pg';
import { sql } from '../db/sql.js';
import { withTenant } from '../db/tx.js';
import { notFound } from '../lib/errors.js';
import { hashPassword } from '../lib/passwords.js';
import type { SessionClaims } from '../lib/session.js';

// ---------------------------------------------------------------------------------------------
// Departments
// ---------------------------------------------------------------------------------------------
export interface Department {
  id: string;
  name: string;
  description: string | null;
  doctorCount: number;
}
interface DepartmentRow {
  id: string;
  name: string;
  description: string | null;
  doctor_count: number;
}
const toDepartment = (r: DepartmentRow): Department => ({
  id: r.id,
  name: r.name,
  description: r.description,
  doctorCount: r.doctor_count,
});

export const listDepartments = (auth: SessionClaims) =>
  withTenant(auth, async (c) => (await c.query<DepartmentRow>(sql('departments/list'))).rows.map(toDepartment));

export const createDepartment = (auth: SessionClaims, input: { name: string; description?: string | undefined }) =>
  withTenant(auth, async (c) =>
    toDepartment(
      (await c.query<DepartmentRow>(sql('departments/create'), [auth.clinicId, input.name, input.description ?? null]))
        .rows[0]!,
    ),
  );

// ---------------------------------------------------------------------------------------------
// Doctors
// ---------------------------------------------------------------------------------------------
export interface ScheduleBlock {
  weekday: number;
  startTime: string;
  endTime: string;
}
export interface Doctor {
  id: string;
  fullName: string;
  email: string;
  phone: string | null;
  isActive: boolean;
  departmentId: string;
  departmentName: string;
  medicalRegNo: string;
  qualification: string;
  consultationFee: string;
  slotMinutes: number;
  roomLabel: string | null;
  experienceYears: number | null;
  schedule: ScheduleBlock[];
}
interface DoctorRow {
  id: string;
  full_name: string;
  email: string;
  phone: string | null;
  is_active: boolean;
  department_id: string;
  department_name: string;
  medical_reg_no: string;
  qualification: string;
  consultation_fee: string;
  slot_minutes: number;
  room_label: string | null;
  experience_years: number | null;
  schedule: ScheduleBlock[];
}
const toDoctor = (r: DoctorRow): Doctor => ({
  id: r.id,
  fullName: r.full_name,
  email: r.email,
  phone: r.phone,
  isActive: r.is_active,
  departmentId: r.department_id,
  departmentName: r.department_name,
  medicalRegNo: r.medical_reg_no,
  qualification: r.qualification,
  consultationFee: r.consultation_fee,
  slotMinutes: r.slot_minutes,
  roomLabel: r.room_label,
  experienceYears: r.experience_years,
  schedule: r.schedule,
});

async function fetchDoctor(c: pg.PoolClient, id: string): Promise<Doctor> {
  const row = (await c.query<DoctorRow>(sql('doctors/list'), [null, id])).rows[0];
  if (!row) throw notFound('Doctor');
  return toDoctor(row);
}

/** Throws 404 unless `id` is a doctor of the session's clinic (RLS hides other clinics). */
async function assertDoctor(c: pg.PoolClient, id: string): Promise<void> {
  if ((await c.query(sql('doctors/exists'), [id])).rowCount === 0) throw notFound('Doctor');
}

export const listDoctors = (auth: SessionClaims, departmentId?: string) =>
  withTenant(auth, async (c) =>
    (await c.query<DoctorRow>(sql('doctors/list'), [departmentId ?? null, null])).rows.map(toDoctor),
  );

export const getDoctor = (auth: SessionClaims, id: string) => withTenant(auth, (c) => fetchDoctor(c, id));

export interface NewDoctor {
  fullName: string;
  email: string;
  password: string;
  phone?: string | undefined;
  departmentId: string;
  medicalRegNo: string;
  qualification: string;
  consultationFee: string;
  slotMinutes: number;
  roomLabel?: string | undefined;
  experienceYears?: number | undefined;
}

/** ISA: the users row and the doctors row are inserted in one transaction, so neither exists alone. */
export async function createDoctor(auth: SessionClaims, input: NewDoctor): Promise<Doctor> {
  const hash = await hashPassword(input.password);
  return withTenant(auth, async (c) => {
    const userId = (
      await c.query<{ id: string }>(sql('doctors/create_user'), [
        auth.clinicId,
        input.fullName,
        input.email,
        input.phone ?? null,
        hash,
      ])
    ).rows[0]!.id;
    await c.query(sql('doctors/create_doctor'), [
      userId,
      auth.clinicId,
      input.departmentId,
      input.medicalRegNo,
      input.qualification,
      input.consultationFee,
      input.slotMinutes,
      input.roomLabel ?? null,
      input.experienceYears ?? null,
    ]);
    return fetchDoctor(c, userId);
  });
}

export interface DoctorPatch {
  fullName?: string | undefined;
  phone?: string | undefined;
  isActive?: boolean | undefined;
  departmentId?: string | undefined;
  qualification?: string | undefined;
  consultationFee?: string | undefined;
  slotMinutes?: number | undefined;
  roomLabel?: string | undefined;
  experienceYears?: number | undefined;
}

export const updateDoctor = (auth: SessionClaims, id: string, p: DoctorPatch) =>
  withTenant(auth, async (c) => {
    const u = await c.query(sql('doctors/update_user'), [id, p.fullName ?? null, p.phone ?? null, p.isActive ?? null]);
    if (u.rowCount === 0) throw notFound('Doctor');
    await c.query(sql('doctors/update_doctor'), [
      id,
      p.departmentId ?? null,
      p.qualification ?? null,
      p.consultationFee ?? null,
      p.slotMinutes ?? null,
      p.roomLabel ?? null,
      p.experienceYears ?? null,
    ]);
    return fetchDoctor(c, id);
  });

/** Replaces the whole weekly schedule: delete + one multi-row insert, in one transaction. */
export const replaceSchedule = (auth: SessionClaims, id: string, blocks: ScheduleBlock[]) =>
  withTenant(auth, async (c) => {
    await assertDoctor(c, id);
    await c.query(sql('doctors/schedule_delete'), [id]);
    if (blocks.length === 0) return [];
    const { rows } = await c.query<{ weekday: number; start_time: string; end_time: string }>(
      sql('doctors/schedule_insert'),
      [auth.clinicId, id, blocks.map((b) => b.weekday), blocks.map((b) => b.startTime), blocks.map((b) => b.endTime)],
    );
    return rows
      .map((r) => ({ weekday: r.weekday, startTime: r.start_time, endTime: r.end_time }))
      .sort((a, b) => a.weekday - b.weekday || a.startTime.localeCompare(b.startTime));
  });

// ---------------------------------------------------------------------------------------------
// Leaves
// ---------------------------------------------------------------------------------------------
export interface Leave {
  id: string;
  leaveDate: string;
  reason: string | null;
}
interface LeaveRow {
  id: string;
  leave_date: string;
  reason: string | null;
}
const toLeave = (r: LeaveRow): Leave => ({ id: r.id, leaveDate: r.leave_date, reason: r.reason });

export const listLeaves = (auth: SessionClaims, id: string) =>
  withTenant(auth, async (c) => {
    await assertDoctor(c, id);
    return (await c.query<LeaveRow>(sql('doctors/leaves_list'), [id])).rows.map(toLeave);
  });

export const createLeave = (auth: SessionClaims, id: string, input: { leaveDate: string; reason?: string | undefined }) =>
  withTenant(auth, async (c) => {
    await assertDoctor(c, id);
    return toLeave(
      (await c.query<LeaveRow>(sql('doctors/leave_create'), [auth.clinicId, id, input.leaveDate, input.reason ?? null]))
        .rows[0]!,
    );
  });

export const deleteLeave = (auth: SessionClaims, id: string, leaveId: string) =>
  withTenant(auth, async (c) => {
    if ((await c.query(sql('doctors/leave_delete'), [id, leaveId])).rowCount === 0) throw notFound('Leave');
  });

// ---------------------------------------------------------------------------------------------
// Slots
// ---------------------------------------------------------------------------------------------
export interface Slots {
  doctorId: string;
  date: string;
  onLeave: boolean;
  slotMinutes: number;
  slots: { start: string; end: string; available: boolean }[];
}

export const getSlots = (auth: SessionClaims, id: string, date: string) =>
  withTenant(auth, async (c): Promise<Slots> => {
    const doc = (await c.query<{ slot_minutes: number }>(sql('doctors/exists'), [id])).rows[0];
    if (!doc) throw notFound('Doctor');
    const onLeave = (await c.query<{ on_leave: boolean }>(sql('doctors/on_leave'), [id, date])).rows[0]!.on_leave;
    if (onLeave) return { doctorId: id, date, onLeave, slotMinutes: doc.slot_minutes, slots: [] };
    const { rows } = await c.query<{ slot_start: Date; slot_end: Date; available: boolean }>(sql('doctors/slots'), [
      id,
      date,
    ]);
    return {
      doctorId: id,
      date,
      onLeave,
      slotMinutes: doc.slot_minutes,
      slots: rows.map((r) => ({ start: r.slot_start.toISOString(), end: r.slot_end.toISOString(), available: r.available })),
    };
  });
