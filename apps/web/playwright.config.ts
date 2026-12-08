import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';
import {
  SINK_HTTP_PORT,
  SINK_SMTP_PORT,
  WEB_PORT,
  apiDir,
  apiEnv,
  repoRoot,
  workerEnv,
} from './e2e/env';

// Rooktest van Trainer Web tegen een echte API, PostgreSQL, Redis, objectopslag, ClamAV en workers (geen mocks).
// Vereist: gebouwde API, workers en web (`pnpm build`), gemigreerde database en de diensten uit
// `docker compose -f infrastructure/docker/docker-compose.yml up -d postgres redis objectstorage clamav`.
// Elke onderneming draait op haar eigen subdomein `<slug>.localhost:3000`; Chromium lost dat zelf op.
export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.spec.ts',
  timeout: 120_000,
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: { trace: 'retain-on-failure', locale: 'nl-NL', timezoneId: 'Europe/Amsterdam' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'node e2e/mail-sink.mjs',
      env: { SINK_SMTP_PORT: String(SINK_SMTP_PORT), SINK_HTTP_PORT: String(SINK_HTTP_PORT) },
      wait: { stdout: /\[mail-sink\] gestart/u },
      reuseExistingServer: false,
    },
    {
      command: 'node dist/main.js',
      cwd: apiDir,
      env: apiEnv,
      url: 'http://127.0.0.1:4000/api/v1/health',
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: 'node dist/main.js',
      cwd: path.join(repoRoot, 'services/workers'),
      env: workerEnv,
      wait: { stdout: /\[workers\] gestart/u },
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: `pnpm exec next start --port ${WEB_PORT.toString()}`,
      cwd: process.cwd(),
      env: {
        API_INTERNAL_URL: 'http://127.0.0.1:4000',
        S3_ENDPOINT: apiEnv.S3_ENDPOINT as string,
        S3_PUBLIC_BASE: apiEnv.S3_PUBLIC_BASE as string,
        TRAINER_WEB_BASE_DOMAIN: 'localhost',
      },
      wait: { stdout: /Ready in/u },
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
