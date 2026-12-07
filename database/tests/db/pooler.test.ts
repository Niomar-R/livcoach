import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAppDatabase, createPlatformDatabase } from '../../src/index.js';
import type { AppDatabase, PlatformDatabase } from '../../src/index.js';
import { createScratchDatabase, uniqueSuffix, type ScratchDatabase } from './helpers.js';

/**
 * Tenantcontext achter een pooler in transaction mode (DATABASE_DESIGN.md §3.3, INFRASTRUCTURE.md §6).
 * Draait alleen als `POOLER_ADMIN_URL` (beheerconsole van PgBouncer) is gezet en `DATABASE_URL_APP`,
 * `_PLATFORM` en `_WORKER` via de pooler lopen; zie database/README.md. In CI is dit een eigen stap.
 * `isolation.test.ts` en de overige databasetests draaien in die opstelling ook achter de pooler.
 */
const adminUrl = process.env.POOLER_ADMIN_URL;

describe.skipIf(!adminUrl)('tenantcontext achter PgBouncer (transaction mode)', () => {
  let scratch: ScratchDatabase;
  let app: AppDatabase;
  let platform: PlatformDatabase;
  let admin: pg.Client;
  let a: string;
  let b: string;

  const stats = async (): Promise<number> => {
    const { rows } = await admin.query<{ database: string; total_xact_count: string }>(
      'SHOW STATS',
    );
    const row = rows.find((r) => r.database === scratch.name);
    return Number(row?.total_xact_count ?? 0);
  };

  beforeAll(async () => {
    admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();
    scratch = await createScratchDatabase();
    // Alle rollen moeten achter de pooler zitten; anders bewijst deze test niets.
    for (const url of [scratch.urls.app, scratch.urls.platform]) {
      expect(new URL(url).port, 'DATABASE_URL_* moet naar de pooler wijzen').toBe(
        new URL(adminUrl as string).port,
      );
    }
    app = createAppDatabase(scratch.urls.app);
    platform = createPlatformDatabase(scratch.urls.platform);
    const s = uniqueSuffix();
    const make = (label: string) =>
      platform.transaction(async (tx) => {
        const t = await tx.tenant.create({
          data: {
            name: `T ${label}`,
            slug: `${label}-${s}`,
            loginCode: `${label.toUpperCase()}${s}`,
            status: 'active',
          },
        });
        for (let i = 0; i < 3; i += 1) {
          await tx.tenantSetting.create({
            data: { tenantId: t.id, key: `k${i}`, value: { owner: label } },
          });
        }
        return t.id;
      });
    a = await make('alpha');
    b = await make('beta');
  });

  afterAll(async () => {
    await app?.disconnect();
    await platform?.disconnect();
    await scratch?.drop();
    await admin?.end();
  });

  it('het verkeer loopt aantoonbaar via de pooler', async () => {
    const before = await stats();
    await app.withTenant(a, (tx) => tx.tenantSetting.findMany());
    expect(await stats()).toBeGreaterThan(before);
  });

  it('context lekt niet naar een volgende transactie op dezelfde serververbinding', async () => {
    const clients = await Promise.all(
      Array.from({ length: 8 }, async () => {
        const c = new pg.Client({ connectionString: scratch.urls.app });
        await c.connect();
        return c;
      }),
    );
    try {
      const pids = new Set<number>();
      for (let round = 0; round < 6; round += 1) {
        for (const [i, c] of clients.entries()) {
          const tenant = i % 2 === 0 ? a : b;
          await c.query('BEGIN');
          // Context aan het begin van elke transactie leeg, wat de vorige gebruiker ook deed.
          const empty = await c.query<{ ctx: string | null; pid: number }>(
            "SELECT current_setting('app.tenant_id', true) AS ctx, pg_backend_pid() AS pid",
          );
          expect(empty.rows[0]?.ctx === null || empty.rows[0]?.ctx === '').toBe(true);
          pids.add(empty.rows[0]?.pid as number);
          await c.query("SELECT set_config('app.tenant_id', $1, true)", [tenant]);
          const rows = await c.query<{ tenant_id: string }>(
            'SELECT tenant_id FROM tenant_settings',
          );
          expect(rows.rows.length).toBe(3);
          expect(new Set(rows.rows.map((r) => r.tenant_id))).toEqual(new Set([tenant]));
          await c.query(i % 3 === 0 ? 'ROLLBACK' : 'COMMIT');
        }
      }
      // 48 transacties over hooguit default_pool_size serververbindingen: ze zijn hergebruikt.
      expect(pids.size).toBeLessThan(48);
      expect(pids.size).toBeLessThanOrEqual(8);
    } finally {
      await Promise.all(clients.map((c) => c.end()));
    }
  });

  it('zonder context geeft de app-rol 0 rijen, ook als de serververbinding net een context had', async () => {
    await app.withTenant(a, (tx) => tx.tenantSetting.findMany());
    const c = new pg.Client({ connectionString: scratch.urls.app });
    await c.connect();
    try {
      for (let i = 0; i < 10; i += 1) {
        const r = await c.query<{ n: string }>('SELECT count(*) AS n FROM tenant_settings');
        expect(r.rows[0]?.n).toBe('0');
        await app.withTenant(i % 2 === 0 ? a : b, (tx) => tx.tenantSetting.count());
      }
    } finally {
      await c.end();
    }
  });

  it('A ziet B niet, ook niet bij zestig gelijktijdige transacties op een kleine pool', async () => {
    const results = await Promise.all(
      Array.from({ length: 60 }, (_, i) => {
        const mine = i % 2 === 0 ? a : b;
        return app.withTenant(mine, async (tx) => {
          const rows = await tx.tenantSetting.findMany();
          const other = await tx.tenantSetting.findFirst({
            where: { tenantId: mine === a ? b : a },
          });
          return { mine, owners: new Set(rows.map((r) => r.tenantId)), count: rows.length, other };
        });
      }),
    );
    for (const r of results) {
      expect(r.count).toBe(3);
      expect(r.owners).toEqual(new Set([r.mine]));
      expect(r.other).toBeNull();
    }
  });

  it('een mislukte transactie laat geen context achter', async () => {
    await expect(
      app.withTenant(a, async (tx) => {
        await tx.tenantSetting.count();
        throw new Error('bewust');
      }),
    ).rejects.toThrow('bewust');
    await expect(
      app.withTenant(a, (tx) =>
        tx.tenantSetting.create({ data: { tenantId: b, key: 'x', value: 1 } }),
      ),
    ).rejects.toThrow();
    const c = new pg.Client({ connectionString: scratch.urls.app });
    await c.connect();
    try {
      const r = await c.query('SELECT count(*) AS n FROM tenant_settings');
      expect(r.rows[0]?.n).toBe('0');
    } finally {
      await c.end();
    }
  });

  it('de Prisma-adapter gebruikt geen benoemde prepared statements (pgbouncer-veilig)', async () => {
    const counts = await app.withTenant(a, async (tx) => {
      await tx.tenantSetting.findMany();
      await tx.tenantSetting.count();
      return tx.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM pg_prepared_statements`;
    });
    expect(Number(counts[0]?.n)).toBe(0);
  });

  it('een benoemd prepared statement van een client werkt dankzij max_prepared_statements', async () => {
    const c = new pg.Client({ connectionString: scratch.urls.app });
    await c.connect();
    try {
      for (let i = 0; i < 5; i += 1) {
        const r = await c.query({ name: 'lc_named', text: 'SELECT $1::int AS v', values: [i] });
        expect(r.rows[0]?.v).toBe(i);
      }
    } finally {
      await c.end();
    }
  });

  it('sessiegebonden SET is in transaction mode niet te vertrouwen: bewijs voor het verbod (alleen set_config met is_local)', async () => {
    // Een SET buiten een transactie hoort bij de serververbinding, niet bij de client. We tonen alleen
    // dat de transactiegebonden vorm na COMMIT verdwijnt; het gebruik van SET zonder LOCAL blijft verboden.
    const c = new pg.Client({ connectionString: scratch.urls.app });
    await c.connect();
    try {
      await c.query('BEGIN');
      await c.query("SELECT set_config('app.tenant_id', $1, true)", [a]);
      await c.query('COMMIT');
      const r = await c.query("SELECT nullif(current_setting('app.tenant_id', true), '') AS ctx");
      expect(r.rows[0]?.ctx).toBeNull();
    } finally {
      await c.end();
    }
  });
});
