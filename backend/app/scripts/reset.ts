// npm run db:reset -- --test  -> empties `opdesk_test`: drops and recreates the public schema.
// npm run db:reset            -> the same on `opdesk`, allowed only when NODE_ENV=development.
// Run db:migrate afterwards to rebuild the tables.
//
// Safety: refuses in production, and refuses any database whose name does not end in `_test`
// unless NODE_ENV=development. The database name is read from the server (current_database()),
// not parsed from the URL.
import { env } from '../config/env.js';
import { resetPublicSchema } from './db-admin.js';
import { connectTarget, runCli } from './db-target.js';

runCli(async () => {
  const target = await connectTarget(process.argv.slice(2));
  try {
    const isTestDb = target.database.endsWith('_test');
    if (env.NODE_ENV === 'production') {
      throw new Error(`Refusing to reset ${target.database}: NODE_ENV=production.`);
    }
    if (!isTestDb && env.NODE_ENV !== 'development') {
      throw new Error(
        `Refusing to reset ${target.database}: only databases ending in _test can be reset, ` +
          `or any database when NODE_ENV=development (it is ${env.NODE_ENV}). Use --test for opdesk_test.`,
      );
    }

    console.log(`Resetting ${target.database} as ${target.role}: dropping every table, view, function and type in public.`);
    await resetPublicSchema(target.client);
    console.log(`Reset done. Next: npm run db:migrate${isTestDb ? ' -- --test' : ''}`);
  } finally {
    await target.client.end();
  }
});
