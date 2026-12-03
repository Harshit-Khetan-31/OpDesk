// Gives every request an id, sends it back as X-Request-Id and lets pino-http log it (app.ts genReqId).
// A client-sent X-Request-Id is kept only if it is a UUID, so a caller cannot inject text into our logs.
import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      requestId: string;
    }
  }
}

export const requestId: RequestHandler = (req, res, next) => {
  const incoming = req.get('x-request-id');
  const id = incoming && UUID.test(incoming) ? incoming.toLowerCase() : randomUUID();
  req.requestId = id;
  res.setHeader('X-Request-Id', id);
  next();
};
