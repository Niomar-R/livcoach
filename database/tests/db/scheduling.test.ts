import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAppDatabase, createPlatformDatabase } from '../../src/index.js';
import type { AppDatabase, PlatformDatabase } from '../../src/index.js';
import { migrateDown } from '../../scripts/migrate-down.js';
import {
  createScratchDatabase,
  runMigrateDeploy,
  uniqueSuffix,
  type ScratchDatabase,
} from './helpers.js';

const P23_TABLES = ['coaching_packages', 'client_packages', 'appointments'];

// Echte PostgreSQL, als livcoach_app / livcoach_platform / livcoach_worker (nooit als eigenaar voor de beweringen).
describe('Pakketten en afspraken: isolatie, grants, triggers, overlap en wisfunctie op databaseniveau (P2.3)', () => {
  let scratch: ScratchDatabase;
  let app: AppDatabase;
  let platform: PlatformDatabase;
  let appRaw: pg.Pool;
  let ownerRaw: pg.Pool;
  let workerRaw: pg.Pool;
  let a: string;
  let b: string;
  let userA: string;
  let userA2: string;
  let userB: string;
  let clientA: string;
  let clientA2: string;
  let clientB: string;
  let pkgA: string;
  let pkgB: string;

  async function withPool<T extends pg.QueryResultRow>(
    pool: pg.Pool,
    tenantId: string | null,
    sql: string,
    params: unknown[],
  ): Promise<T[]> {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      if (tenantId) await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
      const { rows } = await c.query<T>(sql, params);
      await c.query('COMMIT');
      return rows;
    } catch (error) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      c.release();
    }
  }
  const asApp = <T extends pg.QueryResultRow = pg.QueryResultRow>(
    tenantId: string | null,
    sql: string,
    params: unknown[] = [],
  ) => withPool<T>(appRaw, tenantId, sql, params);
  const asWorker = <T extends pg.QueryResultRow = pg.QueryResultRow>(
    tenantId: string | null,
    sql: string,
    params: unknown[] = [],
  ) => withPool<T>(workerRaw, tenantId, sql, params);

  const T0 = Date.parse('2030-01-01T09:00:00Z');
  const at = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString();

  const newClient = (tenantId: string, email: string) =>
    asApp<{ id: string }>(
      tenantId,
      `INSERT INTO clients (id, tenant_id, first_name, last_name, email, email_normalized)
       VALUES ($1, $2, 'F', 'L', $3, lower($3)) RETURNING id`,
      [randomUUID(), tenantId, email],
    ).then((r) => (r[0] as { id: string }).id);
  const newPackage = (tenantId: string, name: string, price = 10000) =>
    asApp<{ id: string }>(
      tenantId,
      `INSERT INTO coaching_packages (id, tenant_id, name, price_cents, currency, duration_days)
       VALUES ($1, $2, $3, $4, 'EUR', 30) RETURNING id`,
      [randomUUID(), tenantId, name, price],
    ).then((r) => (r[0] as { id: string }).id);
  const link = (
    tenantId: string,
    clientId: string,
    packageId: string,
    over: Record<string, unknown> = {},
  ) =>
    asApp<{ id: string }>(
      tenantId,
      // De momentopname-kolommen zijn verplicht; de trigger overschrijft ze met de waarden van het pakket.
      `INSERT INTO client_packages (id, tenant_id, client_id, package_id, package_name, price_cents, currency, starts_on)
       VALUES ($1, $2, $3, $4, $5, $6, $7, '2030-01-01') RETURNING id`,
      [
        randomUUID(),
        tenantId,
        clientId,
        packageId,
        over.name ?? 'door-app-gestuurd',
        over.price ?? 1,
        over.currency ?? 'USD',
      ],
    ).then((r) => (r[0] as { id: string }).id);
  /** Een afspraak is altijd gepland bij het aanmaken; een andere status volgt via een wijziging (de trigger eist dat). */
  const appointment = async (
    tenantId: string,
    clientId: string,
    trainerId: string,
    from: number,
    to: number,
    status: 'planned' | 'cancelled' = 'planned',
  ): Promise<string> => {
    const [row] = await asApp<{ id: string }>(
      tenantId,
      `INSERT INTO appointments (id, tenant_id, client_id, trainer_user_id, starts_at, ends_at)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [randomUUID(), tenantId, clientId, trainerId, at(from), at(to)],
    );
    const id = (row as { id: string }).id;
    if (status === 'cancelled') {
      await asApp(
        tenantId,
        `UPDATE appointments SET status = 'cancelled', cancelled_at = now() WHERE id = $1`,
        [id],
      );
    }
    return id;
  };

  beforeAll(async () => {
    scratch = await createScratchDatabase();
    app = createAppDatabase(scratch.urls.app);
    platform = createPlatformDatabase(scratch.urls.platform);
    appRaw = new pg.Pool({ connectionString: scratch.urls.app, max: 4 });
    ownerRaw = new pg.Pool({ connectionString: scratch.urls.migrate, max: 1 });
    workerRaw = new pg.Pool({ connectionString: scratch.urls.worker, max: 1 });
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
        await platform.createSystemRolesIn(tx, t.id);
        return t.id;
      });
    a = await make('sa');
    b = await make('sb');
    const user = (tenantId: string, email: string) =>
      app
        .withTenant(tenantId, (tx) =>
          tx.user.create({
            data: { tenantId, email, emailNormalized: email, passwordHash: 'x' },
          }),
        )
        .then((u) => u.id);
    userA = await user(a, 'u1@example.com');
    userA2 = await user(a, 'u2@example.com');
    userB = await user(b, 'ub@example.com');
    clientA = await newClient(a, 'a1@example.com');
    clientA2 = await newClient(a, 'a2@example.com');
    clientB = await newClient(b, 'b1@example.com');
    pkgA = await newPackage(a, 'Pakket A');
    pkgB = await newPackage(b, 'Pakket B');
  });

  afterAll(async () => {
    await appRaw?.end();
    await ownerRaw?.end();
    await workerRaw?.end();
    await app?.disconnect();
    await platform?.disconnect();
    await scratch?.drop();
  });

  describe('tenantisolatie', () => {
    it('elke tabel heeft RLS, FORCE, UNIQUE (tenant_id, id) en een policy; de app-rol ziet zonder context niets', async () => {
      const { rows } = await ownerRaw.query(
        `SELECT c.relname, c.relrowsecurity AS rls, c.relforcerowsecurity AS forced,
                (SELECT count(*)::int FROM pg_policy p WHERE p.polrelid = c.oid) AS policies,
                EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.oid AND i.indisunique
                        AND pg_get_indexdef(i.indexrelid) LIKE '%(tenant_id, id)') AS uq
         FROM pg_class c WHERE c.relname = ANY($1) AND c.relkind = 'r' ORDER BY 1`,
        [P23_TABLES],
      );
      expect(rows).toHaveLength(3);
      for (const r of rows)
        expect([r.relname, r.rls, r.forced, r.uq, r.policies > 0]).toEqual([
          r.relname,
          true,
          true,
          true,
          true,
        ]);
      for (const t of P23_TABLES) {
        const { rows: n } = await appRaw.query(`SELECT count(*)::int AS n FROM ${t}`);
        expect(n[0].n, t).toBe(0);
      }
    });

    it('A ziet alleen eigen rijen; een pakket, koppeling of afspraak van B opvragen of wijzigen raakt niets', async () => {
      const apptB = await appointment(b, clientB, userB, 0, 60);
      const linkB = await link(b, clientB, pkgB);
      expect(await asApp(a, 'SELECT id FROM coaching_packages WHERE id = $1', [pkgB])).toHaveLength(
        0,
      );
      expect(await asApp(a, 'SELECT id FROM client_packages WHERE id = $1', [linkB])).toHaveLength(
        0,
      );
      expect(await asApp(a, 'SELECT id FROM appointments WHERE id = $1', [apptB])).toHaveLength(0);
      expect(
        await asApp(a, `UPDATE coaching_packages SET name = 'x' WHERE id = $1 RETURNING id`, [
          pkgB,
        ]),
      ).toHaveLength(0);
      expect(
        await asApp(a, `UPDATE appointments SET title = 'x' WHERE id = $1 RETURNING id`, [apptB]),
      ).toHaveLength(0);
      expect(await asApp(b, 'SELECT name FROM coaching_packages WHERE id = $1', [pkgB])).toEqual([
        { name: 'Pakket B' },
      ]);
    });

    it('INSERT met tenant_id van B onder context A wordt door de policy geweigerd', async () => {
      await expect(
        asApp(
          a,
          `INSERT INTO coaching_packages (id, tenant_id, name, price_cents) VALUES ($1, $2, 'x', 1)`,
          [randomUUID(), b],
        ),
      ).rejects.toThrow(/row-level security/i);
      await expect(
        appointment(b, clientB, userB, 500, 560).then(() => asApp(a, 'SELECT 1')),
      ).resolves.toBeDefined();
    });

    it('samengestelde FK: koppeling of afspraak van A kan niet naar een klant, pakket of gebruiker van B wijzen', async () => {
      await expect(link(a, clientB, pkgA)).rejects.toThrow(/foreign key|violates/i);
      await expect(link(a, clientA, pkgB)).rejects.toThrow(/pakket niet gevonden|foreign key/i);
      await expect(appointment(a, clientB, userA, 0, 30)).rejects.toThrow(/foreign key/i);
      await expect(appointment(a, clientA, userB, 0, 30)).rejects.toThrow(/foreign key/i);
    });
  });

  describe('platformrol en overige rollen (D-016, D-061, D-111)', () => {
    it('livcoach_platform, livcoach_worker en livcoach_readonly hebben geen enkele grant op de tabellen', async () => {
      const { rows } = await ownerRaw.query(
        `SELECT c.relname, r.rolname,
                has_table_privilege(r.rolname, c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES') AS t,
                has_any_column_privilege(r.rolname, c.oid, 'SELECT, INSERT, UPDATE, REFERENCES') AS c
         FROM pg_class c CROSS JOIN (VALUES ('livcoach_platform'), ('livcoach_worker'), ('livcoach_readonly')) r(rolname)
         WHERE c.relname = ANY($1) AND c.relkind = 'r'`,
        [P23_TABLES],
      );
      expect(rows).toHaveLength(9);
      for (const r of rows)
        expect([r.relname, r.rolname, r.t, r.c]).toEqual([r.relname, r.rolname, false, false]);
    });

    it('de enige policies zijn tenant_isolation (alleen livcoach_app) en erase_definer (alleen de eigenaar); geen policy voor de platformrol', async () => {
      const { rows } = await ownerRaw.query(
        `SELECT c.relname, p.polname, (SELECT array_agg(r.rolname::text) FROM pg_roles r WHERE r.oid = ANY(p.polroles)) AS roles
         FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid WHERE c.relname = ANY($1) ORDER BY 1, 2`,
        [P23_TABLES],
      );
      expect(rows).toEqual([
        { relname: 'appointments', polname: 'erase_definer', roles: ['livcoach_owner'] },
        { relname: 'appointments', polname: 'tenant_isolation', roles: ['livcoach_app'] },
        { relname: 'client_packages', polname: 'erase_definer', roles: ['livcoach_owner'] },
        { relname: 'client_packages', polname: 'tenant_isolation', roles: ['livcoach_app'] },
        { relname: 'coaching_packages', polname: 'tenant_isolation', roles: ['livcoach_app'] },
      ]);
    });

    it('de platformrol krijgt een permission denied op alle drie de tabellen', async () => {
      const p = new pg.Pool({ connectionString: scratch.urls.platform, max: 1 });
      try {
        for (const t of P23_TABLES) {
          await expect(p.query(`SELECT * FROM ${t}`), t).rejects.toThrow(/permission denied/i);
        }
      } finally {
        await p.end();
      }
    });

    it('de app-rol heeft geen DELETE (archiveren en annuleren, regel 7) en alleen kolomgrants voor UPDATE op koppelingen en afspraken', async () => {
      const id = await appointment(a, clientA, userA, 2000, 2060);
      await expect(asApp(a, 'DELETE FROM appointments WHERE id = $1', [id])).rejects.toThrow(
        /permission denied/i,
      );
      await expect(asApp(a, 'DELETE FROM coaching_packages WHERE id = $1', [pkgA])).rejects.toThrow(
        /permission denied/i,
      );
      const l = await link(a, clientA, pkgA);
      await expect(asApp(a, 'DELETE FROM client_packages WHERE id = $1', [l])).rejects.toThrow(
        /permission denied/i,
      );
      await expect(
        asApp(a, `UPDATE appointments SET client_id = $2 WHERE id = $1`, [id, clientA2]),
      ).rejects.toThrow(/permission denied/i);
      await expect(
        asApp(a, `UPDATE client_packages SET price_cents = 1 WHERE id = $1`, [l]),
      ).rejects.toThrow(/permission denied/i);
    });
  });

  describe('pakketten: momentopname en prijshistorie (D-117)', () => {
    it('de database legt bij het koppelen naam, prijs, valuta en looptijd van het pakket vast, ook als de applicatie iets anders meestuurt', async () => {
      const p = await newPackage(a, 'Zomer', 12900);
      const l = await link(a, clientA, p);
      const [row] = await asApp(
        a,
        'SELECT package_name, price_cents::int AS price, currency, duration_days, status FROM client_packages WHERE id = $1',
        [l],
      );
      expect(row).toEqual({
        package_name: 'Zomer',
        price: 12900,
        currency: 'EUR',
        duration_days: 30,
        status: 'active',
      });
    });

    it('een gewijzigde pakketprijs verandert bestaande koppelingen niet; een nieuwe koppeling krijgt de nieuwe prijs', async () => {
      const p = await newPackage(a, 'Prijs', 5000);
      const old = await link(a, clientA, p);
      await asApp(
        a,
        `UPDATE coaching_packages SET price_cents = 9900, name = 'Prijs nieuw', currency = 'USD' WHERE id = $1`,
        [p],
      );
      const fresh = await link(a, clientA2, p);
      const rows = await asApp<{
        id: string;
        package_name: string;
        price: number;
        currency: string;
      }>(
        a,
        'SELECT id, package_name, price_cents::int AS price, currency FROM client_packages WHERE id = ANY($1)',
        [[old, fresh]],
      );
      const by = (id: string) => rows.find((r) => r.id === id);
      expect(by(old)).toMatchObject({ package_name: 'Prijs', price: 5000, currency: 'EUR' });
      expect(by(fresh)).toMatchObject({
        package_name: 'Prijs nieuw',
        price: 9900,
        currency: 'USD',
      });
    });

    it('een gearchiveerd pakket is niet te koppelen; bestaande koppelingen blijven staan', async () => {
      const p = await newPackage(a, 'Oud');
      const l = await link(a, clientA, p);
      await asApp(
        a,
        `UPDATE coaching_packages SET status = 'archived', archived_at = now() WHERE id = $1`,
        [p],
      );
      await expect(link(a, clientA2, p)).rejects.toThrow(/gearchiveerd/);
      expect(await asApp(a, 'SELECT id FROM client_packages WHERE id = $1', [l])).toHaveLength(1);
      // status en archived_at horen bij elkaar
      await expect(
        asApp(a, `UPDATE coaching_packages SET status = 'archived' WHERE id = $1`, [pkgA]),
      ).rejects.toThrow(/coaching_packages_archived_check/);
    });

    it('een koppeling sluit eenmalig af (active naar ended of cancelled) en is daarna onveranderlijk; een momentopname is niet te wijzigen', async () => {
      const l = await link(a, clientA, pkgA);
      await expect(
        asApp(a, `UPDATE client_packages SET status = 'ended' WHERE id = $1`, [l]),
      ).rejects.toThrow(/client_packages_ended_check/);
      await asApp(
        a,
        `UPDATE client_packages SET status = 'ended', ended_at = now() WHERE id = $1`,
        [l],
      );
      await expect(
        asApp(a, `UPDATE client_packages SET ends_on = '2031-01-01' WHERE id = $1`, [l]),
      ).rejects.toThrow(/afgesloten koppeling/);
      await expect(
        asApp(a, `UPDATE client_packages SET status = 'active', ended_at = NULL WHERE id = $1`, [
          l,
        ]),
      ).rejects.toThrow(/afgesloten koppeling/);
    });

    it('CHECK-constraints: prijs in gehele centen binnen de grenzen, valuta uit drie hoofdletters, einde niet voor begin', async () => {
      await expect(
        asApp(
          a,
          `INSERT INTO coaching_packages (id, tenant_id, name, price_cents) VALUES ($1, $2, 'x', -1)`,
          [randomUUID(), a],
        ),
      ).rejects.toThrow(/coaching_packages_price_check/);
      await expect(
        asApp(
          a,
          `INSERT INTO coaching_packages (id, tenant_id, name, price_cents, currency) VALUES ($1, $2, 'x', 1, 'eur')`,
          [randomUUID(), a],
        ),
      ).rejects.toThrow(/coaching_packages_currency_check/);
      await expect(
        asApp(
          a,
          `INSERT INTO coaching_packages (id, tenant_id, name, price_cents, duration_days) VALUES ($1, $2, 'x', 1, 0)`,
          [randomUUID(), a],
        ),
      ).rejects.toThrow(/coaching_packages_duration_check/);
      await expect(
        asApp(
          a,
          `INSERT INTO client_packages (id, tenant_id, client_id, package_id, package_name, price_cents, currency, starts_on, ends_on)
           VALUES ($1, $2, $3, $4, 'x', 1, 'EUR', '2030-02-01', '2030-01-01')`,
          [randomUUID(), a, clientA, pkgA],
        ),
      ).rejects.toThrow(/client_packages_period_check/);
    });
  });

  describe('afspraken: regels in de database', () => {
    it('einde moet na begin liggen en een afspraak duurt hoogstens 24 uur', async () => {
      await expect(appointment(a, clientA, userA, 100, 100)).rejects.toThrow(
        /appointments_period_check/,
      );
      await expect(appointment(a, clientA, userA, 100, 50)).rejects.toThrow(
        /appointments_period_check/,
      );
      await expect(appointment(a, clientA, userA, 100, 100 + 24 * 60 + 1)).rejects.toThrow(
        /appointments_period_check/,
      );
    });

    it('overlap (D-135): dezelfde klant kan niet tweemaal tegelijk, dezelfde trainer wel; aansluiten mag; een geannuleerde afspraak blokkeert niet', async () => {
      const base = 10_000;
      await appointment(a, clientA, userA, base, base + 60);
      // Een trainer mag twee klanten tegelijk hebben (duo- of groepstraining): exact hetzelfde tijdvak
      // en een gedeeltelijke overlap.
      const duo = await newClient(a, `duo-${uniqueSuffix()}@example.com`);
      await appointment(a, duo, userA, base, base + 60);
      await appointment(a, clientA2, userA, base + 30, base + 90);
      await expect(appointment(a, clientA, userA2, base + 30, base + 90)).rejects.toThrow(
        /appointments_client_no_overlap/,
      );
      // Aansluitend (einde = begin) is gewoon mogelijk, ook voor dezelfde klant.
      await appointment(a, clientA2, userA, base + 90, base + 120);
      await appointment(a, clientA2, userA2, base + 120, base + 180);
      // Een geannuleerde afspraak telt niet mee, ook niet met dezelfde tijd.
      const cancelled = await appointment(a, clientA, userA2, base + 300, base + 360, 'cancelled');
      await appointment(a, clientA, userA2, base + 300, base + 360);
      expect(cancelled).toBeTruthy();
      // Een andere onderneming heeft zijn eigen agenda.
      await appointment(b, clientB, userB, base, base + 60);
    });

    it('de overlapregel houdt bij gelijktijdige aanvragen: van vier tegelijk voor één klant (verschillende trainers) lukt er precies één', async () => {
      const base = 20_000;
      const trainers = [userA, userA2];
      const results = await Promise.allSettled(
        Array.from({ length: 4 }, (_, i) =>
          appointment(a, clientA2, trainers[i % 2] as string, base, base + 45),
        ),
      );
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      for (const r of results.filter((x) => x.status === 'rejected')) {
        expect(String((r as PromiseRejectedResult).reason)).toMatch(
          /appointments_client_no_overlap/,
        );
      }
      const rows = await asApp(
        a,
        `SELECT 1 FROM appointments WHERE starts_at = $1 AND client_id = $2`,
        [at(base), clientA2],
      );
      expect(rows).toHaveLength(1);
    });

    it('een nieuwe afspraak is altijd gepland; planned gaat eenmalig naar completed of cancelled; daarna verandert alleen de notitie', async () => {
      await expect(
        asApp(
          a,
          `INSERT INTO appointments (id, tenant_id, client_id, trainer_user_id, starts_at, ends_at, status, completed_at)
           VALUES ($1, $2, $3, $4, $5, $6, 'completed', now())`,
          [randomUUID(), a, clientA, userA, at(30_000), at(30_030)],
        ),
      ).rejects.toThrow(/altijd gepland/);
      const id = await appointment(a, clientA, userA, 30_000, 30_030);
      await expect(
        asApp(a, `UPDATE appointments SET status = 'cancelled' WHERE id = $1`, [id]),
      ).rejects.toThrow(/appointments_status_times_check/);
      await asApp(
        a,
        `UPDATE appointments SET status = 'cancelled', cancelled_at = now() WHERE id = $1`,
        [id],
      );
      await expect(
        asApp(a, `UPDATE appointments SET title = 'x' WHERE id = $1`, [id]),
      ).rejects.toThrow(/niet te wijzigen/);
      await expect(
        asApp(a, `UPDATE appointments SET status = 'planned', cancelled_at = NULL WHERE id = $1`, [
          id,
        ]),
      ).rejects.toThrow(/niet te wijzigen/);
      await asApp(a, `UPDATE appointments SET notes = 'alsnog een notitie' WHERE id = $1`, [id]);
    });
  });

  describe('wisinterface scheduling_erase_client en crm_erase_client (D-124)', () => {
    it('livcoach_app krijgt permission denied (ook met tenantcontext); de worker faalt zonder context', async () => {
      await expect(asApp(a, 'SELECT scheduling_erase_client($1)', [clientA])).rejects.toThrow(
        /permission denied/i,
      );
      await expect(asWorker(null, 'SELECT scheduling_erase_client($1)', [clientA])).rejects.toThrow(
        /geen tenantcontext/,
      );
      const { rows } = await ownerRaw.query(
        `SELECT has_function_privilege('livcoach_app', 'scheduling_erase_client(uuid)', 'EXECUTE') AS app,
                has_function_privilege('livcoach_platform', 'scheduling_erase_client(uuid)', 'EXECUTE') AS platform,
                has_function_privilege('livcoach_readonly', 'scheduling_erase_client(uuid)', 'EXECUTE') AS readonly,
                has_function_privilege('livcoach_worker', 'scheduling_erase_client(uuid)', 'EXECUTE') AS worker,
                has_function_privilege('public', 'scheduling_erase_client(uuid)', 'EXECUTE') AS public`,
      );
      expect(rows[0]).toEqual({
        app: false,
        platform: false,
        readonly: false,
        worker: true,
        public: false,
      });
    });

    it('wist alle afspraken van één klant, laat andere klanten en ondernemingen staan; crm_erase_client faalt dicht zolang afspraken bestaan en wist daarna ook de koppelingen', async () => {
      const victim = await newClient(a, 'wis@example.com');
      const other = await newClient(a, 'blijft@example.com');
      await appointment(a, victim, userA, 40_000, 40_060);
      await appointment(a, victim, userA, 40_060, 40_090, 'cancelled');
      await appointment(a, other, userA, 40_100, 40_160);
      await link(a, victim, pkgA);
      await link(a, other, pkgA);
      // Zolang afspraken bestaan, kan het dossier niet verdwijnen (RESTRICT): de omgekeerde volgorde faalt dicht.
      await expect(asWorker(a, 'SELECT crm_erase_client($1)', [victim])).rejects.toThrow(
        /foreign key|violates/i,
      );
      // Een klant van B wissen onder context A raakt niets.
      const none = await asWorker<{ r: { appointments: number } }>(
        a,
        'SELECT scheduling_erase_client($1) AS r',
        [clientB],
      );
      expect(none[0]?.r.appointments).toBe(0);
      expect(
        await asApp(b, 'SELECT 1 FROM appointments WHERE client_id = $1', [clientB]),
      ).not.toHaveLength(0);
      const out = await asWorker<{ r: { appointments: number } }>(
        a,
        'SELECT scheduling_erase_client($1) AS r',
        [victim],
      );
      expect(out[0]?.r.appointments).toBe(2);
      expect(
        await asApp(a, 'SELECT 1 FROM appointments WHERE client_id = $1', [victim]),
      ).toHaveLength(0);
      expect(
        await asApp(a, 'SELECT 1 FROM appointments WHERE client_id = $1', [other]),
      ).toHaveLength(1);
      const audit = await asApp<{ metadata: { appointments: number }; target_id: string }>(
        a,
        `SELECT metadata, target_id FROM audit_logs WHERE action = 'scheduling.client.erased' AND target_id = $1`,
        [victim],
      );
      expect(audit).toHaveLength(1);
      expect(JSON.stringify(audit[0])).not.toContain('wis@example.com');
      const crm = await asWorker<{ r: Record<string, number> }>(
        a,
        'SELECT crm_erase_client($1) AS r',
        [victim],
      );
      expect(crm[0]?.r.client_packages).toBe(1);
      expect(
        await asApp(a, 'SELECT 1 FROM client_packages WHERE client_id = $1', [victim]),
      ).toHaveLength(0);
      expect(
        await asApp(a, 'SELECT 1 FROM client_packages WHERE client_id = $1', [other]),
      ).toHaveLength(1);
      expect(await asApp(a, 'SELECT 1 FROM clients WHERE id = $1', [victim])).toHaveLength(0);
    });
  });
});

// Eigen scratch-database: de gedeelde database hierboven bevat al overlappende trainerafspraken.
describe('migratie 20261210090000_appointments_trainer_overlap: down en weer up (D-135)', () => {
  const MIGRATION = '20261210090000_appointments_trainer_overlap';

  it('down weigert zolang een trainer overlapt en laat dan alles staan; na annuleren herstelt down de trainerregel; up verwijdert haar weer', async () => {
    const db = await createScratchDatabase();
    const platform = createPlatformDatabase(db.urls.platform);
    const appPool = new pg.Pool({ connectionString: db.urls.app, max: 1 });
    const owner = new pg.Client({ connectionString: db.urls.migrate });
    await owner.connect();
    const asApp = async (tenantId: string, sql: string, params: unknown[]) => {
      const c = await appPool.connect();
      try {
        await c.query('BEGIN');
        await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
        const { rows } = await c.query<{ id: string }>(sql, params);
        await c.query('COMMIT');
        return rows;
      } catch (error) {
        await c.query('ROLLBACK').catch(() => undefined);
        throw error;
      } finally {
        c.release();
      }
    };
    const T0 = Date.parse('2030-01-01T09:00:00Z');
    const at = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString();
    const hasTrainerConstraint = async () =>
      (
        await owner.query(
          `SELECT 1 FROM pg_constraint WHERE conname = 'appointments_trainer_no_overlap'`,
        )
      ).rowCount === 1;
    const isApplied = async () =>
      (
        await owner.query(
          `SELECT 1 FROM _prisma_migrations WHERE migration_name = $1 AND rolled_back_at IS NULL`,
          [MIGRATION],
        )
      ).rowCount === 1;
    try {
      const s = uniqueSuffix();
      const tenant = await platform.transaction(async (tx) => {
        const t = await tx.tenant.create({
          data: { name: 'T rb', slug: `rb-${s}`, loginCode: `RB${s}`, status: 'active' },
        });
        await platform.createSystemRolesIn(tx, t.id);
        return t.id;
      });
      const [trainer] = await asApp(
        tenant,
        `INSERT INTO users (id, tenant_id, email, email_normalized, password_hash)
         VALUES ($1, $2, 'rb@example.com', 'rb@example.com', 'x') RETURNING id`,
        [randomUUID(), tenant],
      );
      const client = async (email: string) =>
        (
          await asApp(
            tenant,
            `INSERT INTO clients (id, tenant_id, first_name, last_name, email, email_normalized)
             VALUES ($1, $2, 'F', 'L', $3, lower($3)) RETURNING id`,
            [randomUUID(), tenant, email],
          )
        )[0]?.id as string;
      const book = async (clientId: string, from: number, to: number) =>
        (
          await asApp(
            tenant,
            `INSERT INTO appointments (id, tenant_id, client_id, trainer_user_id, starts_at, ends_at)
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
            [randomUUID(), tenant, clientId, trainer?.id, at(from), at(to)],
          )
        )[0]?.id as string;
      const c1 = await client('rb1@example.com');
      const c2 = await client('rb2@example.com');

      // Na up: de trainerregel is weg, overlap voor de trainer is toegestaan.
      expect(await hasTrainerConstraint()).toBe(false);
      await book(c1, 0, 60);
      const second = await book(c2, 30, 90);

      // Deze migratie is niet meer de nieuwste: eerst de oefeningenmigraties (P3.1) terug, zodat zij de eerste in de rij is.
      expect(await migrateDown(db.urls.migrate, 2)).toHaveLength(2);

      // Down faalt dicht op de overlap: migratie blijft toegepast, geen constraint toegevoegd.
      await expect(migrateDown(db.urls.migrate, 1)).rejects.toThrow(
        /appointments_trainer_no_overlap/,
      );
      expect(await isApplied()).toBe(true);
      expect(await hasTrainerConstraint()).toBe(false);

      // Na annuleren van de overlappende afspraak slaagt down en geldt de oude, strengere regel weer.
      await asApp(
        tenant,
        `UPDATE appointments SET status = 'cancelled', cancelled_at = now() WHERE id = $1`,
        [second],
      );
      expect(await migrateDown(db.urls.migrate, 1)).toEqual([MIGRATION]);
      expect(await isApplied()).toBe(false);
      expect(await hasTrainerConstraint()).toBe(true);
      await expect(book(c2, 30, 90)).rejects.toThrow(/appointments_trainer_no_overlap/);

      // Weer up: de trainer mag weer overlappen, de klantregel staat er nog.
      runMigrateDeploy(db.urls.migrate);
      expect(await isApplied()).toBe(true);
      expect(await hasTrainerConstraint()).toBe(false);
      await book(c2, 30, 90);
      await expect(book(c1, 10, 20)).rejects.toThrow(/appointments_client_no_overlap/);
    } finally {
      await owner.end();
      await appPool.end();
      await platform.disconnect();
      await db.drop();
    }
  });
});
