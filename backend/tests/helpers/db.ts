// Database helpers for tests.
//   ownerClient() -> opdesk_test as opdesk_owner (DATABASE_URL_TEST): fixtures that the app role may not create
//   appClient()   -> opdesk_test as opdesk_app: the role the API uses, so RLS and grants are really tested
import pg from 'pg';
import { env } from '../../app/config/env.js';

/** A role's login URL pointed at the test database named in DATABASE_URL_TEST. */
function onTestDb(loginUrl: string): string {
  const testDb = new URL(env.DATABASE_URL_TEST as string).pathname;
  const url = new URL(loginUrl);
  url.pathname = testDb;
  return url.toString();
}
const appTestUrl = () => onTestDb(env.DATABASE_URL);

/** opdesk_test as opdesk_ai (read-only role of "Ask OPDesk"). */
export async function aiClient(): Promise<pg.Client> {
  if (!env.DATABASE_URL_READONLY) throw new Error('DATABASE_URL_READONLY is not set');
  const c = new pg.Client({ connectionString: onTestDb(env.DATABASE_URL_READONLY) });
  await c.connect();
  return c;
}

export async function ownerClient(): Promise<pg.Client> {
  const c = new pg.Client({ connectionString: env.DATABASE_URL_TEST });
  await c.connect();
  return c;
}

export async function appClient(): Promise<pg.Client> {
  const c = new pg.Client({ connectionString: appTestUrl() });
  await c.connect();
  return c;
}

/** Runs `fn` in a transaction with app.clinic_id (and optionally app.user_id) set locally, then commits. */
export async function inClinic<T>(
  c: pg.ClientBase,
  clinicId: string,
  fn: () => Promise<T>,
  userId?: string,
): Promise<T> {
  await c.query('begin');
  try {
    await c.query("select set_config('app.clinic_id', $1, true), set_config('app.user_id', $2, true)", [
      clinicId,
      userId ?? '',
    ]);
    const result = await fn();
    await c.query('commit');
    return result;
  } catch (err) {
    await c.query('rollback');
    throw err;
  }
}

/**
 * Creates a clinic as the owner (the app role has no INSERT on clinics; signup goes through signup_clinic()).
 * FORCE RLS applies to the owner too, so the id is taken from the identity sequence first and the
 * context is set to it before the insert.
 */
export async function createClinic(owner: pg.ClientBase, slug: string): Promise<string> {
  const { rows } = await owner.query<{ id: string }>(
    "select nextval(pg_get_serial_sequence('clinics', 'id'))::text as id",
  );
  const id = rows[0]?.id as string;
  await inClinic(owner, id, () =>
    owner.query(
      `insert into clinics (id, name, slug, city, state) overriding system value
       values ($1, $2, $3, 'Pune', 'Maharashtra')`,
      [id, `Clinic ${slug}`, slug],
    ),
  );
  return id;
}

/** Postgres error fields the tests assert on. */
export interface PgErrorShape {
  code?: string;
  constraint?: string;
  message: string;
}

export async function pgError(p: Promise<unknown>): Promise<PgErrorShape> {
  try {
    await p;
  } catch (err) {
    return err as PgErrorShape;
  }
  throw new Error('expected the query to fail, but it succeeded');
}
