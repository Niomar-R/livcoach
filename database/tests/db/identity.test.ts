import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createAppDatabase,
  createPlatformDatabase,
  createWorkerDatabase,
} from '../../src/index.js';
import type { AppDatabase, PlatformDatabase, WorkerDatabase } from '../../src/index.js';
import { createScratchDatabase, uniqueSuffix, type ScratchDatabase } from './helpers.js';

// Echte PostgreSQL: audit (append-only), identity, outbox en de SECURITY DEFINER-functies.
describe('audit, identity en outbox op databaseniveau', () => {
  let scratch: ScratchDatabase;
  let app: AppDatabase;
  let platform: PlatformDatabase;
  let worker: WorkerDatabase;
  let workerRaw: pg.Pool;
  let raw: pg.Pool;
  let owner: pg.Pool;
  let a: string;
  let b: string;

  const hash = (c: string) => c.repeat(64);

  beforeAll(async () => {
    scratch = await createScratchDatabase();
    app = createAppDatabase(scratch.urls.app);
    platform = createPlatformDatabase(scratch.urls.platform);
    worker = createWorkerDatabase(scratch.urls.worker);
    workerRaw = new pg.Pool({ connectionString: scratch.urls.worker, max: 1 });
    raw = new pg.Pool({ connectionString: scratch.urls.app, max: 1 });
    owner = new pg.Pool({ connectionString: scratch.urls.migrate, max: 1 });
    const s = uniqueSuffix();
    const make = (label: string) =>
      platform.transaction(async (tx) => {
        const t = await tx.tenant.create({
          data: {
            name: `T ${label}`,
            slug: `${label}-${s}`,
            loginCode: `${label}${s}`,
            status: 'active',
          },
        });
        await tx.tenantBranding.create({ data: { tenantId: t.id, primaryColor: '#abcdef' } });
        return t.id;
      });
    a = await make('a');
    b = await make('b');
    await platform.createSystemRoles(a);
    await platform.createSystemRoles(b);
  });

  afterAll(async () => {
    await raw?.end();
    await owner?.end();
    await app?.disconnect();
    await platform?.disconnect();
    await worker?.disconnect();
    await workerRaw?.end();
    await scratch?.drop();
  });

  describe('systeemrollen', () => {
    it('createSystemRoles maakt owner, trainer en client per onderneming, idempotent', async () => {
      await platform.createSystemRoles(a);
      const roles = await app.withTenant(a, (tx) => tx.role.findMany({ orderBy: { key: 'asc' } }));
      expect(roles.map((r) => [r.key, r.isSystem])).toEqual([
        ['client', true],
        ['owner', true],
        ['trainer', true],
      ]);
      expect(new Set(roles.map((r) => r.tenantId))).toEqual(new Set([a]));
    });

    it('systeemrollen zijn niet te verwijderen of te hernoemen, ook niet door de eigenaar', async () => {
      await expect(
        app.withTenant(a, (tx) =>
          tx.role.updateMany({ where: { key: 'owner' }, data: { key: 'boss' } }),
        ),
      ).rejects.toThrow(/system roles cannot be changed/i);
      await expect(app.withTenant(a, (tx) => tx.role.deleteMany())).rejects.toThrow(
        /permission denied/i,
      );
      await expect(owner.query(`DELETE FROM roles WHERE is_system`)).resolves.toMatchObject({
        rowCount: 0,
      });
    });

    it('alleen livcoach_platform mag createSystemRoles aanroepen; de app-rol, worker en readonly niet', async () => {
      await expect(raw.query('SELECT create_system_roles($1::uuid)', [b])).rejects.toThrow(
        /permission denied/i,
      );
      await expect(workerRaw.query('SELECT create_system_roles($1::uuid)', [b])).rejects.toThrow(
        /permission denied/i,
      );
      await expect(
        platform.createSystemRoles('0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b'),
      ).rejects.toThrow();
      const { rows } = await raw.query(
        `SELECT has_function_privilege('livcoach_app', 'create_system_roles(uuid)', 'EXECUTE') AS app,
                has_function_privilege('livcoach_platform', 'create_system_roles(uuid)', 'EXECUTE') AS platform,
                has_function_privilege('livcoach_worker', 'create_system_roles(uuid)', 'EXECUTE') AS worker,
                has_function_privilege('livcoach_readonly', 'create_system_roles(uuid)', 'EXECUTE') AS readonly,
                has_function_privilege('public', 'create_system_roles(uuid)', 'EXECUTE') AS public`,
      );
      expect(rows[0]).toEqual({
        app: false,
        platform: true,
        worker: false,
        readonly: false,
        public: false,
      });
    });
  });

  describe('users', () => {
    it('e-mail is uniek per onderneming, niet over ondernemingen heen, en moet genormaliseerd zijn', async () => {
      const mk = (tenantId: string, email: string, normalized = email) =>
        app.withTenant(tenantId, (tx) =>
          tx.user.create({
            data: { tenantId, email, emailNormalized: normalized, passwordHash: 'x' },
          }),
        );
      await mk(a, 'dup@example.com');
      await mk(b, 'dup@example.com');
      await expect(mk(a, 'dup@example.com')).rejects.toThrow(/unique/i);
      await expect(mk(a, 'Upper@Example.com', 'Upper@Example.com')).rejects.toThrow(
        /users_email_normalized_check/,
      );
    });

    it('de app-rol kan geen gebruikers verwijderen en ziet er geen van een andere onderneming', async () => {
      await expect(app.withTenant(a, (tx) => tx.user.deleteMany())).rejects.toThrow(
        /permission denied/i,
      );
      const users = await app.withTenant(a, (tx) => tx.user.findMany());
      expect(users.every((u) => u.tenantId === a)).toBe(true);
    });

    it('een rij kan niet naar een gebruiker van een andere onderneming wijzen (samengestelde FK)', async () => {
      const ua = await app.withTenant(a, (tx) =>
        tx.user.findFirstOrThrow({ where: { emailNormalized: 'dup@example.com' } }),
      );
      await expect(
        app.withTenant(b, (tx) =>
          tx.userSession.create({
            data: {
              tenantId: b,
              userId: ua.id,
              refreshTokenHash: hash('a'),
              expiresAt: new Date(Date.now() + 1000),
              absoluteExpiresAt: new Date(Date.now() + 1000),
            },
          }),
        ),
      ).rejects.toThrow(/foreign key/i);
    });
  });

  describe('livcoach_platform: minimale rechten op accounts', () => {
    it('ziet accountgegevens zonder wachtwoordhash en kan niet lezen of schrijven wat het niet nodig heeft', async () => {
      const users = await platform.transaction((tx) =>
        tx.user.findMany({ select: { id: true, email: true, status: true, tenantId: true } }),
      );
      expect(users.length).toBeGreaterThanOrEqual(2);
      await expect(platform.transaction((tx) => tx.user.findMany())).rejects.toThrow(
        /permission denied/i,
      );
      await expect(
        platform.transaction((tx) => tx.user.findMany({ select: { passwordHash: true } })),
      ).rejects.toThrow(/permission denied/i);
      await expect(
        platform.transaction((tx) => tx.user.updateMany({ data: { passwordHash: 'x' } })),
      ).rejects.toThrow(/permission denied/i);
      await expect(platform.transaction((tx) => tx.user.deleteMany())).rejects.toThrow(
        /permission denied/i,
      );
      await expect(
        platform.transaction((tx) =>
          tx.userSession.findMany({ select: { refreshTokenHash: true } }),
        ),
      ).rejects.toThrow(/permission denied/i);
      for (const model of [
        'passwordResetToken',
        'tenantInvitation',
        'role',
        'userRole',
        'outboxEvent',
      ] as const) {
        await expect(
          platform.transaction((tx) => (tx[model] as { findMany(): Promise<unknown> }).findMany()),
        ).rejects.toThrow(/permission denied/i);
      }
    });

    it('kan een account blokkeren (status) en sessies intrekken', async () => {
      const u = await app.withTenant(b, (tx) =>
        tx.user.findFirstOrThrow({ where: { emailNormalized: 'dup@example.com' } }),
      );
      const r = await platform.transaction((tx) =>
        tx.user.updateMany({ where: { id: u.id }, data: { status: 'deactivated' } }),
      );
      expect(r.count).toBe(1);
      const s = await app.withTenant(b, (tx) =>
        tx.userSession.create({
          data: {
            tenantId: b,
            userId: u.id,
            refreshTokenHash: hash('b'),
            expiresAt: new Date(Date.now() + 1000),
            absoluteExpiresAt: new Date(Date.now() + 1000),
          },
        }),
      );
      const revoked = await platform.transaction((tx) =>
        tx.userSession.updateMany({
          where: { id: s.id },
          data: { revokedAt: new Date(), revokedReason: 'platform' },
        }),
      );
      expect(revoked.count).toBe(1);
    });

    it('de app-rol heeft geen enkele toegang tot platformbeheerders en hun sessies', async () => {
      for (const t of ['platform_admins', 'platform_admin_sessions']) {
        await expect(raw.query(`SELECT 1 FROM ${t}`)).rejects.toThrow(/permission denied/i);
      }
    });

    it('het MFA-geheim moet versleuteld (v1:-prefix) worden opgeslagen', async () => {
      await expect(
        platform.transaction((tx) =>
          tx.platformAdmin.create({
            data: {
              email: 'x@example.com',
              emailNormalized: 'x@example.com',
              passwordHash: 'h',
              mfaSecret: 'JBSWY3DPEHPK3PXP',
            },
          }),
        ),
      ).rejects.toThrow(/platform_admins_mfa_secret_sealed_check/);
    });
  });

  describe('audit_logs en security_events: append-only', () => {
    it('de app-rol schrijft en leest alleen eigen rijen en kan niet wijzigen of verwijderen', async () => {
      await app.withTenant(a, async (tx) => {
        await tx.auditLog.create({ data: { tenantId: a, actorType: 'user', action: 'test.a' } });
        await tx.securityEvent.create({ data: { tenantId: a, eventType: 'test.a' } });
      });
      await app.withTenant(b, (tx) =>
        tx.auditLog.create({ data: { tenantId: b, actorType: 'system', action: 'test.b' } }),
      );
      const seen = await app.withTenant(a, (tx) => tx.auditLog.findMany());
      expect(seen.map((r) => r.action)).toEqual(['test.a']);

      await expect(
        app.withTenant(a, (tx) => tx.auditLog.updateMany({ data: { action: 'x' } })),
      ).rejects.toThrow(/permission denied/i);
      await expect(app.withTenant(a, (tx) => tx.auditLog.deleteMany())).rejects.toThrow(
        /permission denied/i,
      );
      await expect(
        app.withTenant(a, (tx) => tx.securityEvent.updateMany({ data: { eventType: 'x' } })),
      ).rejects.toThrow(/permission denied/i);
      await expect(app.withTenant(a, (tx) => tx.securityEvent.deleteMany())).rejects.toThrow(
        /permission denied/i,
      );
      await expect(raw.query('TRUNCATE audit_logs')).rejects.toThrow(/permission denied/i);
    });

    it('de app-rol kan geen rijen zonder tenant_id of met een andere tenant_id schrijven', async () => {
      await expect(
        app.withTenant(a, (tx) =>
          tx.auditLog.create({ data: { tenantId: null, actorType: 'system', action: 'x' } }),
        ),
      ).rejects.toThrow(/row-level security|violates/i);
      await expect(
        app.withTenant(a, (tx) =>
          tx.auditLog.create({ data: { tenantId: b, actorType: 'system', action: 'x' } }),
        ),
      ).rejects.toThrow(/row-level security|violates/i);
      await expect(
        app.withTenant(a, (tx) =>
          tx.securityEvent.create({ data: { tenantId: null, eventType: 'x' } }),
        ),
      ).rejects.toThrow(/row-level security|violates/i);
    });

    it('zonder context: 0 rijen; met context A geen rijen zonder tenant_id', async () => {
      for (const t of [
        'audit_logs',
        'security_events',
        'outbox_events',
        'users',
        'user_sessions',
      ]) {
        const { rows } = await raw.query(`SELECT count(*)::int AS n FROM ${t}`);
        expect(rows[0].n, t).toBe(0);
      }
    });

    it('de platformrol schrijft rijen zonder tenant_id en leest alles, maar kan niet wijzigen of verwijderen', async () => {
      await platform.transaction((tx) =>
        tx.auditLog.create({
          data: { tenantId: null, actorType: 'platform_admin', action: 'platform.test' },
        }),
      );
      const all = await platform.transaction((tx) => tx.auditLog.findMany());
      expect(all.map((r) => r.action).sort()).toEqual(['platform.test', 'test.a', 'test.b']);
      await expect(
        platform.transaction((tx) => tx.auditLog.updateMany({ data: { action: 'x' } })),
      ).rejects.toThrow(/permission denied/i);
      await expect(platform.transaction((tx) => tx.auditLog.deleteMany())).rejects.toThrow(
        /permission denied/i,
      );
      // De app-rol ziet de platformrij niet.
      const seen = await app.withTenant(a, (tx) => tx.auditLog.findMany());
      expect(seen.map((r) => r.action)).not.toContain('platform.test');
    });

    it('ook de tabeleigenaar kan niet wijzigen, verwijderen of legen (RLS + trigger)', async () => {
      await expect(owner.query(`UPDATE audit_logs SET action = 'x'`)).resolves.toMatchObject({
        rowCount: 0,
      });
      await expect(owner.query(`DELETE FROM audit_logs`)).resolves.toMatchObject({ rowCount: 0 });
      await expect(owner.query(`TRUNCATE audit_logs`)).rejects.toThrow(/append-only/);
      await expect(owner.query(`TRUNCATE security_events`)).rejects.toThrow(/append-only/);
    });
  });

  describe('tenant_invitations en opzoekfunctie', () => {
    let roleId: string;
    beforeAll(async () => {
      roleId = (
        await app.withTenant(a, (tx) =>
          tx.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: a, key: 'client' } } }),
        )
      ).id;
    });
    const invite = (tokenHash: string, patch: Record<string, unknown> = {}) =>
      app.withTenant(a, (tx) =>
        tx.tenantInvitation.create({
          data: {
            tenantId: a,
            email: 'Invitee@Example.com',
            emailNormalized: 'invitee@example.com',
            roleId,
            tokenHash,
            expiresAt: new Date(Date.now() + 3600_000),
            ...patch,
          },
        }),
      );

    it('geeft alleen een bruikbare uitnodiging terug, met uitsluitend de toegestane velden', async () => {
      const client = await app.withTenant(a, (tx) =>
        tx.client.create({
          data: {
            tenantId: a,
            firstName: 'I',
            lastName: 'Nvitee',
            email: 'invitee@example.com',
            emailNormalized: 'invitee@example.com',
          },
        }),
      );
      await invite(hash('1'), { clientId: client.id });
      const found = await app.lookupInvitation(hash('1'));
      expect(found).toMatchObject({
        tenantId: a,
        tenantName: 'T a',
        tenantStatus: 'active',
        primaryColor: '#abcdef',
        email: 'Invitee@Example.com',
        roleKey: 'client',
      });
      expect(Object.keys(found ?? {}).sort()).toEqual([
        'email',
        'expiresAt',
        'invitationId',
        'logoFileId',
        'primaryColor',
        'roleKey',
        'tenantId',
        'tenantName',
        'tenantStatus',
      ]);
      expect(await app.lookupInvitation(hash('9'))).toBeNull();
    });

    it('geeft niets voor verlopen, geaccepteerde of ingetrokken uitnodigingen', async () => {
      await invite(hash('2'), { expiresAt: new Date(Date.now() - 1000) });
      await invite(hash('3'), { acceptedAt: new Date() });
      await invite(hash('4'), { revokedAt: new Date() });
      for (const c of ['2', '3', '4']) expect(await app.lookupInvitation(hash(c)), c).toBeNull();
    });

    it('een uitnodiging kan niet naar een rol van een andere onderneming wijzen en niet tegelijk geaccepteerd en ingetrokken zijn', async () => {
      const roleB = (await app.withTenant(b, (tx) => tx.role.findFirstOrThrow())).id;
      await expect(invite(hash('5'), { roleId: roleB })).rejects.toThrow(/foreign key/i);
      await expect(
        invite(hash('6'), { acceptedAt: new Date(), revokedAt: new Date() }),
      ).rejects.toThrow(/final_state/);
    });

    it('is niet aanroepbaar door de platformrol', async () => {
      const p = new pg.Pool({ connectionString: scratch.urls.platform, max: 1 });
      try {
        await expect(p.query(`SELECT * FROM lookup_invitation_by_token_hash('x')`)).rejects.toThrow(
          /permission denied/i,
        );
      } finally {
        await p.end();
      }
    });
  });

  describe('outbox', () => {
    it('modules schrijven en lezen alleen eigen events en kunnen ze niet wijzigen of verwijderen', async () => {
      await app.withTenant(a, (tx) =>
        tx.outboxEvent.create({
          data: { tenantId: a, eventType: 'test.event', payload: { n: 1, secret: 'sealed' } },
        }),
      );
      await app.withTenant(b, (tx) =>
        tx.outboxEvent.create({
          data: { tenantId: b, eventType: 'test.event', payload: { n: 2 } },
        }),
      );
      expect(await app.withTenant(a, (tx) => tx.outboxEvent.count())).toBe(1);
      await expect(
        app.withTenant(a, (tx) =>
          tx.outboxEvent.create({ data: { tenantId: b, eventType: 'x', payload: {} } }),
        ),
      ).rejects.toThrow(/row-level security|violates/i);
      await expect(
        app.withTenant(a, (tx) => tx.outboxEvent.updateMany({ data: { processedAt: new Date() } })),
      ).rejects.toThrow(/permission denied/i);
      await expect(app.withTenant(a, (tx) => tx.outboxEvent.deleteMany())).rejects.toThrow(
        /permission denied/i,
      );
    });

    it('de relay claimt events van alle ondernemingen, markeert ze en verwijdert payload.secret', async () => {
      const seen: string[] = [];
      const n = await worker.processOutbox(10, async (events) => {
        seen.push(...events.map((e) => `${e.tenantId}:${e.eventType}`));
      });
      expect(n).toBe(2);
      expect(new Set(seen)).toEqual(new Set([`${a}:test.event`, `${b}:test.event`]));
      const rows = await app.withTenant(a, (tx) => tx.outboxEvent.findMany());
      expect(rows[0]?.processedAt).not.toBeNull();
      expect(rows[0]?.payload).toEqual({ n: 1 });
      // Tweede run: niets meer.
      expect(await worker.processOutbox(10, async () => undefined)).toBe(0);
    });

    it('bij een fout in de handler blijven events onverwerkt; twee gelijktijdige relays pakken nooit hetzelfde event (SKIP LOCKED)', async () => {
      for (let i = 0; i < 6; i++) {
        await app.withTenant(a, (tx) =>
          tx.outboxEvent.create({ data: { tenantId: a, eventType: 'bulk', payload: { i } } }),
        );
      }
      await expect(
        worker.processOutbox(10, async () => {
          throw new Error('boom');
        }),
      ).rejects.toThrow('boom');
      expect(
        await app.withTenant(a, (tx) => tx.outboxEvent.count({ where: { processedAt: null } })),
      ).toBe(6);

      const claimed: string[][] = [[], []];
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      const first = worker.processOutbox(3, async (events) => {
        claimed[0] = events.map((e) => e.id);
        await gate; // houdt de vergrendeling vast terwijl de tweede relay draait
      });
      await new Promise((r) => setTimeout(r, 200));
      await worker.processOutbox(3, async (events) => {
        claimed[1] = events.map((e) => e.id);
      });
      release();
      await first;
      expect(claimed[0]).toHaveLength(3);
      expect(claimed[1]).toHaveLength(3);
      expect(new Set([...(claimed[0] ?? []), ...(claimed[1] ?? [])]).size).toBe(6);
    });

    it('relay-functies zijn SECURITY DEFINER met vaste search_path en alleen voor livcoach_worker uitvoerbaar', async () => {
      const { rows } = await raw.query(`
        SELECT p.proname, p.prosecdef, p.proconfig,
               has_function_privilege('livcoach_app', p.oid, 'EXECUTE') AS app,
               has_function_privilege('livcoach_platform', p.oid, 'EXECUTE') AS platform,
               has_function_privilege('livcoach_worker', p.oid, 'EXECUTE') AS worker,
               has_function_privilege('livcoach_readonly', p.oid, 'EXECUTE') AS readonly,
               has_function_privilege('public', p.oid, 'EXECUTE') AS public
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname IN ('claim_outbox_events', 'mark_outbox_events_processed', 'lookup_invitation_by_token_hash')`);
      expect(rows).toHaveLength(3);
      for (const r of rows) {
        expect(r.prosecdef).toBe(true);
        expect(r.proconfig).toEqual(['search_path=pg_catalog, pg_temp']);
        const isRelay = r.proname !== 'lookup_invitation_by_token_hash';
        expect([r.app, r.platform, r.worker, r.readonly, r.public], r.proname).toEqual(
          isRelay ? [false, false, true, false, false] : [true, false, false, false, false],
        );
      }
    });

    it('de app-rol krijgt permission denied op beide relay-functies', async () => {
      await expect(raw.query('SELECT * FROM claim_outbox_events(10)')).rejects.toThrow(
        /permission denied/i,
      );
      await expect(
        raw.query('SELECT mark_outbox_events_processed($1::uuid[])', [[a]]),
      ).rejects.toThrow(/permission denied/i);
    });

    it('livcoach_worker kan geen enkele tabel lezen of schrijven en is geen superuser of BYPASSRLS', async () => {
      const { rows } = await workerRaw.query(
        `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm')
           AND (has_table_privilege('livcoach_worker', c.oid,
                  'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
                OR has_any_column_privilege('livcoach_worker', c.oid, 'SELECT, INSERT, UPDATE, REFERENCES'))`,
      );
      expect(rows).toEqual([]);
      for (const t of ['outbox_events', 'users', 'tenants', 'audit_logs', 'platform_admins']) {
        await expect(workerRaw.query(`SELECT 1 FROM ${t}`), t).rejects.toThrow(
          /permission denied/i,
        );
      }
      await expect(
        workerRaw.query(`UPDATE outbox_events SET processed_at = now()`),
      ).rejects.toThrow(/permission denied/i);
      const role = await workerRaw.query(
        `SELECT rolsuper, rolbypassrls, rolcreatedb, rolcreaterole FROM pg_roles WHERE rolname = current_user`,
      );
      expect(role.rows[0]).toEqual({
        rolsuper: false,
        rolbypassrls: false,
        rolcreatedb: false,
        rolcreaterole: false,
      });
    });
  });
});
