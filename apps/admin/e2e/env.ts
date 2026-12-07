import path from 'node:path';

// Playwright draait vanuit apps/admin.
export const repoRoot = path.resolve(process.cwd(), '../..');
export const apiDir = path.join(repoRoot, 'apps/api');

const dev = (role: string) => `postgresql://${role}:${role}_dev@127.0.0.1:5432/livcoach`;

/** Omgeving van de API voor de rooktest: alleen ontwikkelwaarden (zelfde als .env.example). */
export const apiEnv: Record<string, string> = {
  API_PORT: '4000',
  API_CORS_ORIGINS: 'http://localhost:3001',
  COOKIE_SECURE: 'false',
  CSRF_SECRET: 'e2e-only-csrf-secret-0123456789abcdef-0123',
  AUTH_ACCESS_SECRET: 'e2e-only-tenant-access-secret-0123456789abcdef',
  AUTH_PLATFORM_ACCESS_SECRET: 'e2e-only-platform-access-secret-0123456789ab',
  MFA_ENCRYPTION_KEY: Buffer.alloc(32, 3).toString('base64'),
  OUTBOX_SECRET_KEY: Buffer.alloc(32, 4).toString('base64'),
  ARGON2_MEMORY_KIB: '8192',
  DATABASE_URL_APP: process.env.DATABASE_URL_APP ?? dev('livcoach_app'),
  DATABASE_URL_PLATFORM: process.env.DATABASE_URL_PLATFORM ?? dev('livcoach_platform'),
  REDIS_HOST: process.env.REDIS_HOST ?? '127.0.0.1',
  REDIS_PORT: process.env.REDIS_PORT ?? '6379',
};
