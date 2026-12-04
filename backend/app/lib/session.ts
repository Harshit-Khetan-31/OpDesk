// The session cookie: a JWT { sub: userId, clinicId, role } signed with JWT_SECRET (HS256), stored in the
// httpOnly cookie `opdesk_session` for 7 days. Contract: contracts/API.md "Auth".
import type { CookieOptions } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';

export const SESSION_COOKIE = 'opdesk_session';
const SESSION_DAYS = 7;

export const USER_ROLES = ['owner', 'admin', 'receptionist', 'doctor', 'patient'] as const;
export type UserRole = (typeof USER_ROLES)[number];
/** Everyone who works at the clinic (contracts/API.md: "staff"). */
export const STAFF_ROLES = ['owner', 'admin', 'receptionist', 'doctor'] as const satisfies readonly UserRole[];
/** Who may change clinic setup (staff accounts, departments, doctors, schedules, leaves). */
export const ADMIN_ROLES = ['owner', 'admin'] as const satisfies readonly UserRole[];

export interface SessionClaims {
  userId: string;
  clinicId: string;
  role: UserRole;
}

export const sessionCookieOptions: CookieOptions = {
  httpOnly: true, // not readable from JavaScript, so an XSS bug cannot steal the session
  sameSite: 'lax', // not sent on cross-site POSTs (CSRF), still sent when following a link to the app
  secure: env.NODE_ENV === 'production',
  path: '/',
  maxAge: SESSION_DAYS * 24 * 60 * 60 * 1000,
};

export function signSession(c: SessionClaims): string {
  return jwt.sign({ clinicId: c.clinicId, role: c.role }, env.JWT_SECRET, {
    algorithm: 'HS256',
    subject: c.userId,
    expiresIn: `${SESSION_DAYS}d`,
  });
}

const ID = /^[1-9][0-9]*$/;

/** The claims of a valid token, or null if it is missing, expired, tampered with or malformed. */
export function verifySession(token: unknown): SessionClaims | null {
  if (typeof token !== 'string' || token.length === 0 || token.length > 2048) return null;
  try {
    // Pinning the algorithm blocks "alg: none" and algorithm-confusion tokens.
    const p = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] });
    if (typeof p !== 'object' || p === null) return null;
    const { sub, clinicId, role } = p as { sub?: unknown; clinicId?: unknown; role?: unknown };
    if (typeof sub !== 'string' || !ID.test(sub)) return null;
    if (typeof clinicId !== 'string' || !ID.test(clinicId)) return null;
    if (typeof role !== 'string' || !(USER_ROLES as readonly string[]).includes(role)) return null;
    return { userId: sub, clinicId, role: role as UserRole };
  } catch {
    return null;
  }
}
