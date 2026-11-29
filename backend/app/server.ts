// Starts the HTTP server on API_PORT and shuts down cleanly on Ctrl+C / SIGTERM (Render).
import { createApp } from './app.js';
import { env } from './config/env.js';
import { closePools } from './db/pool.js';
import { logger } from './lib/logger.js';

const server = createApp().listen(env.API_PORT, () => {
  logger.info(`OPDesk API listening on http://localhost:${env.API_PORT} (${env.NODE_ENV})`);
});

function shutdown(signal: string) {
  logger.info(`${signal} received, shutting down`);
  server.close(() => {
    closePools()
      .catch((err: unknown) => logger.error({ err }, 'error closing the database pool'))
      .finally(() => process.exit(0));
  });
  // If open connections keep the server alive, force exit after 10 s.
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
