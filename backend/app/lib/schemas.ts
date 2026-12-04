// zod building blocks shared by the routes (contracts/API.md field rules).
import { z } from 'zod';

/** A bigint id in a URL or body: digits only, as a string (ids are strings in JSON). */
export const id = z.string().regex(/^[1-9][0-9]{0,17}$/, 'Not a valid id');
export const IdParams = z.object({ id });

export const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .regex(/^[^@\s]+@[^@\s]+\.[^@\s]+$/, 'Enter a valid email address');

/** bcrypt only uses the first 72 bytes; longer passwords would silently be cut, so refuse them. */
export const password = z
  .string()
  .min(8, 'Use at least 8 characters')
  .refine((p) => Buffer.byteLength(p, 'utf8') <= 72, 'Use at most 72 characters');

export const phone = z.string().trim().regex(/^[6-9][0-9]{9}$/, 'Enter a 10-digit Indian mobile number');

export const personName = (label = 'full name') => z.string().trim().min(2, `Enter the ${label}`).max(120);

/** Money as a decimal string ("500" or "500.00"), never a JS number (CLAUDE.md rule 6). */
export const money = z
  .string()
  .trim()
  .regex(/^\d{1,10}(\.\d{1,2})?$/, 'Enter an amount like 500 or 500.00');

/** A calendar date YYYY-MM-DD that exists (rejects 2026-02-30). */
export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the format YYYY-MM-DD')
  .refine((d) => {
    const t = new Date(`${d}T00:00:00Z`);
    return !Number.isNaN(t.getTime()) && t.toISOString().startsWith(d);
  }, 'Not a real date');

/** A wall-clock time HH:MM (24 h). */
export const hhmm = z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/, 'Use the format HH:MM (24 h)');
