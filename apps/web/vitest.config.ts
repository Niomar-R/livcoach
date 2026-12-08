import { defineConfig } from 'vitest/config';

// Unit-tests staan naast de bron; de Playwright-rooktest in e2e/ draait met `pnpm test:e2e`.
export default defineConfig({ test: { include: ['src/**/*.test.ts'], passWithNoTests: true } });
