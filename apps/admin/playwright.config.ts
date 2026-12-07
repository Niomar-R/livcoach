import { defineConfig, devices } from '@playwright/test';
import { apiDir, apiEnv } from './e2e/env';

// Rooktest van de Control Plane tegen een echte API, PostgreSQL en Redis (geen mocks).
// Vereist: gebouwde API (`pnpm --filter @livcoach/api build`), gebouwde admin (`pnpm --filter @livcoach/admin build`),
// gemigreerde database en Redis. Lokaal: `docker compose -f infrastructure/docker/docker-compose.yml up -d postgres redis`.
export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.spec.ts',
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL: 'http://localhost:3001',
    trace: 'retain-on-failure',
    locale: 'nl-NL',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'node dist/main.js',
      cwd: apiDir,
      env: apiEnv,
      url: 'http://127.0.0.1:4000/api/v1/health',
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: 'pnpm exec next start --port 3001',
      cwd: process.cwd(),
      env: { API_INTERNAL_URL: 'http://127.0.0.1:4000' },
      url: 'http://localhost:3001/login',
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
