// Builds the Express app. Exported for tests (supertest); server.ts is what listens on a port.
import { randomUUID } from 'node:crypto';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type ErrorRequestHandler } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { env } from './config/env.js';
import { pingDatabase } from './db/pool.js';
import { logger } from './lib/logger.js';
import { API_VERSION } from './lib/version.js';

export function createApp() {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1); // Render puts one proxy in front of the app

  app.use(
    pinoHttp({
      logger,
      genReqId: (req, res) => {
        const id = randomUUID();
        res.setHeader('X-Request-Id', id);
        return id;
      },
      // Log method, URL and status only: request bodies may contain patient data.
      serializers: {
        req: (req: { id: unknown; method: string; url: string }) => ({ id: req.id, method: req.method, url: req.url }),
        res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
      },
    }),
  );
  app.use(helmet());
  app.use(cors({ origin: env.CORS_ORIGIN, credentials: true }));
  app.use(cookieParser());
  app.use(express.json({ limit: '100kb' }));

  // GET /health (public, outside /api/v1). Contract: contracts/API.md "Health".
  app.get('/health', async (_req, res) => {
    const dbUp = await pingDatabase();
    res.status(dbUp ? 200 : 503).json({ ok: dbUp, db: dbUp ? 'up' : 'down', version: API_VERSION });
  });

  // /api/v1 routers are mounted here from T2.2 onward.

  // Unknown route → contract error shape.
  app.use((_req, res) => {
    res.status(404).json({ error: { code: 'not_found', message: 'Not found.' } });
  });

  // Last-resort error handler. T2.1 replaces it with the full AppError / SQLSTATE mapper.
  const errorHandler: ErrorRequestHandler = (err: unknown, req, res, _next) => {
    // express.json() reports malformed JSON as a 400 with type 'entity.parse.failed'.
    if (typeof err === 'object' && err !== null && (err as { type?: string }).type === 'entity.parse.failed') {
      res.status(400).json({ error: { code: 'invalid', message: 'The request body is not valid JSON.' } });
      return;
    }
    req.log.error({ err: { message: err instanceof Error ? err.message : String(err) } }, 'unhandled error');
    res.status(500).json({ error: { code: 'internal', message: 'Something went wrong.' } });
  };
  app.use(errorHandler);

  return app;
}
