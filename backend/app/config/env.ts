// Loads secrets/.env (two folders above backend/app/config, i.e. <repo>/secrets/.env) and validates it.
// In production (Render) there is no file; the variables come from the dashboard instead.
// Every other module reads configuration from the exported `env`, never from process.env directly.
import { fileURLToPath } from 'node:url';
import { config } from 'dotenv';
import { z } from 'zod';

// backend/app/config/env.ts and backend/dist/config/env.js are both 3 levels below the repo root.
const envFile = fileURLToPath(new URL('../../../secrets/.env', import.meta.url));
// override: false (default) keeps values already set by the shell or by vitest (NODE_ENV=test).
config({ path: envFile, quiet: true });

const emptyToUndefined = (v: unknown) => (v === '' ? undefined : v);
const optionalString = z.preprocess(emptyToUndefined, z.string().min(1).optional());

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  CORS_ORIGIN: z.string().min(1),

  DATABASE_URL: z.string().min(1),          // role opdesk_app: runtime queries
  DATABASE_URL_OWNER: optionalString,       // role opdesk_owner: migrations only (T1.3)
  DATABASE_URL_READONLY: optionalString,    // role opdesk_ai: Ask OPDesk only (T7.1)
  DATABASE_URL_TEST: optionalString,        // opdesk_test database, used when NODE_ENV=test

  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),

  AI_MODE: z.enum(['mock', 'live']).default('mock'),
  ANTHROPIC_API_KEY: optionalString,
  ANTHROPIC_MODEL: optionalString,
  NOTIFY_PROVIDER: z.enum(['mock', 'whatsapp']).default('mock'),
  WHATSAPP_API_URL: optionalString,
  WHATSAPP_API_TOKEN: optionalString,
  DEMO_MODE: z.preprocess(emptyToUndefined, z.enum(['true', 'false']).default('false')).transform((v) => v === 'true'),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  // Print only the key names and the problem, never the values.
  const problems = parsed.error.issues.map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`).join('\n');
  throw new Error(`Invalid environment (check secrets/.env):\n${problems}`);
}

const data = parsed.data;
if (data.NODE_ENV === 'test' && !data.DATABASE_URL_TEST) {
  throw new Error('Invalid environment: DATABASE_URL_TEST is required when NODE_ENV=test');
}

export const env = data;
export type Env = typeof env;

/**
 * The connection string the API uses: DATABASE_URL (role opdesk_app). Under `NODE_ENV=test` it keeps the
 * opdesk_app login but points at the database named in DATABASE_URL_TEST, so API tests run with the same
 * role, grants and Row-Level Security as production. (DATABASE_URL_TEST itself logs in as the owner, which
 * can read every clinic; using it here would make tenant-isolation tests pass for the wrong reason.)
 */
function onTestDatabase(loginUrl: string, testUrl: string): string {
  const url = new URL(loginUrl);
  url.pathname = new URL(testUrl).pathname;
  return url.toString();
}
export const appDatabaseUrl: string =
  data.NODE_ENV === 'test' ? onTestDatabase(data.DATABASE_URL, data.DATABASE_URL_TEST as string) : data.DATABASE_URL;
