// npm run db:seed [-- --test]
// Placeholder until T1.10, which writes the real seed (3 clinics, doctors, 2,000 Faker en_IN patients,
// 12 months of visits). It inserts nothing and exits with code 1 so no script mistakes it for a seeded DB.
import { runCli } from './db-target.js';

runCli(async () => {
  throw new Error('db:seed is not implemented yet (task T1.10). Nothing was inserted.');
});
