import { defineConfig } from 'vitest/config';

// Echte PostgreSQL en Redis. Vereist DATABASE_URL_*, REDIS_* en OUTBOX_SECRET_KEY.
export default defineConfig({
  test: {
    include: ['test/int/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
