// PostgreSQL connection pool for the running API (role opdesk_app; opdesk_test under NODE_ENV=test).
// Runtime code never connects as opdesk_owner. The read-only AI pool is added in T7.1.
import pg from 'pg';
import { appDatabaseUrl } from '../config/env.js';
import { logger } from '../lib/logger.js';
import { closeAiPool } from '../ai/run.js';
import { queueHub } from '../realtime/queue.sse.js';

// A SQL `date` (OID 1082) has no time zone. node-postgres would turn it into a JS Date at local midnight,
// which shifts the day when serialised to JSON. Keep it as the 'YYYY-MM-DD' text Postgres sends.
pg.types.setTypeParser(1082, (value: string) => value);

export const appPool = new pg.Pool({
  connectionString: appDatabaseUrl,
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
  application_name: 'opdesk-api',
});

// An idle client can error (e.g. the server restarts). Log it instead of crashing the process.
appPool.on('error', (err) => {
  logger.error({ err: { message: err.message } }, 'idle postgres client error');
});

/** Runs `select 1`. Returns true if the database answered. */
export async function pingDatabase(): Promise<boolean> {
  try {
    const { rows } = await appPool.query<{ ok: number }>('select 1 as ok');
    return rows[0]?.ok === 1;
  } catch {
    return false;
  }
}

export async function closePools(): Promise<void> {
  await queueHub.close();
  await closeAiPool();
  await appPool.end();
}
