import 'reflect-metadata';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { INestApplication, Type } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { openSecret, totpCode, totpStep } from '@livcoach/domain';
import { Redis } from 'ioredis';
import pg from 'pg';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/setup.js';
import { PlatformAuthService } from '../../src/modules/platform-identity/application/platform-auth.service.js';

const dev = (role: string) => `postgresql://${role}:${role}_dev@127.0.0.1:5432/livcoach`;
export const baseUrls = {
  migrate: process.env.DATABASE_URL_MIGRATE ?? dev('livcoach_owner'),
  app: process.env.DATABASE_URL_APP ?? dev('livcoach_app'),
  platform: process.env.DATABASE_URL_PLATFORM ?? dev('livcoach_platform'),
  worker: process.env.DATABASE_URL_WORKER ?? dev('livcoach_worker'),
};
const databaseDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../../database',
);
const withDb = (url: string, db: string) => {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
};

export const TEST_ENV: Record<string, string> = {
  AUTH_ACCESS_SECRET: 'test-tenant-access-secret-0123456789abcdef',
  AUTH_PLATFORM_ACCESS_SECRET: 'test-platform-access-secret-0123456789abc',
  MFA_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
  OUTBOX_SECRET_KEY: Buffer.alloc(32, 2).toString('base64'),
  CSRF_SECRET: 'test-csrf-secret-0123456789abcdef-0123456789',
  COOKIE_SECURE: 'false',
  API_CORS_ORIGINS: 'http://localhost:3001,http://localhost:3000',
  // Snel hashen in tests; productiewaarden staan in de configuratie.
  ARGON2_MEMORY_KIB: '8192',
  ARGON2_TIME_COST: '1',
  AUTH_RESET_REQUEST_MIN_MS: '50',
  RATE_LIMIT_LOGIN_IP_MAX: '10000',
  RATE_LIMIT_LOOKUP_IP_MAX: '10000',
  RATE_LIMIT_RESET_IP_MAX: '10000',
  RATE_LIMIT_ACCEPT_IP_MAX: '10000',
  RATE_LIMIT_REFRESH_IP_MAX: '10000',
  RATE_LIMIT_PLATFORM_LOGIN_IP_MAX: '10000',
  RATE_LIMIT_LOGO_IP_MAX: '10000',
  // Lokale objectopslag (SeaweedFS uit docker-compose); in CI dezelfde dienst op dezelfde poort.
  S3_ENDPOINT: process.env.S3_ENDPOINT ?? 'http://127.0.0.1:8333',
  S3_REGION: 'us-east-1',
  S3_ACCESS_KEY: process.env.S3_ACCESS_KEY ?? 'livcoach_dev',
  S3_SECRET_KEY: process.env.S3_SECRET_KEY ?? 'livcoach_dev_secret',
  S3_BUCKET: process.env.S3_BUCKET ?? 'livcoach-test',
};

export interface TestEnv {
  app: INestApplication;
  urls: { migrate: string; app: string; platform: string; worker: string };
  redis: Redis;
  close(): Promise<void>;
}

/** Eigen gemigreerde testdatabase + volledige Nest-applicatie op echte PostgreSQL en Redis. */
export async function createTestEnv(
  overrides: Record<string, string> = {},
  extra: { controllers?: Type<unknown>[] } = {},
): Promise<TestEnv> {
  const name = `livcoach_test_${randomBytes(6).toString('hex')}`;
  const admin = new pg.Client({ connectionString: baseUrls.migrate });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();
  const urls = {
    migrate: withDb(baseUrls.migrate, name),
    app: withDb(baseUrls.app, name),
    platform: withDb(baseUrls.platform, name),
    worker: withDb(baseUrls.worker, name),
  };
  const owner = new pg.Client({ connectionString: urls.migrate });
  await owner.connect();
  await owner.query('REVOKE ALL ON SCHEMA public FROM PUBLIC');
  await owner.query(
    'GRANT USAGE ON SCHEMA public TO livcoach_app, livcoach_platform, livcoach_worker',
  );
  await owner.end();
  execFileSync(path.join(databaseDir, 'node_modules/.bin/prisma'), ['migrate', 'deploy'], {
    cwd: databaseDir,
    env: { ...process.env, DATABASE_URL_MIGRATE: urls.migrate },
    stdio: 'pipe',
  });

  Object.assign(process.env, TEST_ENV, overrides, {
    DATABASE_URL_APP: urls.app,
    DATABASE_URL_PLATFORM: urls.platform,
  });
  const redis = new Redis({
    host: process.env.REDIS_HOST ?? '127.0.0.1',
    port: Number(process.env.REDIS_PORT ?? 6379),
  });
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
    controllers: extra.controllers ?? [],
  }).compile();
  const app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  return {
    app,
    urls,
    redis,
    async close() {
      await app.close();
      await redis.quit();
      // Via een pooler houden serververbindingen van andere rollen de database bezet: eerst de pool sluiten.
      if (process.env.POOLER_ADMIN_URL) {
        const pool = new pg.Client({ connectionString: process.env.POOLER_ADMIN_URL });
        await pool.connect();
        try {
          await pool.query(`KILL ${name}`);
        } catch {
          // geen pool voor deze database: niets te sluiten
        } finally {
          await pool.end();
        }
      }
      const c = new pg.Client({ connectionString: baseUrls.migrate });
      await c.connect();
      // Een server-backend verdwijnt pas kort nadat de client de verbinding sluit. `DROP ... WITH (FORCE)`
      // mag backends van andere rollen niet beëindigen (permission denied to terminate process, vooral
      // op een trage CI-runner), dus eerst wachten tot er geen sessies meer zijn.
      let remaining = 0;
      for (let i = 0; i < 150; i += 1) {
        const { rows } = await c.query(
          'SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()',
          [name],
        );
        remaining = (rows[0] as { n: number }).n;
        if (remaining === 0) break;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      if (remaining > 0) {
        // Een verbinding is niet gesloten (lek in de test of de app). Laat zien welke, zodat het lek
        // te vinden is, en ruim daarna op met de beheerdersrol van de testdatabase als die er is.
        const { rows } = await c.query(
          `SELECT usename, application_name, state, left(query, 120) AS query
             FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
          [name],
        );
        console.warn(`[test-db] ${remaining} open sessie(s) op ${name} na 15 s:`, rows);
      }
      const adminUrl = process.env.TEST_DATABASE_ADMIN_URL;
      if (remaining > 0 && adminUrl) {
        await c.end();
        const su = new pg.Client({ connectionString: adminUrl });
        await su.connect();
        try {
          await su.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
        } finally {
          await su.end();
        }
      } else {
        await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
        await c.end();
      }
    },
  };
}

export async function flushRateLimits(redis: Redis): Promise<void> {
  const keys = await redis.keys('rl:*');
  if (keys.length) await redis.del(...keys);
}

/** Leest ontvanger en token uit onverwerkte outbox-events, zoals de mailworker dat doet. */
/**
 * Geheimen van outbox-events die een test-relay al heeft verwerkt. Bij verwerken wordt het geheim uit
 * de outbox gewist; zonder dit register mist een test die de mail leest een uitnodiging zodra een
 * meelopende relay (bijv. `startFileWorkers`) het event eerder oppakt dan de test.
 */
export const relayedOutboxSecrets = new Map<string, string>();

export async function readOutboxSecrets(
  ownerUrl: string,
  eventType: string,
): Promise<{ to: string; token: string; tenantName: string; eventId: string }[]> {
  const c = new pg.Client({ connectionString: ownerUrl });
  await c.connect();
  try {
    const { rows } = await c.query(
      `SELECT id, payload FROM outbox_events WHERE event_type = $1 ORDER BY created_at`,
      [eventType],
    );
    const key = Buffer.from(TEST_ENV.OUTBOX_SECRET_KEY as string, 'base64');
    return rows.flatMap((r) => {
      const secret =
        (r.payload.secret as string | undefined) ?? relayedOutboxSecrets.get(r.id as string);
      if (!secret) return [];
      return [
        {
          eventId: r.id as string,
          ...(JSON.parse(openSecret(secret, key, 'outbox.v1')) as {
            to: string;
            token: string;
            tenantName: string;
          }),
        },
      ];
    });
  } finally {
    await c.end();
  }
}

/** Voert SQL uit als `livcoach_owner` (alleen voor het inspecteren van testresultaten; RLS geldt ook voor de eigenaar). */
export async function queryOwner<T extends pg.QueryResultRow = pg.QueryResultRow>(
  ownerUrl: string,
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  const c = new pg.Client({ connectionString: ownerUrl });
  await c.connect();
  try {
    return (await c.query<T>(sql, params)).rows;
  } finally {
    await c.end();
  }
}

/** Maakt een platformbeheerder aan en logt in via de echte endpoints (met TOTP). Geeft het toegangstoken en de beheerder-id. */
export async function platformAdminLogin(
  app: INestApplication,
  label = 'beheer',
): Promise<{ token: string; adminId: string; email: string }> {
  const email = `${label}-${randomBytes(3).toString('hex')}@example.com`;
  const password = 'control plane passphrase 42';
  const created = await app.get(PlatformAuthService).createAdmin({ email, password });
  const res = await request(app.getHttpServer())
    .post('/api/v1/platform/auth/login')
    .send({ email, password, totp: totpCode(created.totpSecret, totpStep(Date.now())) })
    .expect(200);
  return { token: (res.body as { accessToken: string }).accessToken, adminId: created.id, email };
}

export const ADMIN_ORIGIN = 'http://localhost:3001';
export const WEB_ORIGIN = 'http://localhost:3000';

/** Cookies uit een response als naam naar waarde. */
export function cookiesOf(res: request.Response): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of (res.headers['set-cookie'] as unknown as string[] | undefined) ?? []) {
    const pair = line.split(';')[0] ?? '';
    const index = pair.indexOf('=');
    out[pair.slice(0, index)] = pair.slice(index + 1);
  }
  return out;
}

/** De ruwe `Set-Cookie`-regel van één cookie (met attributen). */
export function setCookieLine(res: request.Response, name: string): string | undefined {
  return ((res.headers['set-cookie'] as unknown as string[] | undefined) ?? []).find((line) =>
    line.startsWith(`${name}=`),
  );
}

/** `Cookie`-header uit een cookiemap. */
export const cookieHeader = (jar: Record<string, string>): string =>
  Object.entries(jar)
    .map(([name, value]) => `${name}=${value}`)
    .join('; ');

/** Maakt een platformbeheerder aan en geeft e-mail, wachtwoord en een verse TOTP-code. */
export async function newPlatformAdmin(
  app: INestApplication,
  label = 'web',
): Promise<{ id: string; email: string; password: string; totp: () => string }> {
  const email = `${label}-${randomBytes(3).toString('hex')}@example.com`;
  const password = 'control plane passphrase 42';
  const created = await app.get(PlatformAuthService).createAdmin({ email, password });
  return {
    id: created.id,
    email,
    password,
    totp: () => totpCode(created.totpSecret, totpStep(Date.now())),
  };
}
