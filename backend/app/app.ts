// Builds the Express app. Exported for tests (supertest); server.ts is what listens on a port.
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { env } from './config/env.js';
import { pingDatabase } from './db/pool.js';
import { logger } from './lib/logger.js';
import { API_VERSION } from './lib/version.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { requestId } from './middleware/requestId.js';
import { analyticsRouter } from './routes/analytics.routes.js';
import { appointmentsRouter } from './routes/appointments.routes.js';
import { authRouter } from './routes/auth.routes.js';
import { bedsRouter } from './routes/beds.routes.js';
import { billingRouter } from './routes/billing.routes.js';
import { askRouter } from './routes/ask.routes.js';
import { dbmsRouter } from './routes/dbms.routes.js';
import { consultationsRouter } from './routes/consultations.routes.js';
import { patientsRouter } from './routes/patients.routes.js';
import { queueRouter } from './routes/queue.routes.js';
import { setupRouter } from './routes/setup.routes.js';

export function createApp() {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1); // Render puts one proxy in front of the app

  app.use(requestId);
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => req.requestId,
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

  // /api/v1 routers (contracts/API.md).
  app.use('/api/v1/auth', authRouter());
  app.use('/api/v1', setupRouter()); // /staff, /departments, /doctors
  app.use('/api/v1', patientsRouter()); // /patients
  app.use('/api/v1', appointmentsRouter()); // /appointments
  app.use('/api/v1', queueRouter()); // /queue
  app.use('/api/v1', billingRouter()); // /invoices
  app.use('/api/v1', bedsRouter()); // /wards, /admissions
  app.use('/api/v1', askRouter()); // /ask (owner, admin)
  app.use('/api/v1', dbmsRouter()); // /dbms (owner + DEMO_MODE)
  app.use('/api/v1', analyticsRouter()); // /analytics (owner, admin)
  app.use('/api/v1', consultationsRouter()); // /consultations, /catalog, /lab-tests, /lab-orders

  // Unknown route → 404, then every error → { error: { code, message, fields? } } (contracts/API.md "Errors").
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
