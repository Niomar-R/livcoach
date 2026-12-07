import { defineConfig } from 'vitest/config';

// Echte PostgreSQL, geen mocks. Vereist DATABASE_URL_APP/_PLATFORM/_MIGRATE en migraties toegepast.
export default defineConfig({
  test: {
    include: ['tests/db/**/*.test.ts'],
    // Bestanden delen één database en maken eigen tenants aan met unieke slugs; seriëel is eenvoudiger.
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
