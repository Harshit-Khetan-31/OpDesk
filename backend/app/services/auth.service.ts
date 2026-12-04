// Sign-up, login and "who am I". All SQL is in db/queries/auth/*.sql.
import bcrypt from 'bcryptjs';
import { sql } from '../db/sql.js';
import { withTenant, withTx } from '../db/tx.js';
import { unauthenticated } from '../middleware/auth.js';
import type { SessionClaims, UserRole } from '../lib/session.js';

/** bcrypt work factor: 2^12 rounds, about a quarter of a second per hash with bcryptjs. */
const BCRYPT_COST = 12;

/**
 * A real bcrypt hash of a random string, compared against when the user does not exist, so that "no such
 * user" takes as long as "wrong password" and response times do not reveal which emails are registered.
 */
const DUMMY_HASH = bcrypt.hashSync(`no-user-${Math.random()}`, BCRYPT_COST);

export interface MeBody {
  user: { id: string; fullName: string; email: string; role: UserRole };
  clinic: { id: string; name: string; slug: string; timezone: string };
}

export interface SignupInput {
  clinic: { name: string; slug: string; city: string; state: string; phone?: string | undefined };
  owner: { fullName: string; email: string; password: string };
}

export interface AuthResult {
  claims: SessionClaims;
  body: MeBody;
}

interface MeRow {
  user_id: string;
  full_name: string;
  email: string;
  role: UserRole;
  clinic_id: string;
  clinic_name: string;
  slug: string;
  timezone: string;
}

export async function getMe(claims: Pick<SessionClaims, 'userId' | 'clinicId'>): Promise<MeBody | null> {
  const row = await withTenant(claims, async (c) => (await c.query<MeRow>(sql('auth/me'), [claims.userId])).rows[0]);
  if (!row) return null;
  return {
    user: { id: row.user_id, fullName: row.full_name, email: row.email, role: row.role },
    clinic: { id: row.clinic_id, name: row.clinic_name, slug: row.slug, timezone: row.timezone },
  };
}

export async function signupClinic(input: SignupInput): Promise<AuthResult> {
  const hash = await bcrypt.hash(input.owner.password, BCRYPT_COST);
  const ids = await withTx(async (c) => {
    const { rows } = await c.query<{ clinic_id: string; user_id: string }>(sql('auth/signup_clinic'), [
      input.clinic.name,
      input.clinic.slug,
      input.clinic.city,
      input.clinic.state,
      input.clinic.phone ?? null,
      input.owner.fullName,
      input.owner.email,
      hash,
    ]);
    return rows[0];
  });
  if (!ids) throw new Error('signup_clinic returned no row');
  const claims: SessionClaims = { userId: ids.user_id, clinicId: ids.clinic_id, role: 'owner' };
  const body = await getMe(claims);
  if (!body) throw new Error('the new owner is not visible in its own clinic');
  return { claims, body };
}

const WRONG = 'Wrong clinic, email or password.';

export async function login(clinicSlug: string, email: string, password: string): Promise<AuthResult> {
  const user = await withTx(
    async (c) =>
      (
        await c.query<{ user_id: string; clinic_id: string; role: UserRole; password_hash: string; is_active: boolean }>(
          sql('auth/find_user'),
          [clinicSlug, email],
        )
      ).rows[0],
  );
  // Always run one bcrypt comparison, whether or not the user exists (see DUMMY_HASH).
  const ok = await bcrypt.compare(password, user?.password_hash ?? DUMMY_HASH);
  if (!user || !ok || !user.is_active) throw unauthenticated(WRONG);

  const claims: SessionClaims = { userId: user.user_id, clinicId: user.clinic_id, role: user.role };
  await withTenant(claims, (c) => c.query(sql('auth/touch_login'), [claims.userId]));
  const body = await getMe(claims);
  if (!body) throw unauthenticated(WRONG);
  return { claims, body };
}
