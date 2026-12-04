// /api/v1/auth: signup-clinic, login, logout, me. Contract: contracts/API.md "Auth".
import { Router } from 'express';
import { z } from 'zod';
import { authOf, requireAuth, unauthenticated } from '../middleware/auth.js';
import { loginIpLimiter, loginLimiter, signupLimiter } from '../middleware/rateLimit.js';
import { validate, validated } from '../middleware/validate.js';
import { SESSION_COOKIE, sessionCookieOptions, signSession } from '../lib/session.js';
import { getMe, login, signupClinic } from '../services/auth.service.js';

const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .regex(/^[^@\s]+@[^@\s]+\.[^@\s]+$/, 'Enter a valid email address');
// bcrypt only uses the first 72 bytes; longer passwords would silently be cut, so refuse them.
const password = z
  .string()
  .min(8, 'Use at least 8 characters')
  .refine((p) => Buffer.byteLength(p, 'utf8') <= 72, 'Use at most 72 characters');
const slug = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9-]{3,40}$/, 'Use 3–40 letters, numbers or hyphens');
const name = (label: string) => z.string().trim().min(2, `Enter the ${label}`).max(120);

const SignupBody = z.object({
  clinic: z.object({
    name: name('clinic name'),
    slug,
    city: z.string().trim().min(2, 'Enter the city').max(80),
    state: z.string().trim().min(2, 'Enter the state').max(80),
    phone: z
      .string()
      .trim()
      .regex(/^[6-9][0-9]{9}$/, 'Enter a 10-digit Indian mobile number')
      .optional(),
  }),
  owner: z.object({ fullName: name('full name'), email, password }),
});

// Login only checks shapes loosely: a wrong-but-well-formed value must get the same 401 as a wrong password.
const LoginBody = z.object({
  clinicSlug: z.string().trim().toLowerCase().min(1, 'Enter the clinic address').max(40),
  email: z.string().trim().toLowerCase().min(3, 'Enter your email').max(254),
  password: z.string().min(1, 'Enter your password').max(200),
});

export function authRouter() {
  const r = Router();

  r.post('/signup-clinic', signupLimiter(), validate({ body: SignupBody }), async (req, res) => {
    const body = validated<typeof SignupBody>(req, 'body');
    const result = await signupClinic(body);
    res.cookie(SESSION_COOKIE, signSession(result.claims), sessionCookieOptions);
    res.status(201).json(result.body);
  });

  r.post('/login', loginIpLimiter(), loginLimiter(), validate({ body: LoginBody }), async (req, res) => {
    const { clinicSlug, email: e, password: p } = validated<typeof LoginBody>(req, 'body');
    const result = await login(clinicSlug, e, p);
    res.cookie(SESSION_COOKIE, signSession(result.claims), sessionCookieOptions);
    res.json(result.body);
  });

  // No session needed: logging out twice, or with an expired cookie, still clears it.
  r.post('/logout', (_req, res) => {
    const { maxAge: _maxAge, ...clearOptions } = sessionCookieOptions;
    res.clearCookie(SESSION_COOKIE, clearOptions);
    res.status(204).end();
  });

  r.get('/me', requireAuth, async (req, res) => {
    const me = await getMe(authOf(req));
    if (!me) throw unauthenticated();
    res.json(me);
  });

  return r;
}
