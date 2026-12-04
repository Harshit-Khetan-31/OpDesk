// requireAuth: session cookie → req.auth = { userId, clinicId, role }, or 401 `unauthenticated`.
// requireRole(...roles): 403 `forbidden` unless req.auth.role is one of them. Use after requireAuth.
//
// The JWT proves who the user is and which clinic they belong to. The role and is_active are re-read from the
// database on every request (one primary-key lookup), so deactivating a user or changing a role takes effect
// at once instead of when the 7-day token expires.
import type { RequestHandler } from 'express';
import { sql } from '../db/sql.js';
import { withTenant } from '../db/tx.js';
import { AppError } from '../lib/errors.js';
import { SESSION_COOKIE, type SessionClaims, type UserRole, verifySession } from '../lib/session.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: SessionClaims;
    }
  }
}

export const unauthenticated = (message = 'Please sign in.') => new AppError(401, 'unauthenticated', message);

export const requireAuth: RequestHandler = async (req, _res, next) => {
  const claims = verifySession((req.cookies as Record<string, unknown> | undefined)?.[SESSION_COOKIE]);
  if (!claims) throw unauthenticated();
  const row = await withTenant({ clinicId: claims.clinicId, userId: claims.userId }, async (c) =>
    (await c.query<{ role: UserRole; is_active: boolean }>(sql('auth/session_user'), [claims.userId])).rows[0],
  );
  // No row: the user was removed or the token names a user of another clinic (RLS hides it).
  if (!row || !row.is_active) throw unauthenticated();
  req.auth = { ...claims, role: row.role };
  next();
};

/** The session of a request that passed requireAuth. */
export function authOf(req: Express.Request): SessionClaims {
  if (!req.auth) throw new Error('authOf(): requireAuth did not run on this route');
  return req.auth;
}

export function requireRole(...roles: readonly UserRole[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.auth) throw unauthenticated();
    if (!roles.includes(req.auth.role)) throw new AppError(403, 'forbidden', 'Your role cannot do this.');
    next();
  };
}
