import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// Echte PostgreSQL en Redis, geen mocks. Vereist DATABASE_URL_APP/_PLATFORM/_MIGRATE en REDIS_*.
export default defineConfig({
  test: {
    include: ['test/int/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
  plugins: [
    swc.vite({
      jsc: {
        target: 'es2023',
        parser: { syntax: 'typescript', decorators: true },
        transform: { legacyDecorator: true, decoratorMetadata: true },
      },
    }),
  ],
});
