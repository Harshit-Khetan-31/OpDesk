// Shared by the db:* scripts: picks the database to work on and connects as the schema owner.
//   (no flag)  DATABASE_URL_OWNER  -> the dev database `opdesk`, role opdesk_owner
//   --test     DATABASE_URL_TEST   -> `opdesk_test`, role opdesk_owner
// The running API never uses these URLs (it connects as opdesk_app, see app/db/pool.ts).
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { env } from '../config/env.js';

/** backend/db/migrations (works from app/scripts and from dist/scripts). */
export const MIGRATIONS_DIR = fileURLToPath(new URL('../../db/migrations/', import.meta.url));

export interface DbTarget {
  client: pg.Client;
  database: string;
  role: string;
  envKey: 'DATABASE_URL_OWNER' | 'DATABASE_URL_TEST';
}

export async function connectTarget(argv: string[]): Promise<DbTarget> {
  const envKey = argv.includes('--test') ? 'DATABASE_URL_TEST' : 'DATABASE_URL_OWNER';
  const url = env[envKey];
  if (!url) throw new Error(`${envKey} is not set in secrets/.env`);

  const client = new pg.Client({ connectionString: url, application_name: 'opdesk-db-script' });
  await client.connect();
  const { rows } = await client.query<{ database: string; role: string }>(
    'select current_database() as database, current_user as role',
  );
  const info = rows[0];
  if (!info) throw new Error('could not read current_database()');
  return { client, database: info.database, role: info.role, envKey };
}

/** Runs `main` and turns any error into a short message and exit code 1 (no stack trace, no secrets). */
export function runCli(main: () => Promise<void>): void {
  main().then(
    () => process.exit(0),
    (err: unknown) => {
      console.error(`\n${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    },
  );
}
