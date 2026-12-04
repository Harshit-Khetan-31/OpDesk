// Staff accounts (admin, receptionist). SQL: db/queries/staff/*.sql. Contract: API.md "Staff and setup".
import { sql } from '../db/sql.js';
import { withTenant } from '../db/tx.js';
import { AppError, notFound } from '../lib/errors.js';
import { hashPassword } from '../lib/passwords.js';
import type { SessionClaims, UserRole } from '../lib/session.js';

export type StaffRole = 'admin' | 'receptionist';

interface StaffRow {
  id: string;
  full_name: string;
  email: string;
  phone: string | null;
  role: UserRole;
  is_active: boolean;
  last_login_at: Date | null;
  created_at: Date;
}

export interface Staff {
  id: string;
  fullName: string;
  email: string;
  phone: string | null;
  role: UserRole;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

const toStaff = (r: StaffRow): Staff => ({
  id: r.id,
  fullName: r.full_name,
  email: r.email,
  phone: r.phone,
  role: r.role,
  isActive: r.is_active,
  lastLoginAt: r.last_login_at ? r.last_login_at.toISOString() : null,
  createdAt: r.created_at.toISOString(),
});

const forbidden = (message: string) => new AppError(403, 'forbidden', message);

export async function listStaff(auth: SessionClaims): Promise<Staff[]> {
  return withTenant(auth, async (c) => (await c.query<StaffRow>(sql('staff/list'))).rows.map(toStaff));
}

export interface NewStaff {
  fullName: string;
  email: string;
  role: StaffRole;
  phone?: string | undefined;
  password: string;
}

export async function createStaff(auth: SessionClaims, input: NewStaff): Promise<Staff> {
  if (input.role === 'admin' && auth.role !== 'owner') throw forbidden('Only the owner can add an admin.');
  const hash = await hashPassword(input.password);
  return withTenant(auth, async (c) => {
    const { rows } = await c.query<StaffRow>(sql('staff/create'), [
      auth.clinicId,
      input.fullName,
      input.email,
      input.phone ?? null,
      input.role,
      hash,
    ]);
    return toStaff(rows[0]!);
  });
}

export async function updateStaff(
  auth: SessionClaims,
  id: string,
  patch: { role?: StaffRole | undefined; isActive?: boolean | undefined },
): Promise<Staff> {
  return withTenant(auth, async (c) => {
    const current = (await c.query<StaffRow>(sql('staff/get'), [id])).rows[0];
    if (!current) throw notFound('Staff member');
    if (id === auth.userId) throw forbidden('You cannot change your own role or access.');
    if (current.role === 'owner') throw forbidden('The owner account cannot be changed here.');
    if (current.role === 'doctor' && patch.role) throw forbidden("A doctor's role cannot be changed here.");
    if ((current.role === 'admin' || patch.role === 'admin') && auth.role !== 'owner') {
      throw forbidden('Only the owner can make or change an admin.');
    }
    const { rows } = await c.query<StaffRow>(sql('staff/update'), [id, patch.role ?? null, patch.isActive ?? null]);
    return toStaff(rows[0]!);
  });
}
