// Vitest global setup: before the test run, rebuild opdesk_test from the migrations so every run starts
// from the same schema with no leftover rows. Connects as the owner (DATABASE_URL_TEST).
import pg from 'pg';
import { resetPublicSchema } from '../../app/scripts/db-admin.js';
import { MIGRATIONS_DIR } from '../../app/scripts/db-target.js';
import { runMigrations } from '../../app/scripts/migrate-lib.js';

export default async function setup(): Promise<void> {
  process.env.NODE_ENV = 'test';
  const { env } = await import('../../app/config/env.js');
  const client = new pg.Client({ connectionString: env.DATABASE_URL_TEST });
  await client.connect();
  try {
    const { rows } = await client.query<{ db: string }>('select current_database() as db');
    if (!rows[0]?.db.endsWith('_test')) {
      throw new Error(`Test setup refuses to reset ${rows[0]?.db}: DATABASE_URL_TEST must point at a *_test database`);
    }
    await resetPublicSchema(client);
    await runMigrations(client, MIGRATIONS_DIR);
  } finally {
    await client.end();
  }
}
