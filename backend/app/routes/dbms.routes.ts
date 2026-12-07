// /api/v1/dbms: overview + live demos. Owner only, and only with DEMO_MODE=true. Contract: API.md "Audit and DBMS demo".
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { env } from '../config/env.js';
import { AppError } from '../lib/errors.js';
import { authOf, requireAuth, requireRole } from '../middleware/auth.js';
import { validate, validated } from '../middleware/validate.js';
import * as dbms from '../services/dbms.service.js';

const demoOn: RequestHandler = (_req, _res, next) => {
  if (!env.DEMO_MODE) throw new AppError(403, 'forbidden', 'Demos are turned off. Set DEMO_MODE=true on the server to run them.');
  next();
};
const guard = [requireAuth, requireRole('owner'), demoOn] as const;
const Explain = z.object({ queryId: z.enum(dbms.EXPLAIN_QUERIES, { message: 'Choose day-list or payments-range' }) });

let running = false;
/** One demo at a time: they open many connections or hold locks, so a second click waits for the first. */
async function once<T>(fn: () => Promise<T>): Promise<T> {
  if (running) throw new AppError(409, 'conflict', 'Another demo is still running. Try again in a moment.');
  running = true;
  try {
    return await fn();
  } finally {
    running = false;
  }
}

export function dbmsRouter() {
  const r = Router();
  r.get('/dbms/overview', ...guard, async (req, res) => res.json(await dbms.overview(authOf(req))));
  r.post('/dbms/demo/concurrency', ...guard, async (req, res) => res.json(await once(() => dbms.concurrencyDemo(authOf(req)))));
  r.post('/dbms/demo/rollback', ...guard, async (req, res) => res.json(await once(() => dbms.rollbackDemo(authOf(req)))));
  r.post('/dbms/demo/explain', ...guard, validate({ body: Explain }), async (req, res) =>
    res.json(await once(() => dbms.explainDemo(authOf(req), validated<typeof Explain>(req, 'body').queryId))));
  r.post('/dbms/demo/rls', ...guard, async (req, res) => res.json(await once(() => dbms.rlsDemo(authOf(req)))));
  return r;
}
