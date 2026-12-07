import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AuditService } from '../../src/modules/audit/public/audit.service.js';
import {
  createTestEnv,
  flushRateLimits,
  platformAdminLogin,
  queryOwner,
  readOutboxSecrets,
  type TestEnv,
} from './helpers.js';
import {
  acceptInvitationFor,
  API,
  bearer,
  createPlan,
  http,
  inviteStaff,
  login,
  PASSWORD,
  provisionTenant,
  uniqueEmail,
  type Tenant,
} from './world.js';

describe('platform: ondernemingen, abonnementen, accounts, audit, idempotentie', () => {
  let env: TestEnv;
  let app: INestApplication;
  let admin: { token: string; adminId: string };
  let planId: string;
  let a: Tenant;

  const asAdmin = (token: string) => ({
    get: (path: string) => http(app).get(`${API}${path}`).set(bearer(token)),
    post: (path: string, body?: object, key?: string) => {
      const r = http(app).post(`${API}${path}`).set(bearer(token));
      return (key ? r.set('Idempotency-Key', key) : r).send(body);
    },
    put: (path: string, body?: object) =>
      http(app).put(`${API}${path}`).set(bearer(token)).send(body),
    patch: (path: string, body?: object) =>
      http(app).patch(`${API}${path}`).set(bearer(token)).send(body),
  });
  let api: ReturnType<typeof asAdmin>;
  const owner = <T extends object = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
    queryOwner<T>(env.urls.migrate, sql, params);
  const asPlatform = <T extends object = Record<string, unknown>>(
    sql: string,
    params: unknown[] = [],
  ) => queryOwner<T>(env.urls.platform, sql, params);

  const newTenantBody = (label: string, extra: object = {}) => ({
    name: `Onderneming ${label}`,
    slug: `${label}-${randomUUID().slice(0, 8)}`,
    primaryColor: '#112233',
    planId,
    ownerEmail: uniqueEmail(`own-${label}`),
    ...extra,
  });

  beforeAll(async () => {
    env = await createTestEnv();
    app = env.app;
    admin = await platformAdminLogin(app);
    api = asAdmin(admin.token);
    planId = await createPlan(app, admin.token, ['crm', 'training', 'progress'], 'dev-plan');
    a = await provisionTenant(env, admin.token, planId, 'alpha');
  });

  afterAll(async () => {
    await env?.close();
  });

  describe('onderneming aanmaken', () => {
    it('maakt in één stap alles aan en is volledig bruikbaar (uitnodiging, inloggen, rechten, modules)', async () => {
      const body = newTenantBody('full');
      const key = randomUUID();
      const res = await api.post('/platform/tenants', body, key).expect(201);
      const created = res.body as {
        tenant: { id: string; slug: string; status: string; loginCode: string };
        primaryColor: string;
        planId: string;
        ownerInvitation: { id: string; expiresAt: string };
      };
      expect(created.tenant).toMatchObject({ slug: body.slug, status: 'active' });
      expect(created.tenant.loginCode).toMatch(/^[A-Z2-9]{8}$/);
      expect(created.primaryColor).toBe('#112233');
      expect(JSON.stringify(res.body)).not.toMatch(/token|secret|hash/i);
      const id = created.tenant.id;

      const tenant = await asPlatform(`SELECT status FROM tenants WHERE id = $1`, [id]);
      expect(tenant).toEqual([{ status: 'active' }]);
      expect(
        await asPlatform(`SELECT primary_color FROM tenant_branding WHERE tenant_id = $1`, [id]),
      ).toEqual([{ primary_color: '#112233' }]);
      const subs = await asPlatform(
        `SELECT plan_id, status FROM subscriptions WHERE tenant_id = $1`,
        [id],
      );
      expect(subs).toEqual([{ plan_id: planId, status: 'active' }]);
      const ent = await asPlatform<{
        module_key: string;
        enabled_by_plan: boolean;
        enabled_by_tenant: boolean;
      }>(
        `SELECT module_key, enabled_by_plan, enabled_by_tenant FROM module_entitlements WHERE tenant_id = $1 ORDER BY module_key`,
        [id],
      );
      expect(ent).toHaveLength(8);
      expect(ent.filter((e) => e.enabled_by_plan).map((e) => e.module_key)).toEqual([
        'crm',
        'progress',
        'training',
      ]);
      expect(ent.every((e) => e.enabled_by_tenant)).toBe(true);
      // plaatsing van rollen en rechten komt uit de database-functie
      const eventTypes = await owner<{ event_type: string }>(
        `SELECT event_type FROM outbox_events WHERE tenant_id = $1 ORDER BY event_type`,
        [id],
      );
      expect(eventTypes.map((e) => e.event_type)).toEqual([
        'identity.invitation.created',
        'subscriptions.entitlement.changed',
      ]);
      const audit = await asPlatform(
        `SELECT actor_type, actor_id, action FROM audit_logs WHERE tenant_id = $1`,
        [id],
      );
      expect(audit).toEqual([
        {
          actor_type: 'platform_admin',
          actor_id: admin.adminId,
          action: 'platform.tenant.created',
        },
      ]);

      // De eerste eigenaar accepteert en kan alles wat een eigenaar kan.
      const ownerAcc = await acceptInvitationFor(env, id, body.ownerEmail);
      const me = await http(app)
        .get(`${API}/tenant/users`)
        .set(bearer(ownerAcc.accessToken))
        .expect(200);
      expect(me.body.items).toHaveLength(1);
      expect(me.body.items[0].roles).toEqual(['owner']);
      const modules = await http(app)
        .get(`${API}/tenant/modules`)
        .set(bearer(ownerAcc.accessToken))
        .expect(200);
      expect(
        modules.body.modules
          .filter((m: { enabled: boolean }) => m.enabled)
          .map((m: { key: string }) => m.key)
          .sort(),
      ).toEqual(['crm', 'progress', 'training']);
      // tenant-lookup werkt met de slug
      await http(app).post(`${API}/auth/tenant-lookup`).send({ slug: body.slug }).expect(200);
    });

    it('Idempotency-Key: herhaling geeft hetzelfde antwoord zonder tweede onderneming of tweede mail', async () => {
      const body = newTenantBody('idem');
      const key = randomUUID();
      const first = await api.post('/platform/tenants', body, key).expect(201);
      const again = await api.post('/platform/tenants', body, key).expect(201);
      expect(again.body).toEqual(first.body);
      expect(again.headers['idempotent-replayed']).toBe('true');
      expect(first.headers['idempotent-replayed']).toBeUndefined();
      const rows = await asPlatform(`SELECT id FROM tenants WHERE slug = $1`, [body.slug]);
      expect(rows).toHaveLength(1);
      const mails = (
        await readOutboxSecrets(env.urls.migrate, 'identity.invitation.created')
      ).filter((m) => m.to === body.ownerEmail);
      expect(mails).toHaveLength(1);
      const keys = await asPlatform(
        `SELECT tenant_id, actor_type FROM idempotency_keys WHERE key = $1`,
        [key],
      );
      expect(keys).toEqual([{ tenant_id: null, actor_type: 'platform_admin' }]);
    });

    it('dezelfde sleutel met andere inhoud is 409; zonder of met een ongeldige sleutel is 400', async () => {
      const key = randomUUID();
      const body = newTenantBody('conflict');
      await api.post('/platform/tenants', body, key).expect(201);
      const other = await api
        .post('/platform/tenants', { ...body, name: 'Andere naam' }, key)
        .expect(409);
      expect(other.body.code).toBe('idempotency_key_reused');
      expect(
        (await api.post('/platform/tenants', newTenantBody('nokey')).expect(400)).body.code,
      ).toBe('idempotency_key_required');
      expect(
        (await api.post('/platform/tenants', newTenantBody('badkey'), 'geen-uuid').expect(400)).body
          .code,
      ).toBe('invalid_idempotency_key');
    });

    it('gelijktijdige verzoeken met dezelfde sleutel maken precies één onderneming', async () => {
      const body = newTenantBody('race');
      const key = randomUUID();
      const results = await Promise.all(
        Array.from({ length: 6 }, () => api.post('/platform/tenants', body, key)),
      );
      expect(results.map((r) => r.status)).toEqual(Array(6).fill(201));
      expect(
        new Set(results.map((r) => (r.body as { tenant: { id: string } }).tenant.id)).size,
      ).toBe(1);
      expect(results.filter((r) => r.headers['idempotent-replayed'] === 'true')).toHaveLength(5);
      expect(await asPlatform(`SELECT id FROM tenants WHERE slug = $1`, [body.slug])).toHaveLength(
        1,
      );
      expect(
        (await readOutboxSecrets(env.urls.migrate, 'identity.invitation.created')).filter(
          (m) => m.to === body.ownerEmail,
        ),
      ).toHaveLength(1);
    });

    it('een sleutel is ook voor een andere beheerder niet te hergebruiken (geen antwoord van iemand anders)', async () => {
      const other = await platformAdminLogin(app, 'tweede');
      const key = randomUUID();
      const body = newTenantBody('actor');
      await api.post('/platform/tenants', body, key).expect(201);
      const res = await asAdmin(other.token).post('/platform/tenants', body, key);
      // Dezelfde platformscope en endpoint: de sleutel is al van een andere actor.
      expect(res.status).toBe(409);
    });

    it('is atomair: faalt de laatste stap, dan bestaat er niets (onderneming, rollen, abonnement, uitnodiging, event, sleutel)', async () => {
      const body = newTenantBody('atomic');
      const key = randomUUID();
      const audit = app.get(AuditService);
      const spy = vi.spyOn(audit, 'log').mockImplementationOnce(async () => {
        throw new Error('geforceerde fout na alle andere stappen');
      });
      const failed = await api.post('/platform/tenants', body, key);
      spy.mockRestore();
      expect(failed.status).toBe(500);
      expect(await asPlatform(`SELECT id FROM tenants WHERE slug = $1`, [body.slug])).toEqual([]);
      expect(await asPlatform(`SELECT 1 FROM idempotency_keys WHERE key = $1`, [key])).toEqual([]);
      expect(
        (await readOutboxSecrets(env.urls.migrate, 'identity.invitation.created')).filter(
          (m) => m.to === body.ownerEmail,
        ),
      ).toHaveLength(0);
      const orphan = await owner(
        `SELECT count(*)::int AS n FROM tenant_invitations i WHERE i.email_normalized = $1`,
        [body.ownerEmail.toLowerCase()],
      );
      expect(orphan).toEqual([{ n: 0 }]);
      // Een nieuwe poging met dezelfde sleutel slaagt, want de sleutel is teruggerold.
      await api.post('/platform/tenants', body, key).expect(201);
    });

    it('weigert dubbele slug of code (409), een onbekend of inactief plan (422) en ongeldige invoer (400)', async () => {
      const body = newTenantBody('dup');
      await api.post('/platform/tenants', body, randomUUID()).expect(201);
      expect(
        (
          await api
            .post('/platform/tenants', { ...newTenantBody('dup2'), slug: body.slug }, randomUUID())
            .expect(409)
        ).body.code,
      ).toBe('slug_taken');
      const code = (
        await asPlatform<{ login_code: string }>(`SELECT login_code FROM tenants WHERE slug = $1`, [
          body.slug,
        ])
      )[0]!.login_code;
      expect(
        (
          await api
            .post('/platform/tenants', { ...newTenantBody('dup3'), loginCode: code }, randomUUID())
            .expect(409)
        ).body.code,
      ).toBe('login_code_taken');
      expect(
        (
          await api
            .post(
              '/platform/tenants',
              newTenantBody('plan', { planId: randomUUID() }),
              randomUUID(),
            )
            .expect(422)
        ).body.code,
      ).toBe('invalid_plan');
      const inactive = await createPlan(app, admin.token, ['crm']);
      await api.patch(`/platform/subscription-plans/${inactive}`, { isActive: false }).expect(200);
      await api
        .post('/platform/tenants', newTenantBody('inactive', { planId: inactive }), randomUUID())
        .expect(422);
      for (const bad of [
        { slug: 'Admin' },
        { slug: 'admin' },
        { slug: 'a b' },
        { primaryColor: 'rood' },
        { ownerEmail: 'geen-mail' },
        { name: '' },
        { planId: 'x' },
      ]) {
        await api.post('/platform/tenants', newTenantBody('bad', bad), randomUUID()).expect(400);
      }
      await api
        .post(
          '/platform/tenants',
          { ...newTenantBody('extra'), tenantId: randomUUID() },
          randomUUID(),
        )
        .expect(400);
    });
  });

  describe('lijst en detail', () => {
    it('pagineert, filtert op status en zoekterm, totaal alleen op verzoek', async () => {
      const all = await api.get('/platform/tenants?limit=100&includeTotal=true').expect(200);
      const total = all.body.total as number;
      expect(total).toBeGreaterThanOrEqual(5);
      const ids: string[] = [];
      let cursor: string | null = null;
      do {
        const page: Awaited<ReturnType<typeof api.get>> = await api
          .get(`/platform/tenants?limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)
          .expect(200);
        expect(page.body.total).toBeUndefined();
        ids.push(...page.body.items.map((t: { id: string }) => t.id));
        cursor = page.body.nextCursor;
      } while (cursor);
      expect(new Set(ids).size).toBe(total);
      const search = await api.get('/platform/tenants?search=ALPHA').expect(200);
      expect(search.body.items.every((t: { slug: string }) => t.slug.startsWith('alpha'))).toBe(
        true,
      );
      expect(search.body.items[0].planName).toBe('dev-plan');
      expect((await api.get('/platform/tenants?status=closed').expect(200)).body.items).toEqual([]);
      await api.get('/platform/tenants?status=bogus').expect(400);
    });

    it('detail bevat onderneming, huisstijl, abonnement, modules en aantal accounts, zonder persoonsgegevens van klanten', async () => {
      const res = await api.get(`/platform/tenants/${a.id}`).expect(200);
      expect(res.body).toMatchObject({
        id: a.id,
        status: 'active',
        primaryColor: '#336699',
        planName: 'dev-plan',
        subscriptionStatus: 'active',
        accountCount: 1,
      });
      expect(res.body.modules).toHaveLength(8);
      await api.get(`/platform/tenants/${randomUUID()}`).expect(404);
      await api.get(`/platform/tenants/geen-uuid`).expect(400);
    });
  });

  describe('activeren, blokkeren, sluiten', () => {
    it('blokkeren trekt alle sessies in en blokkeert inloggen; activeren herstelt; sluiten is definitief', async () => {
      await flushRateLimits(env.redis);
      const t = await provisionTenant(env, admin.token, planId, 'status');
      const trainer = await inviteStaff(env, t, 'tr');
      const second = await login(app, t.id, t.owner.email);
      await http(app).get(`${API}/tenant/modules`).set(bearer(trainer.accessToken)).expect(200);

      const blocked = await api.post(`/platform/tenants/${t.id}/block`).expect(200);
      expect(blocked.body).toMatchObject({ status: 'suspended', sessionsRevoked: 3 });
      for (const who of [t.owner, second, trainer]) {
        await http(app).get(`${API}/tenant/modules`).set(bearer(who.accessToken)).expect(401);
        await http(app)
          .post(`${API}/auth/refresh`)
          .send({ refreshToken: who.refreshToken })
          .expect(401);
      }
      await http(app)
        .post(`${API}/auth/login`)
        .send({ tenantId: t.id, email: t.owner.email, password: PASSWORD })
        .expect(401);
      const reasons = await asPlatform<{ revoked_reason: string }>(
        `SELECT DISTINCT revoked_reason FROM user_sessions WHERE tenant_id = $1`,
        [t.id],
      );
      expect(reasons).toEqual([{ revoked_reason: 'tenant_blocked' }]);
      expect(
        (await api.post(`/platform/tenants/${t.id}/block`).expect(200)).body.sessionsRevoked,
      ).toBe(0);

      await api.post(`/platform/tenants/${t.id}/activate`).expect(200);
      const back = await login(app, t.id, t.owner.email);
      await http(app).get(`${API}/tenant/modules`).set(bearer(back.accessToken)).expect(200);

      const closed = await api.post(`/platform/tenants/${t.id}/close`).expect(200);
      expect(closed.body).toMatchObject({ status: 'closed', sessionsRevoked: 1 });
      await http(app).get(`${API}/tenant/modules`).set(bearer(back.accessToken)).expect(401);
      expect((await api.post(`/platform/tenants/${t.id}/activate`).expect(409)).body.code).toBe(
        'tenant_closed',
      );
      await api.post(`/platform/tenants/${t.id}/block`).expect(409);
      await api.post(`/platform/tenants/${randomUUID()}/block`).expect(404);
      // De gegevens zijn niet verwijderd.
      expect(
        await asPlatform(`SELECT count(*)::int AS n FROM users WHERE tenant_id = $1`, [t.id]),
      ).toEqual([{ n: 2 }]);
      const actions = await asPlatform<{ action: string }>(
        `SELECT action FROM audit_logs WHERE tenant_id = $1 AND action LIKE 'platform.tenant.%' ORDER BY id`,
        [t.id],
      );
      expect(actions.map((r) => r.action)).toEqual([
        'platform.tenant.created',
        'platform.tenant.blocked',
        'platform.tenant.activated',
        'platform.tenant.closed',
      ]);
    });
  });

  describe('plannen, abonnementen en entitlements', () => {
    it('plannen beheren: zonder prijs aanmaken (D-108), wijzigen, deactiveren; geen prijzen in de migraties', async () => {
      const created = await api
        .post('/platform/subscription-plans', { name: 'Test plan', includedModules: ['crm'] })
        .expect(201);
      expect(created.body).toMatchObject({
        name: 'Test plan',
        priceCents: null,
        currency: 'EUR',
        billingPeriod: null,
        includedModules: ['crm'],
        isActive: true,
      });
      const id = created.body.id as string;
      const updated = await api
        .patch(`/platform/subscription-plans/${id}`, {
          priceCents: 1999,
          billingPeriod: 'monthly',
          includedModules: ['crm', 'finance'],
        })
        .expect(200);
      expect(updated.body).toMatchObject({
        priceCents: 1999,
        billingPeriod: 'monthly',
        includedModules: ['crm', 'finance'],
      });
      await api.patch(`/platform/subscription-plans/${id}`, { priceCents: null }).expect(200);
      expect(
        (
          await api
            .post('/platform/subscription-plans', { name: 'Test plan', includedModules: [] })
            .expect(409)
        ).body.code,
      ).toBe('plan_name_taken');
      await api
        .post('/platform/subscription-plans', { name: 'Slecht', includedModules: ['bogus'] })
        .expect(400);
      await api
        .post('/platform/subscription-plans', { name: 'Slecht', includedModules: ['crm', 'crm'] })
        .expect(400);
      await api.patch(`/platform/subscription-plans/${randomUUID()}`, { name: 'x' }).expect(404);
      const list = await api.get('/platform/subscription-plans?includeTotal=true').expect(200);
      expect(list.body.total).toBeGreaterThanOrEqual(3);
      const audit = await asPlatform(
        `SELECT action FROM audit_logs WHERE tenant_id IS NULL AND action LIKE 'platform.plan.%' AND target_id = $1 ORDER BY id`,
        [id],
      );
      expect(audit).toEqual([
        { action: 'platform.plan.created' },
        { action: 'platform.plan.updated' },
        { action: 'platform.plan.updated' },
      ]);
    });

    it('abonnement toewijzen herberekent enabled_by_plan, laat de eigen vlag van de onderneming staan en meldt het event', async () => {
      const t = await provisionTenant(env, admin.token, planId, 'sub');
      await http(app)
        .put(`${API}/tenant/modules/crm`)
        .set(bearer(t.owner.accessToken))
        .send({ enabled: false })
        .expect(200);
      const bigPlan = await createPlan(app, admin.token, [
        'crm',
        'training',
        'nutrition',
        'finance',
      ]);
      const before = (
        await owner<{ n: number }>(
          `SELECT count(*)::int AS n FROM outbox_events WHERE tenant_id = $1 AND event_type = 'subscriptions.entitlement.changed'`,
          [t.id],
        )
      )[0]!.n;
      const res = await api
        .put(`/platform/tenants/${t.id}/subscription`, { planId: bigPlan, status: 'trialing' })
        .expect(200);
      expect(res.body).toMatchObject({ tenantId: t.id, planId: bigPlan, status: 'trialing' });
      const byKey = Object.fromEntries(res.body.modules.map((m: { key: string }) => [m.key, m]));
      expect(byKey.nutrition).toMatchObject({ enabled: true, allowedByPlan: true });
      expect(byKey.crm).toMatchObject({
        enabled: false,
        allowedByPlan: true,
        enabledByTenant: false,
      }); // eigen vlag blijft
      expect(byKey.progress).toMatchObject({ enabled: false, allowedByPlan: false });
      const after = (
        await owner<{ n: number }>(
          `SELECT count(*)::int AS n FROM outbox_events WHERE tenant_id = $1 AND event_type = 'subscriptions.entitlement.changed'`,
          [t.id],
        )
      )[0]!.n;
      expect(after - before).toBe(1);
      const canceled = await api
        .put(`/platform/tenants/${t.id}/subscription`, { planId: bigPlan, status: 'canceled' })
        .expect(200);
      expect(canceled.body.modules.every((m: { enabled: boolean }) => !m.enabled)).toBe(true);
      expect(
        (
          await http(app).get(`${API}/tenant/modules`).set(bearer(t.owner.accessToken)).expect(200)
        ).body.modules.every((m: { enabled: boolean }) => !m.enabled),
      ).toBe(true);
      await api.put(`/platform/tenants/${t.id}/subscription`, { planId: randomUUID() }).expect(422);
      await api
        .put(`/platform/tenants/${randomUUID()}/subscription`, { planId: bigPlan })
        .expect(404);
      await api.put(`/platform/tenants/${t.id}/entitlements`, { modules: [] }).expect(400);
      await api
        .put(`/platform/tenants/${t.id}/entitlements`, {
          modules: [{ key: 'bogus', enabledByPlan: true }],
        })
        .expect(400);
      await api
        .put(`/platform/tenants/${randomUUID()}/entitlements`, {
          modules: [{ key: 'crm', enabledByPlan: true }],
        })
        .expect(404);
    });
  });

  describe('accounts van een onderneming', () => {
    it('lijst met beperkte kolommen, blokkeren (sessies ingetrokken), deblokkeren, 404 bij een andere onderneming', async () => {
      await flushRateLimits(env.redis);
      const t = await provisionTenant(env, admin.token, planId, 'users');
      const trainer = await inviteStaff(env, t, 'tr');
      const list = await api.get(`/platform/tenants/${t.id}/users?includeTotal=true`).expect(200);
      expect(list.body.total).toBe(2);
      expect(Object.keys(list.body.items[0]).sort()).toEqual([
        'createdAt',
        'email',
        'id',
        'lastLoginAt',
        'status',
      ]);
      expect(JSON.stringify(list.body)).not.toMatch(/password|hash|token/i);

      const blocked = await api
        .post(`/platform/tenants/${t.id}/users/${trainer.id}/block`)
        .expect(200);
      expect(blocked.body.sessionsRevoked).toBe(1);
      await http(app).get(`${API}/tenant/modules`).set(bearer(trainer.accessToken)).expect(401);
      await http(app)
        .post(`${API}/auth/login`)
        .send({ tenantId: t.id, email: trainer.email, password: PASSWORD })
        .expect(401);
      await api.post(`/platform/tenants/${t.id}/users/${trainer.id}/unblock`).expect(200);
      await login(app, t.id, trainer.email);
      // Een account van een andere onderneming via het pad van deze onderneming: 404.
      await api.post(`/platform/tenants/${t.id}/users/${a.owner.id}/block`).expect(404);
      await api.post(`/platform/tenants/${randomUUID()}/users/${trainer.id}/block`).expect(404);
      await api.get(`/platform/tenants/${randomUUID()}/users`).expect(404);
      const acts = await asPlatform<{ action: string; actor_type: string }>(
        `SELECT action, actor_type FROM audit_logs WHERE tenant_id = $1 AND action LIKE 'platform.user.%' ORDER BY id`,
        [t.id],
      );
      expect(acts).toEqual([
        { action: 'platform.user.blocked', actor_type: 'platform_admin' },
        { action: 'platform.user.unblocked', actor_type: 'platform_admin' },
      ]);
    });

    it('wachtwoordherstel starten: mail naar het account zelf, audit met de beheerder, nooit een token in het antwoord', async () => {
      const t = await provisionTenant(env, admin.token, planId, 'reset');
      const res = await api
        .post(`/platform/tenants/${t.id}/users/${t.owner.id}/password-reset`)
        .expect(202);
      expect(JSON.stringify(res.body)).not.toMatch(/token/i);
      const mails = (
        await readOutboxSecrets(env.urls.migrate, 'identity.password_reset.requested')
      ).filter((m) => m.to === t.owner.email);
      expect(mails).toHaveLength(1);
      const confirm = await http(app)
        .post(`${API}/auth/password-reset/confirm`)
        .send({ token: mails[0]!.token, password: 'een nieuw lang wachtwoord 77' })
        .expect(204);
      expect(confirm.status).toBe(204);
      await login(app, t.id, t.owner.email, 'een nieuw lang wachtwoord 77');
      const acts = await asPlatform<{ action: string; actor_id: string }>(
        `SELECT action, actor_id FROM audit_logs WHERE tenant_id = $1 AND action = 'platform.user.password_reset_started'`,
        [t.id],
      );
      expect(acts).toEqual([
        { action: 'platform.user.password_reset_started', actor_id: admin.adminId },
      ]);
      await api.post(`/platform/tenants/${t.id}/users/${a.owner.id}/password-reset`).expect(404);
    });
  });

  describe('audit en beveiligingsgebeurtenissen inzien', () => {
    it('platform ziet audit over alle ondernemingen, filterbaar en gepagineerd; elke platformhandeling staat erin', async () => {
      const all = await api.get('/platform/audit-logs?limit=100&includeTotal=true').expect(200);
      expect(all.body.total).toBeGreaterThan(10);
      const actions = new Set(all.body.items.map((i: { action: string }) => i.action));
      for (const expected of [
        'platform.tenant.created',
        'platform.plan.created',
        'platform.auth.login',
        'user.invited',
      ]) {
        expect(actions.has(expected), expected).toBe(true);
      }
      const forTenant = await api.get(`/platform/audit-logs?tenantId=${a.id}`).expect(200);
      expect(forTenant.body.items.length).toBeGreaterThan(0);
      expect(forTenant.body.items.every((i: { tenantId: string }) => i.tenantId === a.id)).toBe(
        true,
      );
      const created = await api
        .get('/platform/audit-logs?action=platform.tenant.created&actorType=platform_admin')
        .expect(200);
      expect(created.body.items.length).toBeGreaterThanOrEqual(5);
      const future = new Date(Date.now() + 3600_000).toISOString();
      expect(
        (await api.get(`/platform/audit-logs?from=${encodeURIComponent(future)}`).expect(200)).body
          .items,
      ).toEqual([]);
      await api.get('/platform/audit-logs?from=gisteren').expect(400);
      await api.get('/platform/audit-logs?actorType=robot').expect(400);
      const page1 = await api.get('/platform/audit-logs?limit=5').expect(200);
      const page2 = await api
        .get(`/platform/audit-logs?limit=5&cursor=${encodeURIComponent(page1.body.nextCursor)}`)
        .expect(200);
      expect(
        page1.body.items
          .map((i: { id: string }) => i.id)
          .filter((id: string) => page2.body.items.some((j: { id: string }) => j.id === id)),
      ).toEqual([]);
    });

    it('security_events: filter op type en onderneming', async () => {
      await http(app)
        .post(`${API}/auth/login`)
        .send({ tenantId: a.id, email: a.owner.email, password: 'verkeerd wachtwoord hier 1' })
        .expect(401);
      const res = await api
        .get(`/platform/security-events?tenantId=${a.id}&eventType=login_failed`)
        .expect(200);
      expect(res.body.items.length).toBeGreaterThanOrEqual(1);
      expect(
        res.body.items.every(
          (e: { eventType: string; tenantId: string }) =>
            e.eventType === 'login_failed' && e.tenantId === a.id,
        ),
      ).toBe(true);
      await api.get('/platform/security-events?limit=1&includeTotal=true').expect(200);
    });

    it('geeft nooit dossier-, token- of wachtwoordgegevens terug', async () => {
      const dump =
        JSON.stringify((await api.get('/platform/audit-logs?limit=100').expect(200)).body) +
        JSON.stringify((await api.get(`/platform/tenants/${a.id}`)).body);
      expect(dump).not.toMatch(/passwordHash|refreshToken|"token"|\$argon2/);
    });
  });
});
