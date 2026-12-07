// /api/v1/queue: today's queue, call-next, and the live SSE stream. Contract: contracts/API.md.
import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../lib/errors.js';
import { id } from '../lib/schemas.js';
import { STAFF_ROLES } from '../lib/session.js';
import { logger } from '../lib/logger.js';
import { authOf, requireAuth, requireRole } from '../middleware/auth.js';
import { validate, validated } from '../middleware/validate.js';
import { queueHub } from '../realtime/queue.sse.js';
import * as queue from '../services/queue.service.js';

const staffOnly = requireRole(...STAFF_ROLES);
const TodayQuery = z.object({ doctorId: id.optional() });
const DoctorParams = z.object({ doctorId: id });

/** Open streams per user in this process. Each holds a socket and a timer, so the number is capped. */
const MAX_STREAMS_PER_USER = 10;
const openStreams = new Map<string, number>();

export function queueRouter() {
  const r = Router();

  r.get('/queue/today', requireAuth, staffOnly, validate({ query: TodayQuery }), async (req, res) => {
    res.json({ doctors: await queue.getToday(authOf(req), validated<typeof TodayQuery>(req, 'query').doctorId) });
  });

  r.post('/queue/:doctorId/call-next', requireAuth, staffOnly, validate({ params: DoctorParams }), async (req, res) => {
    res.json(await queue.callNext(authOf(req), validated<typeof DoctorParams>(req, 'params').doctorId));
  });

  r.get('/queue/stream', requireAuth, staffOnly, async (req, res) => {
    const auth = authOf(req);
    const count = openStreams.get(auth.userId) ?? 0;
    if (count >= MAX_STREAMS_PER_USER) {
      throw new AppError(429, 'rate_limited', 'Too many open live connections. Close another tab and retry.');
    }
    openStreams.set(auth.userId, count + 1);

    let unsubscribe: (() => void) | undefined;
    let heartbeat: NodeJS.Timeout | undefined;
    let done = false;
    const cleanup = () => {
      if (done) return;
      done = true;
      if (heartbeat) clearInterval(heartbeat);
      unsubscribe?.();
      const left = (openStreams.get(auth.userId) ?? 1) - 1;
      if (left <= 0) openStreams.delete(auth.userId);
      else openStreams.set(auth.userId, left);
    };
    req.on('close', cleanup);

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no', // tell nginx-style proxies not to buffer the stream
    });
    res.flushHeaders(); // the browser sees the stream open now; ": connected" follows once LISTEN is active

    try {
      const stop = await queueHub.subscribe(
        auth.clinicId,
        (payload) => res.write(`event: queue\ndata: ${payload}\n\n`),
        () => res.write('event: resync\ndata: {}\n\n'),
      );
      if (done) stop();
      else unsubscribe = stop;
      // Only now is the clinic's channel being listened to: a client that acts after this line cannot miss an event.
      if (!done) res.write('retry: 3000\n: connected\n\n');
    } catch (err) {
      logger.error({ err: { message: (err as Error).message } }, 'queue stream could not subscribe');
      cleanup();
      res.end();
      return;
    }
    if (!done) heartbeat = setInterval(() => res.write(': ping\n\n'), queueHub.heartbeatMs);
  });

  return r;
}
