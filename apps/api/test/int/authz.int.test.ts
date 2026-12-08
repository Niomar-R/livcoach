import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Controller, Get, Post, type INestApplication } from '@nestjs/common';
import { MetadataScanner, ModulesContainer, Reflector } from '@nestjs/core';
import { entitlementCacheKey } from '@livcoach/domain';
import type { AppDatabase } from '@livcoach/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { APP_DATABASE } from '../../src/infrastructure/tokens.js';
import {
  AuthenticatedOnly,
  RequiresModule,
  RequiresPermission,
  resolveDeclaration,
} from '../../src/modules/access-control/public/declarations.js';
import { PERMISSIONS } from '../../src/modules/access-control/public/permissions.js';
import { CurrentAuth, type AuthContext } from '../../src/modules/identity/public/auth-context.js';
import {
  createTestEnv,
  flushRateLimits,
  platformAdminLogin,
  queryOwner,
  type TestEnv,
} from './helpers.js';
import {
  API,
  bearer,
  createClientWithAccount,
  createPlan,
  http,
  inviteStaff,
  login,
  provisionTenant,
  type Account,
  type Tenant,
} from './world.js';

/** Alleen voor de tests: routes van een "echte" module (crm bestaat in P1 nog niet) en één bewust niet-gedeclareerde route. */
@Controller('test-authz')
class TestAuthzController {
  @RequiresModule('crm')
  @AuthenticatedOnly()
  @Get('crm')
  crmRead(@CurrentAuth() auth: AuthContext) {
    return { ok: true, tenantId: auth.tenantId };
  }

  @RequiresModule('crm')
  @AuthenticatedOnly()
  @Post('crm')
  crmWrite() {
    return { ok: true };
  }

  @RequiresModule('crm')
  @RequiresPermission(PERMISSIONS.identityUsersRead)
  @Get('crm-restricted')
  crmRestricted() {
    return { ok: true };
  }

  @RequiresModule('finance')
  @AuthenticatedOnly()
  @Get('finance')
  finance() {
    return { ok: true };
  }

  @Get('undeclared')
  undeclared() {
    return { ok: true };
  }
}

interface RouteInfo {
  route: string;
  controller: string;
  problems: string[];
}

/** Doorloopt alle geregistreerde routes en geeft per route de problemen met de autorisatieverklaring. */
function walkRoutes(app: INestApplication): RouteInfo[] {
  const reflector = new Reflector();
  const scanner = new MetadataScanner();
  const routes: RouteInfo[] = [];
  for (const moduleRef of app.get(ModulesContainer).values()) {
    for (const wrapper of moduleRef.controllers.values()) {
      const instance = wrapper.instance as object | undefined;
      const metatype = wrapper.metatype;
      if (!instance || !metatype) continue;
      const prototype = Object.getPrototypeOf(instance) as Record<string, unknown>;
      for (const name of scanner.getAllMethodNames(prototype)) {
        const handler = prototype[name] as object;
        if (Reflect.getMetadata('path', handler) === undefined) continue;
        const method = Reflect.getMetadata('method', handler) as number;
        const declaration = resolveDeclaration(reflector, handler, metatype);
        routes.push({
          route: `${method}:${String(Reflect.getMetadata('path', metatype))}/${String(Reflect.getMetadata('path', handler))}`,
          controller: `${metatype.name}.${name}`,
          problems: declaration.kind === 'tenant' ? declaration.problems : [],
        });
      }
    }
  }
  return routes;
}

describe('autorisatie: lagen 1 tot en met 4, entitlements, rechten, tenantisolatie', () => {
  let env: TestEnv;
  let app: INestApplication;
  let admin: { token: string; adminId: string };
  let a: Tenant;
  let b: Tenant;
  let trainerA: Account;
  let clientA: Account;
  let trainerB: Account;

  const get = (path: string, who: { accessToken: string }) =>
    http(app).get(`${API}${path}`).set(bearer(who.accessToken));
  const patch = (path: string, who: { accessToken: string }) =>
    http(app).put(`${API}${path}`).set(bearer(who.accessToken));
  const call = (method: string, path: string, token: string, body?: object) => {
    const url = `${API}${path}`;
    switch (method) {
      case 'post':
        return http(app).post(url).set(bearer(token)).send(body);
      case 'put':
        return http(app).put(url).set(bearer(token)).send(body);
      default:
        return http(app).get(url).set(bearer(token));
    }
  };
  const security = (tenantId: string, eventType: string) =>
    queryOwner<{ metadata: Record<string, unknown> }>(
      env.urls.platform,
      `SELECT metadata FROM security_events WHERE tenant_id = $1 AND event_type = $2 ORDER BY occurred_at`,
      [tenantId, eventType],
    );

  beforeAll(async () => {
    env = await createTestEnv({}, { controllers: [TestAuthzController] });
    app = env.app;
    admin = await platformAdminLogin(app);
    const planId = await createPlan(app, admin.token, ['crm', 'training']);
    a = await provisionTenant(env, admin.token, planId, 'alpha');
    b = await provisionTenant(env, admin.token, planId, 'beta');
    trainerA = await inviteStaff(env, a, 'trainer-a');
    trainerB = await inviteStaff(env, b, 'trainer-b');
    clientA = (await createClientWithAccount(env, a, a.owner.accessToken, 'client-a')).account;
  });

  afterAll(async () => {
    await env?.close();
  });

  describe('declaraties', () => {
    it('elke geregistreerde route is gedeclareerd; alleen de bewust niet-gedeclareerde testroute valt op', () => {
      const routes = walkRoutes(app);
      expect(routes.length).toBeGreaterThan(40);
      const broken = routes.filter((r) => r.problems.length > 0);
      expect(broken.map((r) => r.controller)).toEqual(['TestAuthzController.undeclared']);
      // De walker ziet de verklaringen echt: een bekende route is volledig gedeclareerd.
      expect(routes.some((r) => r.controller === 'TenantAdminController.createInvitation')).toBe(
        true,
      );
    });

    it('een route zonder declaratie wordt geweigerd, ook voor de eigenaar', async () => {
      const res = await get('/test-authz/undeclared', a.owner).expect(403);
      expect(res.body.code).toBe('endpoint_not_declared');
    });

    it('de rechtenlijst in code is gelijk aan de tabel permissions', async () => {
      const rows = await queryOwner<{ code: string }>(
        env.urls.migrate,
        'SELECT code FROM permissions',
      );
      expect(rows.map((r) => r.code).sort()).toEqual(Object.values(PERMISSIONS).sort());
    });
  });

  describe('laag 1 en 2: authenticatie en tenanttype', () => {
    it('zonder token is elk beschermd endpoint 401', async () => {
      await http(app).get(`${API}/tenant/modules`).expect(401);
      await http(app).get(`${API}/tenant/users`).expect(401);
      await http(app).get(`${API}/platform/tenants`).expect(401);
      await http(app).get(`${API}/test-authz/crm`).expect(401);
    });

    it('platform kan geen tenant-endpoints en een tenanttoken geen platform-endpoints', async () => {
      await http(app).get(`${API}/tenant/modules`).set(bearer(admin.token)).expect(401);
      await http(app).get(`${API}/tenant/users`).set(bearer(admin.token)).expect(401);
      await get('/platform/tenants', a.owner).expect(401);
      await get('/platform/audit-logs', a.owner).expect(401);
      await http(app)
        .post(`${API}/platform/tenants`)
        .set(bearer(a.owner.accessToken))
        .send({})
        .expect(401);
    });
  });

  describe('laag 4: rechten', () => {
    const ownerEndpoints: [string, string, object?][] = [
      ['get', '/tenant/invitations'],
      ['post', '/tenant/invitations', { email: 'x@example.com', roleKey: 'trainer' }],
      ['get', '/tenant/users'],
      ['get', '/tenant/audit-logs'],
      ['put', '/tenant/modules/crm', { enabled: false }],
    ];

    it('een trainer en een klant kunnen geen eigenaaracties; de eigenaar wel', async () => {
      for (const who of [trainerA, clientA]) {
        for (const [method, path, body] of ownerEndpoints) {
          const res = await call(method, path, who.accessToken, body);
          expect([method, path, res.status, res.body.code]).toEqual([
            method,
            path,
            403,
            'permission_denied',
          ]);
        }
        await http(app)
          .put(`${API}/tenant/users/${a.owner.id}/roles`)
          .set(bearer(who.accessToken))
          .send({ roleKeys: ['trainer'] })
          .expect(403);
        await http(app)
          .delete(`${API}/tenant/users/${a.owner.id}/sessions`)
          .set(bearer(who.accessToken))
          .expect(403);
      }
      await get('/tenant/invitations', a.owner).expect(200);
      await get('/tenant/users', a.owner).expect(200);
    });

    it('een geweigerd recht komt als security_event op laag 4 met het ontbrekende recht', async () => {
      const events = await security(a.id, 'permission_denied');
      expect(events.length).toBeGreaterThanOrEqual(5);
      const last = events.at(-1)?.metadata as { layer: number; missing: string[]; route: string };
      expect(last.layer).toBe(4);
      expect(last.missing.length).toBe(1);
      expect(last.route).toContain('/tenant/');
      expect(await security(b.id, 'permission_denied')).toHaveLength(0);
    });

    it('rechten per request: standaardtoewijzing van de systeemrollen staat in de database', async () => {
      const rows = await queryOwner<{ key: string; n: number }>(
        env.urls.migrate,
        `SELECT r.key, count(rp.id)::int AS n FROM roles r LEFT JOIN role_permissions rp
           ON rp.tenant_id = r.tenant_id AND rp.role_id = r.id WHERE r.tenant_id = $1 GROUP BY r.key ORDER BY r.key`,
        [a.id],
      );
      expect(rows).toEqual([
        { key: 'client', n: 6 },
        { key: 'owner', n: Object.keys(PERMISSIONS).length },
        { key: 'trainer', n: 19 },
      ]);
    });

    it('rolwijziging werkt direct door (cache-invalidatie): trainer -> eigenaar -> trainer', async () => {
      await get('/tenant/users', trainerA).expect(403);
      expect(await env.redis.exists(`perm:${a.id}:${trainerA.id}`)).toBe(1);
      const up = await patch(`/tenant/users/${trainerA.id}/roles`, a.owner)
        .send({ roleKeys: ['owner', 'trainer'] })
        .expect(200);
      expect(up.body.roles).toEqual(['owner', 'trainer']);
      await get('/tenant/users', trainerA).expect(200);
      await patch(`/tenant/users/${trainerA.id}/roles`, a.owner)
        .send({ roleKeys: ['trainer'] })
        .expect(200);
      await get('/tenant/users', trainerA).expect(403);
      const audit = await get('/tenant/audit-logs?action=user.roles.changed', a.owner).expect(200);
      expect(audit.body.items.length).toBe(2);
      expect(audit.body.items[0].metadata).toEqual({
        before: ['owner', 'trainer'],
        after: ['trainer'],
      });
    });

    it('rolregels: laatste eigenaar blijft, klantrol is vast, onbekende rol en client worden geweigerd', async () => {
      const last = await patch(`/tenant/users/${a.owner.id}/roles`, a.owner)
        .send({ roleKeys: ['trainer'] })
        .expect(409);
      expect(last.body.code).toBe('last_owner');
      const client = await patch(`/tenant/users/${clientA.id}/roles`, a.owner)
        .send({ roleKeys: ['owner'] })
        .expect(409);
      expect(client.body.code).toBe('role_change_not_allowed');
      await patch(`/tenant/users/${trainerA.id}/roles`, a.owner)
        .send({ roleKeys: ['client'] })
        .expect(400);
      await patch(`/tenant/users/${trainerA.id}/roles`, a.owner).send({ roleKeys: [] }).expect(400);
    });

    it('twee gelijktijdige degradaties laten nooit een onderneming zonder eigenaar achter', async () => {
      const second = await inviteStaff(env, a, 'owner2', 'owner');
      // De test gaat over de vergrendeling van de laatste eigenaar, niet over de timing van de
      // rechtencache: warm beide rechtensets op, zodat geen van beide aanroepen de database nodig
      // heeft in de guard. Zonder dit leest het account dat net is aangemaakt zijn rechten uit de
      // database terwijl het andere verzoek al is gecommit (403 in plaats van 409 op een trage runner).
      await get('/tenant/audit-logs?limit=1', second).expect(200);
      await get('/tenant/audit-logs?limit=1', a.owner).expect(200);
      const results = await Promise.all([
        patch(`/tenant/users/${a.owner.id}/roles`, second).send({ roleKeys: ['trainer'] }),
        patch(`/tenant/users/${second.id}/roles`, a.owner).send({ roleKeys: ['trainer'] }),
      ]);
      // Precies één verzoek slaagt. Het andere krijgt 409 (`last_owner`) als het de vergrendeling
      // raakt, of 403 als het eerste al is gecommit voordat de guard van het tweede de rechten
      // controleerde: de aanvrager is dan geen eigenaar meer. Beide uitkomsten zijn juist; de
      // invariant is dat er altijd een eigenaar overblijft.
      const statuses = results.map((r) => r.status);
      expect(statuses.filter((s) => s === 200)).toHaveLength(1);
      const loser = results.find((r) => r.status !== 200);
      expect([403, 409]).toContain(loser?.status);
      if (loser?.status === 409) expect(loser.body.code).toBe('last_owner');
      const owners = await app.get<AppDatabase>(APP_DATABASE).withTenant(a.id, (tx) =>
        tx.user.count({
          where: { status: 'active', roles: { some: { role: { key: 'owner' } } } },
        }),
      );
      expect(owners).toBe(1);
      // herstel: de overgebleven eigenaar maakt beide weer eigenaar voor de volgende tests
      // results[0] is het verzoek van `second`; slaagde dat, dan is `second` de overgebleven eigenaar.
      const winner = results[0]?.status === 200 ? second : a.owner;
      await patch(`/tenant/users/${a.owner.id}/roles`, winner)
        .send({ roleKeys: ['owner'] })
        .expect(200);
      await patch(`/tenant/users/${second.id}/roles`, winner)
        .send({ roleKeys: ['owner'] })
        .expect(200);
    });
  });

  describe('eigen rechten (navigatie, D-127)', () => {
    it('GET /tenant/access: de rechten van de rollen, voor elke ingelogde gebruiker', async () => {
      const owner = (await get('/tenant/access', a.owner).expect(200)).body.permissions as string[];
      const trainer = (await get('/tenant/access', trainerA).expect(200)).body
        .permissions as string[];
      const client = (await get('/tenant/access', clientA).expect(200)).body
        .permissions as string[];
      expect(owner).toEqual(expect.arrayContaining(['crm.clients.read', 'tenants.modules.manage']));
      expect(trainer).toContain('crm.clients.read');
      expect(trainer).not.toContain('tenants.modules.manage');
      expect(client.length).toBeGreaterThan(0);
      expect(client.every((code) => code.includes('.self.'))).toBe(true);
      expect(client).not.toContain('crm.clients.read');
    });

    it('GET /tenant/access vraagt een tenantsessie', async () => {
      await http(app).get(`${API}/tenant/access`).expect(401);
      await http(app).get(`${API}/tenant/access`).set(bearer(admin.token)).expect(401);
    });
  });

  describe('laag 3: module-entitlements', () => {
    it('GET /tenant/modules: effectieve modules voor elke ingelogde gebruiker (navigatie, D-127)', async () => {
      for (const who of [a.owner, trainerA, clientA]) {
        const res = await get('/tenant/modules', who).expect(200);
        const byKey = Object.fromEntries(
          res.body.modules.map((m: { key: string; enabled: boolean }) => [m.key, m.enabled]),
        );
        expect(byKey).toEqual({
          crm: true,
          training: true,
          nutrition: false,
          progress: false,
          communication: false,
          scheduling: false,
          finance: false,
          integrations: false,
        });
      }
    });

    it('een module die het abonnement niet toestaat is 403 module_disabled, ook voor de eigenaar', async () => {
      const res = await get('/test-authz/finance', a.owner).expect(403);
      expect(res.body.code).toBe('module_disabled');
      const events = await security(a.id, 'module_access_denied');
      expect((events.at(-1)?.metadata as { layer: number; module: string }).layer).toBe(3);
      expect((events.at(-1)?.metadata as { module: string }).module).toBe('finance');
    });

    it('de onderneming schakelt crm uit: alle endpoints van de module 403, ook voor de eigenaar; weer aan herstelt', async () => {
      await get('/test-authz/crm', a.owner).expect(200);
      await get('/test-authz/crm', clientA).expect(200);
      const off = await patch('/tenant/modules/crm', a.owner).send({ enabled: false }).expect(200);
      expect(off.body).toEqual({
        key: 'crm',
        enabled: false,
        allowedByPlan: true,
        enabledByTenant: false,
      });
      for (const who of [a.owner, trainerA, clientA]) {
        expect((await get('/test-authz/crm', who).expect(403)).body.code).toBe('module_disabled');
        expect(
          (await http(app).post(`${API}/test-authz/crm`).set(bearer(who.accessToken)).expect(403))
            .body.code,
        ).toBe('module_disabled');
      }
      // module vóór recht: ook de restricted route geeft module_disabled, niet permission_denied
      expect((await get('/test-authz/crm-restricted', a.owner).expect(403)).body.code).toBe(
        'module_disabled',
      );
      // de gegevens blijven bewaard en tenant B is niet geraakt
      await get('/test-authz/crm', b.owner).expect(200);
      const menu = await get('/tenant/modules', trainerA).expect(200);
      expect(menu.body.modules.find((m: { key: string }) => m.key === 'crm').enabled).toBe(false);
      await patch('/tenant/modules/crm', a.owner).send({ enabled: true }).expect(200);
      await get('/test-authz/crm', a.owner).expect(200);
    });

    it('rechtvolgorde: met module aan en recht ontbrekend is het permission_denied', async () => {
      expect((await get('/test-authz/crm-restricted', trainerA).expect(403)).body.code).toBe(
        'permission_denied',
      );
      await get('/test-authz/crm-restricted', a.owner).expect(200);
    });

    it('de onderneming kan een module die het abonnement niet kent niet inschakelen; onbekende sleutel is 404', async () => {
      const res = await patch('/tenant/modules/finance', a.owner)
        .send({ enabled: true })
        .expect(200);
      expect(res.body).toEqual({
        key: 'finance',
        enabled: false,
        allowedByPlan: false,
        enabledByTenant: true,
      });
      await patch('/tenant/modules/bogus', a.owner).send({ enabled: true }).expect(404);
      await patch('/tenant/modules/crm', a.owner).send({ enabled: 'yes' }).expect(400);
    });

    it('de platform schakelt een module uit via het plan: direct 403, de eigen vlag van de onderneming blijft', async () => {
      await http(app)
        .put(`${API}/platform/tenants/${a.id}/entitlements`)
        .set(bearer(admin.token))
        .send({ modules: [{ key: 'crm', enabledByPlan: false }] })
        .expect(200);
      expect((await get('/test-authz/crm', a.owner).expect(403)).body.code).toBe('module_disabled');
      const status = (await get('/tenant/modules', a.owner)).body.modules.find(
        (m: { key: string }) => m.key === 'crm',
      );
      expect(status).toMatchObject({ enabled: false, allowedByPlan: false, enabledByTenant: true });
      await http(app)
        .put(`${API}/platform/tenants/${a.id}/entitlements`)
        .set(bearer(admin.token))
        .send({ modules: [{ key: 'crm', enabledByPlan: true }] })
        .expect(200);
      await get('/test-authz/crm', a.owner).expect(200);
    });
  });

  describe('entitlement-cache', () => {
    it('wordt gevuld met een korte levensduur en maakt de database niet overbodig', async () => {
      await env.redis.del(entitlementCacheKey(a.id));
      await get('/test-authz/crm', a.owner).expect(200);
      const key = entitlementCacheKey(a.id);
      expect(await env.redis.exists(key)).toBe(1);
      const ttl = await env.redis.ttl(key);
      expect(ttl).toBeGreaterThan(0);
      expect(ttl).toBeLessThanOrEqual(60);
    });

    it('een wijziging via de API maakt de cache direct ongeldig en schrijft het outbox-event', async () => {
      await get('/test-authz/crm', a.owner).expect(200);
      expect(await env.redis.exists(entitlementCacheKey(a.id))).toBe(1);
      const before = await queryOwner<{ n: number }>(
        env.urls.migrate,
        `SELECT count(*)::int AS n FROM outbox_events WHERE tenant_id = $1 AND event_type = 'subscriptions.entitlement.changed'`,
        [a.id],
      );
      await patch('/tenant/modules/training', a.owner).send({ enabled: false }).expect(200);
      // De cache is vervangen door de nieuwe toestand, niet meer de oude.
      const cached = JSON.parse((await env.redis.get(entitlementCacheKey(a.id))) ?? '[]') as {
        key: string;
        enabled: boolean;
      }[];
      expect(cached.find((m) => m.key === 'training')?.enabled).toBe(false);
      await patch('/tenant/modules/training', a.owner).send({ enabled: true }).expect(200);
      const after = await queryOwner<{ n: number; payload: unknown }>(
        env.urls.migrate,
        `SELECT count(*)::int AS n FROM outbox_events WHERE tenant_id = $1 AND event_type = 'subscriptions.entitlement.changed'`,
        [a.id],
      );
      expect(after[0]!.n - before[0]!.n).toBe(2);
    });

    it('de database is leidend: zonder invalidatie blijft de cache staan tot hij verloopt of wordt gewist', async () => {
      await get('/test-authz/crm', a.owner).expect(200);
      // Rechtstreekse wijziging in de database zonder API (en dus zonder invalidatie).
      await queryOwner(
        env.urls.platform,
        `UPDATE module_entitlements SET enabled_by_plan = false WHERE tenant_id = $1 AND module_key = 'crm'`,
        [a.id],
      );
      await get('/test-authz/crm', a.owner).expect(200); // nog uit de cache
      await env.redis.del(entitlementCacheKey(a.id)); // wat de outbox-relay bij het event doet
      expect((await get('/test-authz/crm', a.owner).expect(403)).body.code).toBe('module_disabled');
      await queryOwner(
        env.urls.platform,
        `UPDATE module_entitlements SET enabled_by_plan = true WHERE tenant_id = $1 AND module_key = 'crm'`,
        [a.id],
      );
      await env.redis.del(entitlementCacheKey(a.id));
      await get('/test-authz/crm', a.owner).expect(200);
    });

    it('een corrupte of ontbrekende cache valt terug op de database en geeft nooit extra toegang', async () => {
      const key = entitlementCacheKey(b.id);
      await env.redis.set(key, 'geen-json', 'EX', 30);
      expect((await get('/test-authz/finance', b.owner).expect(403)).body.code).toBe(
        'module_disabled',
      );
      await get('/test-authz/crm', b.owner).expect(200);
      // de cache is daarna hersteld met geldige inhoud uit de database
      expect(JSON.parse((await env.redis.get(key)) ?? 'null')).toHaveLength(8);
    });
  });

  describe('laag 5 en 6: object van een andere onderneming is 404', () => {
    it('uitnodigingen: opnieuw versturen en intrekken van een uitnodiging van B geeft 404', async () => {
      const inv = await http(app)
        .post(`${API}/tenant/invitations`)
        .set(bearer(b.owner.accessToken))
        .send({ email: `x-${randomUUID().slice(0, 6)}@example.com`, roleKey: 'trainer' })
        .expect(201);
      const id = inv.body.id as string;
      await http(app)
        .post(`${API}/tenant/invitations/${id}/resend`)
        .set(bearer(a.owner.accessToken))
        .expect(404);
      await http(app)
        .delete(`${API}/tenant/invitations/${id}`)
        .set(bearer(a.owner.accessToken))
        .expect(404);
      const list = await get('/tenant/invitations?limit=100', a.owner).expect(200);
      expect(list.body.items.map((i: { id: string }) => i.id)).not.toContain(id);
      // B ziet hem wel
      await http(app)
        .post(`${API}/tenant/invitations/${id}/resend`)
        .set(bearer(b.owner.accessToken))
        .expect(201);
    });

    it('accounts, rollen en sessies van B zijn voor A niet zichtbaar of wijzigbaar', async () => {
      await get(`/tenant/users/${trainerB.id}`, a.owner).expect(404);
      await patch(`/tenant/users/${trainerB.id}/roles`, a.owner)
        .send({ roleKeys: ['owner'] })
        .expect(404);
      await http(app)
        .delete(`${API}/tenant/users/${trainerB.id}/sessions`)
        .set(bearer(a.owner.accessToken))
        .expect(404);
      await get('/tenant/users', trainerB).expect(403);
      // B's trainer is ongemoeid en kan nog gewoon werken.
      await get('/tenant/modules', trainerB).expect(200);
      const list = await get('/tenant/users?limit=100', a.owner).expect(200);
      expect(list.body.items.map((u: { id: string }) => u.id)).not.toContain(trainerB.id);
      // Een sessie van B onder een gebruiker van A bestaat niet.
      const sessB = await queryOwner<{ id: string }>(
        env.urls.platform,
        `SELECT id FROM user_sessions WHERE user_id = $1 LIMIT 1`,
        [trainerB.id],
      );
      await http(app)
        .delete(`${API}/tenant/users/${trainerA.id}/sessions/${sessB[0]!.id}`)
        .set(bearer(a.owner.accessToken))
        .expect(404);
    });

    it('een gemanipuleerde tenantId in body of query heeft geen effect', async () => {
      const res = await http(app)
        .get(`${API}/tenant/users?tenantId=${b.id}`)
        .set(bearer(a.owner.accessToken));
      expect(res.status).toBe(400); // onbekende queryparameters worden geweigerd (forbidNonWhitelisted)
      await http(app)
        .post(`${API}/tenant/invitations`)
        .set(bearer(a.owner.accessToken))
        .send({ email: 'y@example.com', roleKey: 'trainer', tenantId: b.id })
        .expect(400);
    });
  });

  describe('sessies intrekken door de eigenaar', () => {
    it('trekt alle sessies van een account in; het token werkt daarna niet meer; audit en reden kloppen', async () => {
      await flushRateLimits(env.redis);
      const target = await inviteStaff(env, a, 'sess');
      const second = await login(app, a.id, target.email);
      await get('/tenant/modules', target).expect(200);
      const res = await http(app)
        .delete(`${API}/tenant/users/${target.id}/sessions`)
        .set(bearer(a.owner.accessToken))
        .expect(200);
      expect(res.body).toEqual({ revoked: 2 });
      await get('/tenant/modules', target).expect(401);
      await get('/tenant/modules', second).expect(401);
      await http(app)
        .post(`${API}/auth/refresh`)
        .send({ refreshToken: target.refreshToken })
        .expect(401);
      const rows = await queryOwner<{ revoked_reason: string }>(
        env.urls.platform,
        `SELECT revoked_reason FROM user_sessions WHERE user_id = $1`,
        [target.id],
      );
      expect(rows.map((r) => r.revoked_reason)).toEqual(['admin_revoked', 'admin_revoked']);
      const audit = await get('/tenant/audit-logs?action=auth.session.revoked', a.owner).expect(
        200,
      );
      expect(audit.body.items[0].metadata).toMatchObject({ by: 'owner', scope: 'all', count: 2 });
      // Het account zelf blijft actief: opnieuw inloggen kan.
      await login(app, a.id, target.email);
    });

    it('één sessie intrekken laat de andere staan', async () => {
      const target = await inviteStaff(env, a, 'sess1');
      const second = await login(app, a.id, target.email);
      const rows = await queryOwner<{ id: string }>(
        env.urls.platform,
        `SELECT id FROM user_sessions WHERE user_id = $1 ORDER BY created_at LIMIT 1`,
        [target.id],
      );
      await http(app)
        .delete(`${API}/tenant/users/${target.id}/sessions/${rows[0]!.id}`)
        .set(bearer(a.owner.accessToken))
        .expect(204);
      await get('/tenant/modules', target).expect(401);
      await get('/tenant/modules', second).expect(200);
    });
  });

  describe('paginering', () => {
    it('cursor, limiet, maximum en totaal alleen op verzoek', async () => {
      await flushRateLimits(env.redis);
      const total = (
        await get('/tenant/audit-logs?limit=100&includeTotal=true', a.owner).expect(200)
      ).body.total as number;
      expect(total).toBeGreaterThan(6);
      const seen: string[] = [];
      let cursor: string | null = null;
      let pages = 0;
      do {
        const res: Awaited<ReturnType<typeof get>> = await get(
          `/tenant/audit-logs?limit=3${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
          a.owner,
        ).expect(200);
        expect(res.body.items.length).toBeLessThanOrEqual(3);
        expect(res.body.total).toBeUndefined();
        seen.push(...res.body.items.map((i: { id: string }) => i.id));
        cursor = res.body.nextCursor;
        pages++;
      } while (cursor && pages < 100);
      expect(seen).toHaveLength(total);
      expect(new Set(seen).size).toBe(total);
      expect([...seen].sort().reverse()).toEqual(seen); // nieuwste eerst, stabiele volgorde
      expect((await get('/tenant/audit-logs', a.owner)).body.items.length).toBeLessThanOrEqual(25);
      await get('/tenant/audit-logs?limit=101', a.owner).expect(400);
      await get('/tenant/audit-logs?limit=0', a.owner).expect(400);
      const bad = await get('/tenant/audit-logs?cursor=geen-cursor', a.owner).expect(400);
      expect(bad.body.code).toBe('invalid_cursor');
    });

    it('een cursor van een andere onderneming geeft geen gegevens van die onderneming', async () => {
      const pageB = await get('/tenant/audit-logs?limit=2', b.owner).expect(200);
      const cursorB = pageB.body.nextCursor as string;
      const res = await get(
        `/tenant/audit-logs?cursor=${encodeURIComponent(cursorB)}`,
        a.owner,
      ).expect(200);
      expect(res.body.items.every((i: { tenantId: string }) => i.tenantId === a.id)).toBe(true);
    });
  });
});
