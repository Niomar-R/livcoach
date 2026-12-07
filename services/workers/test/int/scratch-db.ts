import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const dev = (role: string) => `postgresql://${role}:${role}_dev@127.0.0.1:5432/livcoach`;
const migrateUrl = process.env.DATABASE_URL_MIGRATE ?? dev('livcoach_owner');
const databaseDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../../database',
);
const withDb = (url: string, db: string) => {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
};

export interface ScratchDatabase {
  urls: { migrate: string; app: string; platform: string; worker: string };
  drop(): Promise<void>;
}

/** Eigen gemigreerde testdatabase (zelfde aanpak als database/tests/db/helpers.ts). */
export async function createScratchDatabase(): Promise<ScratchDatabase> {
  const name = `livcoach_test_${randomBytes(6).toString('hex')}`;
  const admin = new pg.Client({ connectionString: migrateUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();
  const urls = {
    migrate: withDb(migrateUrl, name),
    app: withDb(process.env.DATABASE_URL_APP ?? dev('livcoach_app'), name),
    platform: withDb(process.env.DATABASE_URL_PLATFORM ?? dev('livcoach_platform'), name),
    worker: withDb(process.env.DATABASE_URL_WORKER ?? dev('livcoach_worker'), name),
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
  return {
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
      const c = new pg.Client({ connectionString: migrateUrl });
      await c.connect();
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
      await c.end();
    },
  };
}
