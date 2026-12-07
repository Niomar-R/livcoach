import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

// Lokale ontwikkelwaarden (zelfde als .env.example); in CI komen ze uit de omgeving.
const DEV = 'postgresql://%ROLE%:%ROLE%_dev@127.0.0.1:5432/livcoach';
const dev = (role: string) => DEV.replaceAll('%ROLE%', role);

export const baseUrls = {
  migrate: process.env.DATABASE_URL_MIGRATE ?? dev('livcoach_owner'),
  app: process.env.DATABASE_URL_APP ?? dev('livcoach_app'),
  platform: process.env.DATABASE_URL_PLATFORM ?? dev('livcoach_platform'),
  worker: process.env.DATABASE_URL_WORKER ?? dev('livcoach_worker'),
};

export type Urls = typeof baseUrls;

const databaseDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function withDatabase(url: string, database: string): string {
  const u = new URL(url);
  u.pathname = `/${database}`;
  return u.toString();
}

export function runMigrateDeploy(migrateUrl: string): void {
  execFileSync(path.join(databaseDir, 'node_modules/.bin/prisma'), ['migrate', 'deploy'], {
    cwd: databaseDir,
    env: { ...process.env, DATABASE_URL_MIGRATE: migrateUrl },
    stdio: 'pipe',
  });
}

export interface ScratchDatabase {
  name: string;
  urls: Urls;
  drop(): Promise<void>;
}

/**
 * Maakt als `livcoach_owner` een lege, eigen testdatabase (geen restgegevens in de gedeelde
 * database) en geeft URL's per rol terug. Mirrort de schema-grants van de init-rollen.
 * Met `migrate: false` blijft de database leeg (voor de migratietest).
 */
export async function createScratchDatabase(migrate = true): Promise<ScratchDatabase> {
  const name = `livcoach_test_${randomBytes(6).toString('hex')}`;
  const admin = new pg.Client({ connectionString: baseUrls.migrate });
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE ${name}`);
  } finally {
    await admin.end();
  }
  const urls: Urls = {
    migrate: withDatabase(baseUrls.migrate, name),
    app: withDatabase(baseUrls.app, name),
    platform: withDatabase(baseUrls.platform, name),
    worker: withDatabase(baseUrls.worker, name),
  };
  const owner = new pg.Client({ connectionString: urls.migrate });
  await owner.connect();
  try {
    await owner.query('REVOKE ALL ON SCHEMA public FROM PUBLIC');
    await owner.query(
      'GRANT USAGE ON SCHEMA public TO livcoach_app, livcoach_platform, livcoach_worker',
    );
  } finally {
    await owner.end();
  }
  if (migrate) runMigrateDeploy(urls.migrate);
  return {
    name,
    urls,
    async drop() {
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
      try {
        // Een server-backend verdwijnt pas kort nadat de client de verbinding sluit. `DROP ... WITH (FORCE)`
        // mag backends van andere rollen niet beëindigen (permission denied to terminate process, vooral
        // op een trage CI-runner), dus eerst wachten tot er geen sessies meer zijn.
        for (let i = 0; i < 150; i += 1) {
          const { rows } = await c.query(
            'SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()',
            [name],
          );
          if ((rows[0] as { n: number }).n === 0) break;
          await new Promise((resolve) => setTimeout(resolve, 100));
        }

        await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      } finally {
        await c.end();
      }
    },
  };
}

export function uniqueSuffix(): string {
  return randomBytes(4).toString('hex');
}
