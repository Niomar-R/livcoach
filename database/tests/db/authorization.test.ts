import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrateDown } from '../../scripts/migrate-down.js';
import { createAppDatabase, createPlatformDatabase } from '../../src/index.js';
import type { AppDatabase, PlatformDatabase } from '../../src/index.js';
import {
  createScratchDatabase,
  runMigrateDeploy,
  uniqueSuffix,
  type ScratchDatabase,
} from './helpers.js';

const CRM_STAFF = [
  'crm.clients.invite',
  'crm.clients.read',
  'crm.clients.write',
  'crm.consents.read',
  'crm.consents.write',
  'crm.documents.read',
  'crm.documents.write',
  'crm.goals.read',
  'crm.goals.write',
  'crm.intakes.read',
  'crm.intakes.write',
  'crm.notes.read',
  'crm.notes.write',
  'crm.preferences.read',
  'crm.preferences.write',
];
const CRM_SELF = ['crm.self.consents', 'crm.self.documents', 'crm.self.intake', 'crm.self.read'];
// P2.3: pakketten (CRM) en afspraken (Scheduling).
const P23_STAFF = [
  'crm.packages.read',
  'crm.packages.write',
  'scheduling.appointments.read',
  'scheduling.appointments.write',
];
const P23_SELF = ['crm.self.packages', 'scheduling.self.appointments'];
// P3.1: oefeningendatabase (module Training); standaard voor owner en trainer.
const P31_STAFF = ['training.exercises.read', 'training.exercises.write'];
// P2.5: Privacy; standaard alleen voor de rol owner.
const P25_OWNER_ONLY = ['privacy.deletion.request', 'privacy.export.request'];
const PERMISSIONS_CURRENT = [
  'audit.logs.read',
  ...CRM_STAFF,
  ...CRM_SELF,
  ...P23_STAFF,
  ...P23_SELF,
  ...P31_STAFF,
  ...P25_OWNER_ONLY,
  'files.files.read',
  'files.files.read_all',
  'files.files.upload',
  'files.grants.manage',
  'identity.invitations.manage',
  'identity.invitations.read',
  'identity.roles.assign',
  'identity.sessions.revoke',
  'identity.users.read',
  'tenants.modules.manage',
].sort();
const MODULES = [
  'crm',
  'training',
  'nutrition',
  'progress',
  'communication',
  'scheduling',
  'finance',
  'integrations',
];

// Echte PostgreSQL: permissions, role_permissions, subscriptions, module_entitlements,
// idempotency_keys en de smalle SECURITY DEFINER-functies voor de platformrol (P1.3).
describe('autorisatie, abonnementen en idempotentie op databaseniveau', () => {
  let scratch: ScratchDatabase;
  let app: AppDatabase;
  let platform: PlatformDatabase;
  let raw: pg.Pool;
  let platformRaw: pg.Pool;
  let owner: pg.Pool;
  let a: string;
  let b: string;
  let planId: string;

  beforeAll(async () => {
    scratch = await createScratchDatabase();
    app = createAppDatabase(scratch.urls.app);
    platform = createPlatformDatabase(scratch.urls.platform);
    raw = new pg.Pool({ connectionString: scratch.urls.app, max: 1 });
    platformRaw = new pg.Pool({ connectionString: scratch.urls.platform, max: 1 });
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
        await platform.createSystemRolesIn(tx, t.id);
        return t.id;
      });
    a = await make('a');
    b = await make('b');
    planId = (
      await platform.transaction((tx) =>
        tx.subscriptionPlan.create({
          data: { name: `dev-${s}`, includedModules: ['crm', 'training'] },
        }),
      )
    ).id;
  });

  afterAll(async () => {
    await raw?.end();
    await platformRaw?.end();
    await owner?.end();
    await app?.disconnect();
    await platform?.disconnect();
    await scratch?.drop();
  });

  describe('permissions en role_permissions', () => {
    it('de lijst (P1, Files en CRM) staat in de migraties, in de vorm module.onderwerp.actie', async () => {
      const { rows } = await raw.query('SELECT code, module_key FROM permissions ORDER BY code');
      expect(rows.map((r) => r.code)).toEqual(PERMISSIONS_CURRENT);
      for (const r of rows) expect(r.code.split('.')[0]).toBe(r.module_key);
    });

    it('CHECK weigert een recht dat niet de vorm module.onderwerp.actie heeft of een afwijkende module_key', async () => {
      await expect(
        owner.query(
          `INSERT INTO permissions (id, code, module_key) VALUES (uuidv7(), 'nodots', 'nodots')`,
        ),
      ).rejects.toThrow(/permissions_code_format_check/);
      await expect(
        owner.query(
          `INSERT INTO permissions (id, code, module_key) VALUES (uuidv7(), 'a.b.c', 'x')`,
        ),
      ).rejects.toThrow(/permissions_module_key_check/);
    });

    it('owner krijgt alle rechten, trainer het CRM-beheer en client alleen crm.self.*, per onderneming', async () => {
      for (const t of [a, b]) {
        const rows = await app.withTenant(t, (tx) =>
          tx.rolePermission.findMany({
            select: { role: { select: { key: true } }, permission: { select: { code: true } } },
          }),
        );
        const of = (key: string) =>
          rows
            .filter((r) => r.role.key === key)
            .map((r) => r.permission.code)
            .sort();
        expect(of('owner')).toEqual(PERMISSIONS_CURRENT);
        expect(of('trainer')).toEqual([...CRM_STAFF, ...P23_STAFF, ...P31_STAFF].sort());
        expect(of('client')).toEqual([...CRM_SELF, ...P23_SELF].sort());
      }
    });

    it('createSystemRoles is idempotent en geeft geen dubbele koppelingen', async () => {
      await platform.createSystemRoles(a);
      const n = await app.withTenant(a, (tx) => tx.rolePermission.count());
      expect(n).toBe(
        PERMISSIONS_CURRENT.length +
          CRM_STAFF.length +
          P23_STAFF.length +
          P31_STAFF.length +
          CRM_SELF.length +
          P23_SELF.length,
      );
    });

    it('de applicatierol leest alleen eigen koppelingen en kan niets schrijven of verwijderen', async () => {
      const own = await app.withTenant(a, (tx) => tx.rolePermission.findMany());
      expect(new Set(own.map((r) => r.tenantId))).toEqual(new Set([a]));
      expect(
        await app.withTenant('0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b', (tx) =>
          tx.rolePermission.count(),
        ),
      ).toBe(0);
      await expect(app.withTenant(a, (tx) => tx.rolePermission.deleteMany())).rejects.toThrow(
        /permission denied/i,
      );
      await expect(
        app.withTenant(a, (tx) => tx.rolePermission.updateMany({ data: { roleId: randomUUID() } })),
      ).rejects.toThrow(/permission denied/i);
      await expect(app.withTenant(a, (tx) => tx.permission.deleteMany())).rejects.toThrow(
        /permission denied/i,
      );
      await expect(
        app.withTenant(a, (tx) =>
          tx.permission.create({ data: { code: 'a.b.c', moduleKey: 'a' } }),
        ),
      ).rejects.toThrow(/permission denied/i);
    });

    it('zonder tenantcontext geeft role_permissions geen rijen', async () => {
      const { rows } = await raw.query('SELECT count(*)::int AS n FROM role_permissions');
      expect(rows[0].n).toBe(0);
    });

    it('livcoach_platform heeft geen enkele grant op permissions, role_permissions, uitnodigingen en de outbox', async () => {
      const { rows } = await owner.query(
        `SELECT c.relname,
                has_table_privilege('livcoach_platform', c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES') AS t,
                has_any_column_privilege('livcoach_platform', c.oid, 'SELECT, INSERT, UPDATE, REFERENCES') AS c
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relname IN
           ('permissions', 'role_permissions', 'tenant_invitations', 'password_reset_tokens', 'outbox_events', 'roles', 'user_roles')`,
      );
      expect(rows).toHaveLength(7);
      for (const r of rows) expect([r.relname, r.t, r.c]).toEqual([r.relname, false, false]);
    });

    it('backfill: na down en up krijgen bestaande ondernemingen hun standaardrechten', async () => {
      const db = await createScratchDatabase(false);
      try {
        runMigrateDeploy(db.urls.migrate);
        const reverted = await migrateDown(db.urls.migrate, 16);
        expect(reverted).toHaveLength(16);
        const o = new pg.Client({ connectionString: db.urls.migrate });
        await o.connect();
        try {
          // Bestaande onderneming met rollen volgens de oude `create_system_roles` (zonder rechten).
          const tenant = randomUUID();
          await platformInsertTenant(db.urls.platform, tenant);
          await platformRoles(db.urls.platform, tenant);
          runMigrateDeploy(db.urls.migrate);
          const appDb = createAppDatabase(db.urls.app);
          try {
            expect(await appDb.withTenant(tenant, (tx) => tx.rolePermission.count())).toBe(
              PERMISSIONS_CURRENT.length +
                CRM_STAFF.length +
                P23_STAFF.length +
                P31_STAFF.length +
                CRM_SELF.length +
                P23_SELF.length,
            );
          } finally {
            await appDb.disconnect();
          }
        } finally {
          await o.end();
        }
      } finally {
        await db.drop();
      }
    });
  });

  describe('subscription_plans, subscriptions en module_entitlements', () => {
    it('de migraties bevatten geen plannen en dus geen prijzen (D-108)', async () => {
      const db = await createScratchDatabase();
      try {
        const c = new pg.Client({ connectionString: db.urls.migrate });
        await c.connect();
        try {
          const { rows } = await c.query('SELECT count(*)::int AS n FROM subscription_plans');
          expect(rows[0].n).toBe(0);
        } finally {
          await c.end();
        }
      } finally {
        await db.drop();
      }
    });

    it('CHECK-constraints: onbekende module, negatieve prijs, vreemde status en valuta worden geweigerd', async () => {
      await expect(
        platform.transaction((tx) =>
          tx.subscriptionPlan.create({
            data: { name: `x-${uniqueSuffix()}`, includedModules: ['bogus'] },
          }),
        ),
      ).rejects.toThrow(/included_modules_check/);
      await expect(
        platform.transaction((tx) =>
          tx.subscriptionPlan.create({
            data: { name: `y-${uniqueSuffix()}`, includedModules: [], priceCents: -1 },
          }),
        ),
      ).rejects.toThrow(/price_check/);
      await expect(
        platform.transaction((tx) =>
          tx.subscriptionPlan.create({
            data: { name: `z-${uniqueSuffix()}`, includedModules: [], currency: 'eur' },
          }),
        ),
      ).rejects.toThrow(/currency_check/);
      await expect(
        platform.transaction((tx) =>
          tx.subscription.create({ data: { tenantId: a, planId, status: 'bogus' } }),
        ),
      ).rejects.toThrow(/subscriptions_status_check/);
      await expect(
        platform.transaction((tx) =>
          tx.moduleEntitlement.create({
            data: { tenantId: a, moduleKey: 'bogus', enabledByPlan: true },
          }),
        ),
      ).rejects.toThrow(/module_key_check/);
    });

    it('het platform wijst een abonnement en entitlements toe; effectief = plan EN onderneming', async () => {
      for (const t of [a, b]) {
        await platform.transaction(async (tx) => {
          await tx.subscription.create({ data: { tenantId: t, planId } });
          for (const key of MODULES) {
            await tx.moduleEntitlement.create({
              data: {
                tenantId: t,
                moduleKey: key,
                enabledByPlan: ['crm', 'training'].includes(key),
              },
            });
          }
        });
      }
      const rows = await app.withTenant(a, (tx) =>
        tx.moduleEntitlement.findMany({ orderBy: { moduleKey: 'asc' } }),
      );
      expect(rows).toHaveLength(MODULES.length);
      expect(new Set(rows.map((r) => r.tenantId))).toEqual(new Set([a]));
      expect(rows.filter((r) => r.enabledByPlan).map((r) => r.moduleKey)).toEqual([
        'crm',
        'training',
      ]);
      expect(rows.every((r) => r.enabledByTenant)).toBe(true);
      // één abonnement per onderneming
      await expect(
        platform.transaction((tx) => tx.subscription.create({ data: { tenantId: a, planId } })),
      ).rejects.toThrow(/Unique constraint|subscriptions_tenant_id_key/);
    });

    it('de onderneming wijzigt alleen haar eigen uitschakel-vlag, nooit enabled_by_plan of een rij van een ander', async () => {
      const done = await app.withTenant(a, (tx) =>
        tx.moduleEntitlement.updateMany({
          where: { moduleKey: 'crm' },
          data: { enabledByTenant: false },
        }),
      );
      expect(done.count).toBe(1);
      await expect(
        app.withTenant(a, (tx) =>
          tx.moduleEntitlement.updateMany({
            where: { moduleKey: 'crm' },
            data: { enabledByPlan: false },
          }),
        ),
      ).rejects.toThrow(/permission denied/i);
      // RLS: de update raakt alleen de eigen rij; B blijft ongemoeid.
      const bRow = await app.withTenant(b, (tx) =>
        tx.moduleEntitlement.findFirstOrThrow({ where: { moduleKey: 'crm' } }),
      );
      expect(bRow.enabledByTenant).toBe(true);
      const cross = await raw.query(`SELECT set_config('app.tenant_id', $1, false)`, [a]);
      expect(cross.rowCount).toBe(1);
      const other = await raw.query(
        `UPDATE module_entitlements SET enabled_by_tenant = false WHERE tenant_id = $1`,
        [b],
      );
      expect(other.rowCount).toBe(0);
      await raw.query(`RESET app.tenant_id`);
      await expect(
        app.withTenant(a, (tx) =>
          tx.moduleEntitlement.create({ data: { tenantId: a, moduleKey: 'finance' } }),
        ),
      ).rejects.toThrow(/permission denied/i);
      await expect(app.withTenant(a, (tx) => tx.moduleEntitlement.deleteMany())).rejects.toThrow(
        /permission denied/i,
      );
      await expect(
        app.withTenant(a, (tx) => tx.subscription.updateMany({ data: { status: 'active' } })),
      ).rejects.toThrow(/permission denied/i);
    });

    it('de platformrol wijzigt enabled_by_plan maar niet de vlag van de onderneming; de app-rol leest geen plannen', async () => {
      await platform.transaction((tx) =>
        tx.moduleEntitlement.updateMany({
          where: { tenantId: a, moduleKey: 'nutrition' },
          data: { enabledByPlan: true },
        }),
      );
      await expect(
        platform.transaction((tx) =>
          tx.moduleEntitlement.updateMany({
            where: { tenantId: a },
            data: { enabledByTenant: true },
          }),
        ),
      ).rejects.toThrow(/permission denied/i);
      await expect(platform.transaction((tx) => tx.moduleEntitlement.deleteMany())).rejects.toThrow(
        /permission denied/i,
      );
      await expect(raw.query('SELECT * FROM subscription_plans')).rejects.toThrow(
        /permission denied/i,
      );
      // zonder tenantcontext geen rijen
      const { rows } = await raw.query('SELECT count(*)::int AS n FROM module_entitlements');
      expect(rows[0].n).toBe(0);
    });
  });

  describe('functies voor de platformrol', () => {
    const payload = { template: 'invitation', secret: 'v1:opaque' };

    it('provision_owner_invitation maakt uitnodiging en mail-event atomair in de lopende platformtransactie', async () => {
      const invitationId = randomUUID();
      await platform.transaction((tx) =>
        platform.provisionOwnerInvitation(tx, {
          tenantId: a,
          invitationId,
          email: '  Eigenaar@Example.COM ',
          tokenHash: 'h'.repeat(64),
          expiresAt: new Date(Date.now() + 3600_000),
          eventPayload: payload,
        }),
      );
      const inv = await app.withTenant(a, (tx) =>
        tx.tenantInvitation.findUniqueOrThrow({
          where: { tenantId_id: { tenantId: a, id: invitationId } },
          include: { role: true },
        }),
      );
      expect(inv.emailNormalized).toBe('eigenaar@example.com');
      expect(inv.email).toBe('Eigenaar@Example.COM');
      expect(inv.role.key).toBe('owner');
      const events = await app.withTenant(a, (tx) =>
        tx.outboxEvent.findMany({ where: { eventType: 'identity.invitation.created' } }),
      );
      expect(events).toHaveLength(1);
      expect(events[0]?.payload).toEqual(payload);
    });

    it('een terugrollende platformtransactie laat geen uitnodiging en geen event achter', async () => {
      const invitationId = randomUUID();
      await expect(
        platform.transaction(async (tx) => {
          await platform.provisionOwnerInvitation(tx, {
            tenantId: b,
            invitationId,
            email: 'weg@example.com',
            tokenHash: 'g'.repeat(64),
            expiresAt: new Date(Date.now() + 3600_000),
            eventPayload: payload,
          });
          throw new Error('rollback');
        }),
      ).rejects.toThrow('rollback');
      expect(await app.withTenant(b, (tx) => tx.tenantInvitation.count())).toBe(0);
      expect(
        await app.withTenant(b, (tx) =>
          tx.outboxEvent.count({ where: { eventType: 'identity.invitation.created' } }),
        ),
      ).toBe(0);
    });

    it('geweigerd voor een geblokkeerde of gesloten onderneming en voor een onderneming zonder rollen', async () => {
      const s = uniqueSuffix();
      const mk = (status: string) =>
        platform.transaction((tx) =>
          tx.tenant.create({
            data: { name: 'x', slug: `s-${status}-${s}`, loginCode: `c${status}${s}`, status },
          }),
        );
      const suspended = await mk('suspended');
      const active = await mk('active'); // zonder rollen
      const call = (tenantId: string) =>
        platform.transaction((tx) =>
          platform.provisionOwnerInvitation(tx, {
            tenantId,
            invitationId: randomUUID(),
            email: 'x@example.com',
            tokenHash: randomUUID().replaceAll('-', '').repeat(2),
            expiresAt: new Date(Date.now() + 3600_000),
            eventPayload: payload,
          }),
        );
      await expect(call(suspended.id)).rejects.toThrow(/not eligible/);
      await expect(call(active.id)).rejects.toThrow(/no owner role/);
      await expect(call(randomUUID())).rejects.toThrow(/not eligible/);
    });

    it('emit_entitlement_changed schrijft precies één outbox-event van het juiste type', async () => {
      await platform.transaction((tx) => platform.emitEntitlementChanged(tx, a));
      const events = await app.withTenant(a, (tx) =>
        tx.outboxEvent.findMany({ where: { eventType: 'subscriptions.entitlement.changed' } }),
      );
      expect(events).toHaveLength(1);
      expect(events[0]?.payload).toEqual({});
    });

    it('alleen livcoach_platform mag de functies aanroepen en de platformrol schrijft niet rechtstreeks', async () => {
      const { rows } = await owner.query(
        `SELECT p.proname, p.prosecdef, p.proconfig,
                has_function_privilege('livcoach_platform', p.oid, 'EXECUTE') AS platform,
                has_function_privilege('livcoach_app', p.oid, 'EXECUTE') AS app,
                has_function_privilege('livcoach_worker', p.oid, 'EXECUTE') AS worker,
                has_function_privilege('livcoach_readonly', p.oid, 'EXECUTE') AS readonly,
                has_function_privilege('public', p.oid, 'EXECUTE') AS public
         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'public' AND p.proname IN ('provision_owner_invitation', 'emit_entitlement_changed')
         ORDER BY 1`,
      );
      expect(rows.map((r) => r.proname)).toEqual([
        'emit_entitlement_changed',
        'provision_owner_invitation',
      ]);
      for (const r of rows) {
        expect(r.prosecdef).toBe(true);
        expect(r.proconfig).toEqual(['search_path=pg_catalog, pg_temp']);
        expect([r.platform, r.app, r.worker, r.readonly, r.public]).toEqual([
          true,
          false,
          false,
          false,
          false,
        ]);
      }
      await expect(raw.query(`SELECT emit_entitlement_changed($1::uuid)`, [a])).rejects.toThrow(
        /permission denied/i,
      );
      await expect(
        platformRaw.query(
          `INSERT INTO outbox_events (id, tenant_id, event_type, payload) VALUES (uuidv7(), $1, 'x.y.z', '{}')`,
          [a],
        ),
      ).rejects.toThrow(/permission denied/i);
    });

    it('het eigenaarsbeleid laat via de functie geen ander eventtype of een niet-owner-rol toe', async () => {
      await expect(
        owner.query(
          `INSERT INTO outbox_events (id, tenant_id, event_type, payload) VALUES (uuidv7(), $1, 'identity.something.else', '{}')`,
          [a],
        ),
      ).rejects.toThrow(/row-level security/i);
    });
  });

  describe('idempotency_keys', () => {
    const key = () => randomUUID();
    const insert = (
      db: AppDatabase,
      tenantId: string,
      k: string,
      endpoint = 'POST /x',
      hash = 'h',
    ) =>
      db.withTenant(tenantId, (tx) =>
        tx.idempotencyKey.create({
          data: {
            tenantId,
            endpoint,
            key: k,
            requestHash: hash,
            actorType: 'user',
            actorId: randomUUID(),
            expiresAt: new Date(Date.now() + 60_000),
          },
        }),
      );

    it('UNIQUE (tenant_id, endpoint, key): dezelfde sleutel kan bij een andere onderneming of een ander endpoint', async () => {
      const k = key();
      await insert(app, a, k);
      await expect(insert(app, a, k)).rejects.toThrow(
        /Unique constraint|idempotency_keys_tenant_id_endpoint_key_key/,
      );
      await insert(app, b, k);
      await insert(app, a, k, 'POST /y');
    });

    it('een onderneming ziet alleen eigen rijen en geen platformrijen; zonder context niets', async () => {
      const k = key();
      await insert(app, a, k, 'POST /iso');
      expect(
        await app.withTenant(b, (tx) =>
          tx.idempotencyKey.count({ where: { endpoint: 'POST /iso' } }),
        ),
      ).toBe(0);
      const { rows } = await raw.query('SELECT count(*)::int AS n FROM idempotency_keys');
      expect(rows[0].n).toBe(0);
    });

    it('de platformscope (tenant_id NULL) is uniek per endpoint en sleutel en voor de platformrol de enige zichtbare', async () => {
      const k = key();
      const row = (kk: string) =>
        platform.transaction((tx) =>
          tx.idempotencyKey.create({
            data: {
              tenantId: null,
              endpoint: 'POST /platform/tenants',
              key: kk,
              requestHash: 'h',
              actorType: 'platform_admin',
              actorId: randomUUID(),
              expiresAt: new Date(Date.now() + 60_000),
            },
          }),
        );
      await row(k);
      await expect(row(k)).rejects.toThrow(
        /Unique constraint|idempotency_keys_platform_endpoint_key_key/,
      );
      const seen = await platform.transaction((tx) => tx.idempotencyKey.findMany());
      expect(seen.every((r) => r.tenantId === null)).toBe(true);
      expect(seen.length).toBeGreaterThan(0);
      // De platformrol kan geen rij van een onderneming schrijven.
      await expect(
        platform.transaction((tx) =>
          tx.idempotencyKey.create({
            data: {
              tenantId: a,
              endpoint: 'POST /p',
              key: key(),
              requestHash: 'h',
              actorType: 'user',
              actorId: randomUUID(),
              expiresAt: new Date(Date.now() + 60_000),
            },
          }),
        ),
      ).rejects.toThrow(/row-level security/i);
    });

    it('scope-CHECK: platformactor alleen zonder tenant, gebruiker alleen met tenant; geen DELETE-grant', async () => {
      await expect(
        app.withTenant(a, (tx) =>
          tx.idempotencyKey.create({
            data: {
              tenantId: a,
              endpoint: 'POST /c',
              key: key(),
              requestHash: 'h',
              actorType: 'platform_admin',
              actorId: randomUUID(),
              expiresAt: new Date(Date.now() + 60_000),
            },
          }),
        ),
      ).rejects.toThrow(/scope_check/);
      await expect(app.withTenant(a, (tx) => tx.idempotencyKey.deleteMany())).rejects.toThrow(
        /permission denied/i,
      );
    });
  });
});

// Hulpfuncties voor de backfilltest: een bestaande onderneming met rollen zoals vóór P1.3.
async function platformInsertTenant(platformUrl: string, id: string): Promise<void> {
  const c = new pg.Client({ connectionString: platformUrl });
  await c.connect();
  try {
    await c.query(
      `INSERT INTO tenants (id, name, slug, login_code, status) VALUES ($1, 'bf', $2, $3, 'active')`,
      [id, `bf-${uniqueSuffix()}`, `BF${uniqueSuffix()}`],
    );
  } finally {
    await c.end();
  }
}

async function platformRoles(platformUrl: string, id: string): Promise<void> {
  const c = new pg.Client({ connectionString: platformUrl });
  await c.connect();
  try {
    await c.query('SELECT create_system_roles($1::uuid)', [id]);
  } finally {
    await c.end();
  }
}
