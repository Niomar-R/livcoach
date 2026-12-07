import 'reflect-metadata';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { openSecret } from '@livcoach/domain';
import { Redis } from 'ioredis';
import pg from 'pg';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/setup.js';

const dev = (role: string) => `postgresql://${role}:${role}_dev@127.0.0.1:5432/livcoach`;
export const baseUrls = {
  migrate: process.env.DATABASE_URL_MIGRATE ?? dev('livcoach_owner'),
  app: process.env.DATABASE_URL_APP ?? dev('livcoach_app'),
  platform: process.env.DATABASE_URL_PLATFORM ?? dev('livcoach_platform'),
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
};

export interface TestEnv {
  app: INestApplication;
  urls: { migrate: string; app: string; platform: string };
  redis: Redis;
  close(): Promise<void>;
}

/** Eigen gemigreerde testdatabase + volledige Nest-applicatie op echte PostgreSQL en Redis. */
export async function createTestEnv(overrides: Record<string, string> = {}): Promise<TestEnv> {
  const name = `livcoach_test_${randomBytes(6).toString('hex')}`;
  const admin = new pg.Client({ connectionString: baseUrls.migrate });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();
  const urls = {
    migrate: withDb(baseUrls.migrate, name),
    app: withDb(baseUrls.app, name),
    platform: withDb(baseUrls.platform, name),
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
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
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
      const c = new pg.Client({ connectionString: baseUrls.migrate });
      await c.connect();
      await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await c.end();
    },
  };
}

export async function flushRateLimits(redis: Redis): Promise<void> {
  const keys = await redis.keys('rl:*');
  if (keys.length) await redis.del(...keys);
}

/** Leest ontvanger en token uit onverwerkte outbox-events, zoals de mailworker dat doet. */
export async function readOutboxSecrets(
  ownerUrl: string,
  eventType: string,
): Promise<{ to: string; token: string; tenantName: string; eventId: string }[]> {
  const c = new pg.Client({ connectionString: ownerUrl });
  await c.connect();
  try {
    const { rows } = await c.query(
      `SELECT id, payload FROM outbox_events WHERE event_type = $1 AND processed_at IS NULL ORDER BY created_at`,
      [eventType],
    );
    const key = Buffer.from(TEST_ENV.OUTBOX_SECRET_KEY as string, 'base64');
    return rows.map((r) => ({
      eventId: r.id as string,
      ...(JSON.parse(openSecret(r.payload.secret as string, key, 'outbox.v1')) as {
        to: string;
        token: string;
        tenantName: string;
      }),
    }));
  } finally {
    await c.end();
  }
}
