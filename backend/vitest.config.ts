import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // Tests share one database (opdesk_test), so files run one at a time.
    fileParallelism: false,
  },
});
