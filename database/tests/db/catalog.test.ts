import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { baseUrls } from './helpers.js';

// Bewaking uit DATABASE_DESIGN.md §3.5: draait tegen de gemigreerde database (als applicatierol).
// Faalt zodra een tabel met tenant_id geen RLS, geen FORCE of geen policy heeft.
describe('catalogus: tenantisolatie aanwezig', () => {
  const pool = new pg.Pool({ connectionString: baseUrls.app, max: 1 });
  afterAll(() => pool.end());

  let tables: { table: string; rls: boolean; forced: boolean; policies: number }[];

  beforeAll(async () => {
    const { rows } = await pool.query(`
      SELECT c.relname AS table, c.relrowsecurity AS rls, c.relforcerowsecurity AS forced,
             (SELECT count(*)::int FROM pg_policy p WHERE p.polrelid = c.oid) AS policies,
             EXISTS (SELECT 1 FROM pg_attribute a
                     WHERE a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped)
               AS has_tenant_id
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
      ORDER BY c.relname`);
    tables = rows
      .filter((r) => r.has_tenant_id || r.table === 'tenants')
      .map((r) => ({ table: r.table, rls: r.rls, forced: r.forced, policies: r.policies }));
  });

  it('bevat de verwachte tenanttabellen (test is niet leeg)', () => {
    const names = tables.map((t) => t.table);
    expect(names).toEqual(
      expect.arrayContaining([
        'tenants',
        'tenant_settings',
        'tenant_branding',
        'users',
        'roles',
        'user_roles',
        'user_sessions',
        'password_reset_tokens',
        'tenant_invitations',
        'audit_logs',
        'security_events',
        'outbox_events',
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
        'coaching_packages',
        'client_packages',
        'appointments',
        'data_export_jobs',
        'data_deletion_jobs',
        'data_erasure_ledger',
      ]),
    );
  });

  it('elke tabel met tenant_id (en tenants zelf) heeft RLS, FORCE en minstens één policy', () => {
    const violations = tables.filter((t) => !t.rls || !t.forced || t.policies < 1);
    expect(violations).toEqual([]);
  });

  it('elke tabel met tenant_id heeft UNIQUE (tenant_id, id) (D-063)', async () => {
    const { rows } = await pool.query(`
      SELECT c.relname AS table
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r'
        AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'tenant_id')
        AND NOT EXISTS (
          SELECT 1 FROM pg_index i
          WHERE i.indrelid = c.oid AND i.indisunique
            AND (SELECT array_agg(a.attname::text ORDER BY k.ord)
                 FROM unnest(i.indkey) WITH ORDINALITY k(attnum, ord)
                 JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = k.attnum
                ) = ARRAY['tenant_id', 'id'])`);
    expect(rows).toEqual([]);
  });

  it('tabellen zonder tenant_id zijn expliciet platformbreed; de applicatierol leest er alleen `tenants` en `permissions`', async () => {
    const { rows } = await pool.query(`
      SELECT c.relname AS "table",
             has_any_column_privilege('livcoach_app', c.oid, 'SELECT, INSERT, UPDATE, REFERENCES') AS app_access,
             has_any_column_privilege('livcoach_app', c.oid, 'INSERT, UPDATE, REFERENCES') AS app_write
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname <> '_prisma_migrations'
        AND NOT EXISTS (SELECT 1 FROM pg_attribute a
                        WHERE a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped)
      ORDER BY 1`);
    expect(rows.map((r) => r.table)).toEqual([
      'permissions',
      'platform_admin_sessions',
      'platform_admins',
      'subscription_plans',
      'tenants',
    ]);
    // Alleen `tenants` (eigen rij, via RLS) en `permissions` (vaste lijst, alleen lezen) zijn bereikbaar.
    expect(rows.filter((r) => r.app_access).map((r) => r.table)).toEqual([
      'permissions',
      'tenants',
    ]);
    expect(rows.find((r) => r.table === 'permissions')?.app_write).toBe(false);
  });

  it('de applicatierol is geen superuser en heeft geen BYPASSRLS', async () => {
    const { rows } = await pool.query(
      `SELECT rolsuper, rolbypassrls, rolcreatedb, rolcreaterole FROM pg_roles WHERE rolname = current_user`,
    );
    expect(rows[0]).toEqual({
      rolsuper: false,
      rolbypassrls: false,
      rolcreatedb: false,
      rolcreaterole: false,
    });
  });
});
