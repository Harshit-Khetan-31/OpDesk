// Rate limits (express-rate-limit, in-memory store: fine for one API instance; a shared store would be needed
// for several). Each createApp() call makes its own limiters, so tests do not share counters.
// Over the limit → 429 { error: { code: 'rate_limited' } } plus the standard RateLimit / Retry-After headers.
import type { Request } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { AppError } from '../lib/errors.js';

const tooMany = (message: string) => new AppError(429, 'rate_limited', message);

const ipOf = (req: Request) => ipKeyGenerator(req.ip ?? 'unknown');

/**
 * Login: 5 failed attempts per minute per IP + email. Keyed on both so one office IP (many staff behind one
 * router) does not lock everyone out, and one email cannot be guessed at from a single address. Successful
 * logins do not count.
 */
export const loginLimiter = () =>
  rateLimit({
    windowMs: 60_000,
    limit: 5,
    skipSuccessfulRequests: true,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (req) => {
      const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase().slice(0, 254) : '';
      return `${ipOf(req)}|${email}`;
    },
    handler: (_req, res) => {
      res.status(429).json(tooMany('Too many attempts. Try again in a minute.').toBody());
    },
  });

/**
 * Login, second layer: 30 failed attempts per minute per IP whatever the email, against "password spraying"
 * (one common password tried on many emails). Loose enough for a clinic's shared office IP.
 */
export const loginIpLimiter = () =>
  rateLimit({
    windowMs: 60_000,
    limit: 30,
    skipSuccessfulRequests: true,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: ipOf,
    handler: (_req, res) => {
      res.status(429).json(tooMany('Too many attempts from this network. Try again in a minute.').toBody());
    },
  });

/** Signup: 10 new clinics per hour per IP, against scripted mass sign-ups. */
export const signupLimiter = () =>
  rateLimit({
    windowMs: 60 * 60_000,
    limit: 10,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: ipOf,
    handler: (_req, res) => {
      res.status(429).json(tooMany('Too many sign-ups from this network. Try again later.').toBody());
    },
  });
