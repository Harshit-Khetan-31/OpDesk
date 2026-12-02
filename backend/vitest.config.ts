import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // Rebuilds opdesk_test from the migrations once per run (tests/setup/db.ts).
    globalSetup: ['tests/setup/db.ts'],
    env: { NODE_ENV: 'test' },
    // Tests share one database (opdesk_test), so files run one at a time.
    fileParallelism: false,
  },
});
