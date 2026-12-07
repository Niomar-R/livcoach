import { defineConfig } from 'vitest/config';

// `pnpm test`: alleen tests zonder database. Databasetests: `pnpm test:db` (vitest.db.config.ts).
export default defineConfig({
  test: { include: ['src/**/*.test.ts'], exclude: ['tests/db/**', 'node_modules/**'] },
});
