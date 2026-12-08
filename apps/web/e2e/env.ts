import { randomBytes } from 'node:crypto';
import path from 'node:path';

// Playwright draait vanuit apps/web.
export const repoRoot = path.resolve(process.cwd(), '../..');
export const apiDir = path.join(repoRoot, 'apps/api');

// Eén suffix per run, gedeeld met de workers van Playwright via de omgeving.
process.env.E2E_SUFFIX ??= randomBytes(3).toString('hex');
export const suffix = process.env.E2E_SUFFIX;

export const WEB_PORT = 3000;
export const SINK_SMTP_PORT = 1035;
export const SINK_HTTP_PORT = 1036;
export const slugA = `e2e-a-${suffix}`;
export const slugB = `e2e-b-${suffix}`;
export const originOf = (slug: string) => `http://${slug}.localhost:${WEB_PORT.toString()}`;
export const API_URL = 'http://127.0.0.1:4000/api/v1';

const dev = (role: string) => `postgresql://${role}:${role}_dev@127.0.0.1:5432/livcoach`;

/** Omgeving van de API voor de rooktest: alleen ontwikkelwaarden (zelfde als .env.example). */
export const apiEnv: Record<string, string> = {
  API_PORT: '4000',
  // Exacte oorsprongen van de twee testondernemingen (een wildcard op `localhost` is te breed).
  API_CORS_ORIGINS: `${originOf(slugA)},${originOf(slugB)}`,
  COOKIE_SECURE: 'false',
  CSRF_SECRET: 'e2e-only-csrf-secret-0123456789abcdef-0123',
  AUTH_ACCESS_SECRET: 'e2e-only-tenant-access-secret-0123456789abcdef',
  AUTH_PLATFORM_ACCESS_SECRET: 'e2e-only-platform-access-secret-0123456789ab',
  MFA_ENCRYPTION_KEY: Buffer.alloc(32, 3).toString('base64'),
  OUTBOX_SECRET_KEY: Buffer.alloc(32, 4).toString('base64'),
  ARGON2_MEMORY_KIB: '8192',
  DATABASE_URL_APP: process.env.DATABASE_URL_APP ?? dev('livcoach_app'),
  DATABASE_URL_PLATFORM: process.env.DATABASE_URL_PLATFORM ?? dev('livcoach_platform'),
  S3_ENDPOINT: process.env.S3_ENDPOINT ?? 'http://127.0.0.1:8333',
  S3_REGION: process.env.S3_REGION ?? 'us-east-1',
  S3_ACCESS_KEY: process.env.S3_ACCESS_KEY ?? 'livcoach_dev',
  S3_SECRET_KEY: process.env.S3_SECRET_KEY ?? 'livcoach_dev_secret',
  S3_BUCKET: process.env.S3_BUCKET ?? 'livcoach-dev',
  S3_FORCE_PATH_STYLE: 'true',
  // Eén vaste publieke opslaghost; de webapp stuurt het verkeer van elk tenantsubdomein er via `/storage` heen.
  S3_PUBLIC_BASE: `http://localhost:${WEB_PORT.toString()}/storage`,
  REDIS_HOST: process.env.REDIS_HOST ?? '127.0.0.1',
  REDIS_PORT: process.env.REDIS_PORT ?? '6379',
  // Alle verkeer komt van één IP: ruime limieten, zodat de test niet op rate limiting stuit.
  RATE_LIMIT_LOOKUP_IP_MAX: '1000',
  RATE_LIMIT_LOGIN_IP_MAX: '1000',
  RATE_LIMIT_LOGIN_ACCOUNT_MAX: '1000',
  RATE_LIMIT_REFRESH_IP_MAX: '1000',
  RATE_LIMIT_ACCEPT_IP_MAX: '1000',
  RATE_LIMIT_RESET_IP_MAX: '1000',
};

/** Omgeving van de workers: eigen databaserollen, opslag, ClamAV en de mail-ontvanger van de test. */
export const workerEnv: Record<string, string> = {
  ...apiEnv,
  DATABASE_URL_WORKER: process.env.DATABASE_URL_WORKER ?? dev('livcoach_worker'),
  CLAMAV_HOST: process.env.CLAMAV_HOST ?? '127.0.0.1',
  CLAMAV_PORT: process.env.CLAMAV_PORT ?? '3310',
  OUTBOX_POLL_MS: '500',
  SMTP_HOST: '127.0.0.1',
  SMTP_PORT: SINK_SMTP_PORT.toString(),
  PUBLIC_BASE_URL: `http://localhost:${WEB_PORT.toString()}`,
};
