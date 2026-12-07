import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAppDatabase, createPlatformDatabase } from '../../src/index.js';
import type { AppDatabase, PlatformDatabase } from '../../src/index.js';
import { createScratchDatabase, uniqueSuffix, type ScratchDatabase } from './helpers.js';

// Echte PostgreSQL, als livcoach_app (nooit als eigenaar), zonder mocks.
describe('tenantisolatie (RLS) op tenants, tenant_settings en tenant_branding', () => {
  let scratch: ScratchDatabase;
  let app: AppDatabase;
  let platform: PlatformDatabase;
  let raw: pg.Pool; // ruwe app-verbinding voor gedrag buiten withTenant
  let a: { id: string; slug: string; code: string };
  let b: { id: string; slug: string; code: string };

  beforeAll(async () => {
    scratch = await createScratchDatabase();
    app = createAppDatabase(scratch.urls.app);
    platform = createPlatformDatabase(scratch.urls.platform);
    raw = new pg.Pool({ connectionString: scratch.urls.app, max: 1 });
    const s = uniqueSuffix();
    const make = async (label: string, color: string, status = 'active') =>
      platform.transaction(async (tx) => {
        const slug = `${label}-${s}`;
        const code = `${label.toUpperCase()}${s}`;
        const t = await tx.tenant.create({
          data: { name: `Tenant ${label}`, slug, loginCode: code, status },
        });
        await tx.tenantSetting.create({
          data: { tenantId: t.id, key: 'locale', value: { v: label } },
        });
        await tx.tenantBranding.create({ data: { tenantId: t.id, primaryColor: color } });
        return { id: t.id, slug, code };
      });
    a = await make('alpha', '#112233');
    b = await make('beta', '#AABBCC', 'suspended');
  });

  afterAll(async () => {
    await raw?.end();
    await app?.disconnect();
    await platform?.disconnect();
    await scratch?.drop();
  });

  it('met context A ziet de app-rol alleen rijen van A, in alle drie tabellen', async () => {
    const seen = await app.withTenant(a.id, async (tx) => ({
      tenants: await tx.tenant.findMany(),
      settings: await tx.tenantSetting.findMany(),
      branding: await tx.tenantBranding.findMany(),
    }));
    expect(seen.tenants.map((t) => t.id)).toEqual([a.id]);
    expect(seen.settings.map((s) => s.tenantId)).toEqual([a.id]);
    expect(seen.branding.map((x) => x.tenantId)).toEqual([a.id]);
  });

  it('direct opvragen van een rij van B op id geeft niets', async () => {
    const found = await app.withTenant(a.id, async (tx) => ({
      tenant: await tx.tenant.findUnique({ where: { id: b.id } }),
      setting: await tx.tenantSetting.findFirst({ where: { tenantId: b.id } }),
      branding: await tx.tenantBranding.findFirst({ where: { tenantId: b.id } }),
    }));
    expect(found).toEqual({ tenant: null, setting: null, branding: null });
  });

  it('INSERT met tenant_id van B wordt geweigerd door de policy', async () => {
    await expect(
      app.withTenant(a.id, (tx) =>
        tx.tenantSetting.create({ data: { tenantId: b.id, key: 'x', value: 1 } }),
      ),
    ).rejects.toThrow(/row-level security|violates/i);
  });

  it('UPDATE en DELETE raken rijen van B niet', async () => {
    const result = await app.withTenant(a.id, async (tx) => ({
      updated: await tx.tenantSetting.updateMany({
        where: { tenantId: b.id },
        data: { value: { hacked: true } },
      }),
      deleted: await tx.tenantSetting.deleteMany({ where: { tenantId: b.id } }),
    }));
    expect(result.updated.count).toBe(0);
    expect(result.deleted.count).toBe(0);
    const still = await app.withTenant(b.id, (tx) => tx.tenantSetting.findMany());
    expect(still).toHaveLength(1);
    expect(still[0]?.value).toEqual({ v: 'beta' });
  });

  it('een eigen rij kan wel worden toegevoegd en gewijzigd (policy blokkeert niet te veel)', async () => {
    await app.withTenant(a.id, async (tx) => {
      await tx.tenantSetting.create({ data: { tenantId: a.id, key: 'theme', value: 'x' } });
      const r = await tx.tenantSetting.updateMany({
        where: { key: 'theme' },
        data: { value: 'y' },
      });
      expect(r.count).toBe(1);
    });
  });

  it('de app-rol kan tenants en tenant_branding niet schrijven (grants)', async () => {
    await expect(
      app.withTenant(a.id, (tx) => tx.tenant.update({ where: { id: a.id }, data: { name: 'x' } })),
    ).rejects.toThrow(/permission denied/i);
    await expect(
      app.withTenant(a.id, (tx) =>
        tx.tenantBranding.updateMany({ data: { primaryColor: '#000000' } }),
      ),
    ).rejects.toThrow(/permission denied/i);
    await expect(app.withTenant(a.id, (tx) => tx.tenantBranding.deleteMany())).rejects.toThrow(
      /permission denied/i,
    );
  });

  it('zonder context: 0 rijen', async () => {
    for (const table of ['tenants', 'tenant_settings', 'tenant_branding']) {
      const { rows } = await raw.query(`SELECT count(*)::int AS n FROM ${table}`);
      expect(rows[0].n, table).toBe(0);
    }
  });

  it('lege-string-context: 0 rijen (nullif)', async () => {
    const c = await raw.connect();
    try {
      await c.query('BEGIN');
      await c.query(`SELECT set_config('app.tenant_id', '', true)`);
      for (const table of ['tenants', 'tenant_settings', 'tenant_branding']) {
        const { rows } = await c.query(`SELECT count(*)::int AS n FROM ${table}`);
        expect(rows[0].n, table).toBe(0);
      }
      await c.query('COMMIT');
    } finally {
      c.release();
    }
  });

  it('ongeldige tenant-id wordt door withTenant geweigerd vóór er een query loopt', async () => {
    await expect(app.withTenant('', async () => 1)).rejects.toThrow(TypeError);
    await expect(app.withTenant("a'; --", async () => 1)).rejects.toThrow(TypeError);
  });

  it('context lekt niet via de pool naar een volgende transactie op dezelfde verbinding', async () => {
    // raw heeft max 1 verbinding: elke query hergebruikt dezelfde sessie.
    await raw.query('BEGIN');
    await raw.query(`SELECT set_config('app.tenant_id', $1, true)`, [a.id]);
    const inside = await raw.query('SELECT count(*)::int AS n FROM tenant_settings');
    expect(inside.rows[0].n).toBeGreaterThan(0);
    await raw.query('COMMIT');

    const after = await raw.query(`SELECT current_setting('app.tenant_id', true) AS v`);
    expect([null, '']).toContain(after.rows[0].v);
    const count = await raw.query('SELECT count(*)::int AS n FROM tenant_settings');
    expect(count.rows[0].n).toBe(0);
  });

  it('set_config buiten een transactie (autocommit) geldt alleen voor die ene statement', async () => {
    await raw.query(`SELECT set_config('app.tenant_id', $1, true)`, [a.id]);
    const { rows } = await raw.query('SELECT count(*)::int AS n FROM tenant_settings');
    expect(rows[0].n).toBe(0);
  });

  it('opeenvolgende withTenant-aanroepen zien alleen hun eigen onderneming', async () => {
    const results = await Promise.all(
      [a.id, b.id, a.id, b.id].map((id) =>
        app.withTenant(id, async (tx) =>
          (await tx.tenantSetting.findMany()).map((s) => s.tenantId),
        ),
      ),
    );
    expect(results.map((r) => [...new Set(r)])).toEqual([[a.id], [b.id], [a.id], [b.id]]);
  });

  it('de app-rol kan geen DDL uitvoeren en RLS niet wijzigen', async () => {
    const statements = [
      'CREATE TABLE ddl_probe (id int)',
      'ALTER TABLE tenant_settings DISABLE ROW LEVEL SECURITY',
      'ALTER TABLE tenant_settings NO FORCE ROW LEVEL SECURITY',
      'DROP POLICY tenant_isolation ON tenant_settings',
      'DROP TABLE tenant_settings',
      'CREATE POLICY p ON tenant_settings USING (true)',
      'CREATE FUNCTION ddl_probe() RETURNS int LANGUAGE sql AS $$ SELECT 1 $$',
      'TRUNCATE tenant_settings',
    ];
    for (const sql of statements) {
      await expect(raw.query(sql), sql).rejects.toThrow(/permission denied|must be owner/i);
    }
    const { rows } = await raw.query(
      `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
    );
    expect(rows[0]).toEqual({ rolsuper: false, rolbypassrls: false });
  });

  describe('opzoekfunctie vóór login', () => {
    it('vindt een onderneming op slug en op ondernemingscode en geeft alleen de toegestane velden', async () => {
      const bySlug = await app.lookupTenant({ slug: a.slug });
      const byCode = await app.lookupTenant({ loginCode: a.code });
      const expected = {
        id: a.id,
        name: 'Tenant alpha',
        status: 'active',
        primaryColor: '#112233',
        logoFileId: null,
      };
      expect(bySlug).toEqual(expected);
      expect(byCode).toEqual(expected);
      expect(Object.keys(bySlug ?? {}).sort()).toEqual([
        'id',
        'logoFileId',
        'name',
        'primaryColor',
        'status',
      ]);
    });

    it('geeft ook de status van een geblokkeerde onderneming; onbekend geeft null', async () => {
      expect((await app.lookupTenant({ slug: b.slug }))?.status).toBe('suspended');
      expect(await app.lookupTenant({ slug: 'bestaat-niet' })).toBeNull();
      expect(await app.lookupTenant({ loginCode: '' })).toBeNull();
    });

    it('de ruwe functie levert exact vijf kolommen', async () => {
      const r = await raw.query('SELECT * FROM lookup_tenant_by_slug($1)', [a.slug]);
      expect(r.fields.map((f) => f.name)).toEqual([
        'id',
        'name',
        'status',
        'primary_color',
        'logo_file_id',
      ]);
    });

    it('functies zijn SECURITY DEFINER met vaste search_path en alleen voor livcoach_app uitvoerbaar', async () => {
      const { rows } = await raw.query(`
        SELECT p.proname, p.prosecdef, p.proconfig,
               has_function_privilege('livcoach_app', p.oid, 'EXECUTE') AS app,
               has_function_privilege('livcoach_platform', p.oid, 'EXECUTE') AS platform,
               has_function_privilege('livcoach_readonly', p.oid, 'EXECUTE') AS readonly,
               has_function_privilege('public', p.oid, 'EXECUTE') AS public
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname LIKE 'lookup_tenant_by_%'`);
      expect(rows).toHaveLength(2);
      for (const r of rows) {
        expect(r.prosecdef).toBe(true);
        expect(r.proconfig).toEqual(['search_path=pg_catalog, pg_temp']);
        expect([r.app, r.platform, r.readonly, r.public]).toEqual([true, false, false, false]);
      }
    });
  });

  describe('livcoach_platform', () => {
    it('beheert alle ondernemingen op de drie tabellen', async () => {
      const rows = await platform.transaction(async (tx) => ({
        tenants: await tx.tenant.count(),
        settings: await tx.tenantSetting.count(),
        branding: await tx.tenantBranding.count(),
      }));
      expect(rows.tenants).toBe(2);
      expect(rows.settings).toBeGreaterThanOrEqual(2);
      expect(rows.branding).toBe(2);
    });

    it('heeft grants op uitsluitend de beheertabellen (geen dossiertabellen) en kan niet DELETE op tenants', async () => {
      const { rows } = await raw.query(
        `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm')
           AND (has_table_privilege('livcoach_platform', c.oid,
                  'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
                OR has_any_column_privilege('livcoach_platform', c.oid, 'SELECT, INSERT, UPDATE, REFERENCES'))
         ORDER BY 1`,
      );
      // Bewust en minimaal (zie DATABASE_DESIGN.md §3.1). Nieuwe tabellen komen hier alleen bij na een bewuste keuze.
      expect(rows.map((r) => r.relname).sort()).toEqual([
        'audit_logs',
        'file_assets', // alleen het tenantlogo (policy en kolomgrants, D-133); zie files.test.ts
        'idempotency_keys',
        'module_entitlements',
        'platform_admin_sessions',
        'platform_admins',
        'security_events',
        'subscription_plans',
        'subscriptions',
        'tenant_branding',
        'tenant_settings',
        'tenants',
        'user_sessions',
        'users',
      ]);
      await expect(
        platform.transaction((tx) => tx.tenant.delete({ where: { id: a.id } })),
      ).rejects.toThrow(/permission denied/i);
    });

    it('kan de opzoekfuncties niet aanroepen en de app-rol niet de platformrechten krijgen', async () => {
      const p = new pg.Pool({ connectionString: scratch.urls.platform, max: 1 });
      try {
        await expect(p.query(`SELECT * FROM lookup_tenant_by_slug('x')`)).rejects.toThrow(
          /permission denied/i,
        );
      } finally {
        await p.end();
      }
    });
  });
});
