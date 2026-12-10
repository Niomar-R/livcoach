import { readdirSync, existsSync } from 'node:fs';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrateDown, migrationsDir } from '../../scripts/migrate-down.js';
import { createScratchDatabase, runMigrateDeploy, type ScratchDatabase } from './helpers.js';

const migrations = readdirSync(migrationsDir, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .sort();

async function snapshot(url: string) {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    const tables = await c.query(
      `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname <> '_prisma_migrations' ORDER BY 1`,
    );
    const funcs = await c.query(
      `SELECT proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' ORDER BY 1`,
    );
    const policies = await c.query(`SELECT tablename, policyname FROM pg_policies ORDER BY 1, 2`);
    const constraints = await c.query(
      `SELECT cl.relname, co.conname FROM pg_constraint co
       JOIN pg_class cl ON cl.oid = co.conrelid
       JOIN pg_namespace n ON n.oid = cl.relnamespace
       WHERE n.nspname = 'public' AND cl.relname <> '_prisma_migrations' ORDER BY 1, 2`,
    );
    const applied = await c.query(`SELECT migration_name FROM _prisma_migrations ORDER BY 1`);
    return {
      tables: tables.rows,
      funcs: funcs.rows,
      policies: policies.rows,
      constraints: constraints.rows,
      applied: applied.rows.map((r) => r.migration_name),
    };
  } finally {
    await c.end();
  }
}

describe('migraties: lege database, up, down, up', () => {
  let scratch: ScratchDatabase;
  beforeAll(async () => {
    scratch = await createScratchDatabase(false);
  });
  afterAll(() => scratch?.drop());

  it('elke migratiemap heeft migration.sql en down.sql', () => {
    expect(migrations.length).toBeGreaterThan(0);
    for (const m of migrations) {
      expect(existsSync(`${migrationsDir}/${m}/migration.sql`), m).toBe(true);
      expect(existsSync(`${migrationsDir}/${m}/down.sql`), m).toBe(true);
    }
  });

  it('up -> down -> up slaagt en geeft hetzelfde schema', async () => {
    runMigrateDeploy(scratch.urls.migrate);
    const first = await snapshot(scratch.urls.migrate);
    expect(first.applied).toEqual(migrations);
    expect(first.tables.map((t) => t.relname)).toEqual(
      expect.arrayContaining([
        'audit_logs',
        'outbox_events',
        'platform_admins',
        'tenant_branding',
        'tenant_settings',
        'tenants',
        'users',
        'role_permissions',
        'subscriptions',
        'module_entitlements',
        'idempotency_keys',
        'file_assets',
        'file_access_grants',
        'clients',
        'client_profiles',
        'client_goals',
        'intake_forms',
        'intake_form_versions',
        'intake_questions',
        'client_intakes',
        'intake_answers',
        'client_notes',
        'client_documents',
        'client_preferences',
        'client_consents',
        'client_status_history',
      ]),
    );
    // Platformtabellen (zonder tenant_id) hebben geen RLS; alle andere tabellen wel, geforceerd.
    const platformOnly = [
      'permissions',
      'platform_admin_sessions',
      'platform_admins',
      'subscription_plans',
    ];
    expect(
      first.tables
        .filter((t) => !platformOnly.includes(t.relname))
        .every((t) => t.relrowsecurity && t.relforcerowsecurity),
    ).toBe(true);

    const reverted = await migrateDown(scratch.urls.migrate, migrations.length);
    expect(reverted).toEqual([...migrations].reverse());
    const empty = await snapshot(scratch.urls.migrate);
    expect(empty).toEqual({ tables: [], funcs: [], policies: [], constraints: [], applied: [] });

    runMigrateDeploy(scratch.urls.migrate);
    expect(await snapshot(scratch.urls.migrate)).toEqual(first);
  });
});
