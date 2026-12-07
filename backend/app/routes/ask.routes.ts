// /api/v1/ask. Owner and admin only. Questions are not written to the request log (backend/CLAUDE.md).
import { Router } from 'express';
import { z } from 'zod';
import { ADMIN_ROLES } from '../lib/session.js';
import { authOf, requireAuth, requireRole } from '../middleware/auth.js';
import { validate, validated } from '../middleware/validate.js';
import * as ask from '../services/ask.service.js';

const adminOnly = requireRole(...ADMIN_ROLES);
const Question = z.object({ question: z.string().trim().min(3, 'Ask a question').max(300, 'Keep the question under 300 characters') });

export function askRouter() {
  const r = Router();
  r.post('/ask', requireAuth, adminOnly, validate({ body: Question }), async (req, res) => res.json(await ask.ask(authOf(req), validated<typeof Question>(req, 'body').question)));
  r.get('/ask/history', requireAuth, adminOnly, async (req, res) => res.json({ items: await ask.history(authOf(req)) }));
  r.get('/ask/suggestions', requireAuth, adminOnly, (_req, res) => res.json({ items: ask.suggestions() }));
  return r;
}
