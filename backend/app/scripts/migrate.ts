// npm run db:migrate            -> applies pending migrations to `opdesk`      (DATABASE_URL_OWNER)
// npm run db:migrate -- --test  -> applies pending migrations to `opdesk_test` (DATABASE_URL_TEST)
import { runMigrations } from './migrate-lib.js';
import { connectTarget, MIGRATIONS_DIR, runCli } from './db-target.js';

runCli(async () => {
  const target = await connectTarget(process.argv.slice(2));
  try {
    console.log(`Migrating ${target.database} as ${target.role} (${target.envKey})`);
    const result = await runMigrations(target.client, MIGRATIONS_DIR, (line) => console.log(line));
    console.log(`${result.applied.length} applied, ${result.alreadyApplied} already up to date.`);
  } finally {
    await target.client.end();
  }
});
