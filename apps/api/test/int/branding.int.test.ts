import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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
  createPlan,
  http,
  login,
  provisionTenant,
  uniqueEmail,
  type Tenant,
} from './world.js';

interface BrandingBody {
  primaryColor: string;
  version: string;
  derivationVersion: number;
  tokens: Record<string, string>;
}

describe('tenantbranding: afleiding, levering, instellen (D-116, D-119, D-126)', () => {
  let env: TestEnv;
  let app: INestApplication;
  let admin: { token: string };
  let planId: string;
  let a: Tenant;
  let b: Tenant;

  const setColor = (tenantId: string, primaryColor: string, token = admin.token) =>
    http(app)
      .put(`${API}/platform/tenants/${tenantId}/branding`)
      .set(bearer(token))
      .send({ primaryColor });

  beforeAll(async () => {
    env = await createTestEnv();
    app = env.app;
    admin = await platformAdminLogin(app);
    planId = await createPlan(app, admin.token);
    a = await provisionTenant(env, admin.token, planId, 'brand-a'); // #336699
    b = await provisionTenant(env, admin.token, planId, 'brand-b');
    await setColor(b.id, '#1a237e').expect(200);
  });
  afterAll(async () => {
    await env?.close();
  });
  beforeEach(async () => flushRateLimits(env.redis));

  describe('pre-login en tenantendpoint', () => {
    it('tenant-lookup levert de afgeleide tokens en een versie', async () => {
      const res = await http(app)
        .post(`${API}/auth/tenant-lookup`)
        .send({ slug: a.slug })
        .expect(200);
      const body = res.body as { primaryColor: string; branding: BrandingBody };
      expect(body.primaryColor).toBe('#336699');
      expect(body.branding.primaryColor).toBe('#336699');
      expect(body.branding.version).toMatch(/^[0-9a-f]{16}$/u);
      expect(body.branding.derivationVersion).toBe(1);
      expect(body.branding.tokens['color.action.primary']).toBe('#336699');
      expect(body.branding.tokens['color.action.on-primary']).toBe('#ffffff');
      expect(Object.keys(body.branding.tokens)).toHaveLength(9);
    });

    it('GET /tenant/branding geeft de eigen huisstijl, met ETag en 304 bij ongewijzigde versie', async () => {
      const res = await http(app)
        .get(`${API}/tenant/branding`)
        .set(bearer(a.owner.accessToken))
        .expect(200);
      const body = res.body as { tenantId: string; name: string; branding: BrandingBody };
      expect(body.tenantId).toBe(a.id);
      expect(body.branding.primaryColor).toBe('#336699');
      const etag = res.headers.etag as string;
      expect(etag).toBeTruthy();
      await http(app)
        .get(`${API}/tenant/branding`)
        .set(bearer(a.owner.accessToken))
        .set('If-None-Match', etag)
        .expect(304);
    });

    it('twee ondernemingen met verschillende kleuren zien elk alleen de eigen huisstijl (DS-01)', async () => {
      const ra = await http(app)
        .get(`${API}/tenant/branding`)
        .set(bearer(a.owner.accessToken))
        .expect(200);
      const rb = await http(app)
        .get(`${API}/tenant/branding`)
        .set(bearer(b.owner.accessToken))
        .expect(200);
      expect((ra.body as { branding: BrandingBody }).branding.primaryColor).toBe('#336699');
      expect((rb.body as { branding: BrandingBody }).branding.primaryColor).toBe('#1a237e');
      expect((ra.body as { tenantId: string }).tenantId).toBe(a.id);
      expect((rb.body as { tenantId: string }).tenantId).toBe(b.id);
      expect((ra.body as { branding: BrandingBody }).branding.version).not.toBe(
        (rb.body as { branding: BrandingBody }).branding.version,
      );
    });

    it('vraagt een geldig tenanttoken: geen token en een platformtoken geven 401', async () => {
      await http(app).get(`${API}/tenant/branding`).expect(401);
      await http(app).get(`${API}/tenant/branding`).set(bearer(admin.token)).expect(401);
    });

    it('een opgeslagen kleur die de regels niet haalt wordt niet geleverd: platformthema (null)', async () => {
      const c = await provisionTenant(env, admin.token, planId, 'brand-c');
      // Rechtstreeks in de database, zoals een kleur van vóór de validatie.
      await queryOwner(
        env.urls.platform,
        `UPDATE tenant_branding SET primary_color = '#ffff00' WHERE tenant_id = $1`,
        [c.id],
      );
      const lookup = await http(app)
        .post(`${API}/auth/tenant-lookup`)
        .send({ slug: c.slug })
        .expect(200);
      expect((lookup.body as { branding: unknown }).branding).toBeNull();
      const own = await http(app)
        .get(`${API}/tenant/branding`)
        .set(bearer((await login(app, c.id, c.owner.email)).accessToken))
        .expect(200);
      expect((own.body as { branding: unknown }).branding).toBeNull();
    });

    it('de uitnodigingspreview bevat de branding', async () => {
      const email = uniqueEmail('prev');
      await http(app)
        .post(`${API}/tenant/invitations`)
        .set(bearer(a.owner.accessToken))
        .send({ email, roleKey: 'trainer' })
        .expect(201);
      const { readOutboxSecrets } = await import('./helpers.js');
      const mail = (await readOutboxSecrets(env.urls.migrate, 'identity.invitation.created'))
        .filter((m) => m.to === email)
        .at(-1);
      const res = await http(app).get(`${API}/auth/invitations/${mail?.token}`).expect(200);
      expect((res.body as { branding: BrandingBody }).branding.primaryColor).toBe('#336699');
    });
  });

  describe('platform: kleur instellen', () => {
    it('wijzigt de kleur, verandert de versie, legt het vast in audit_logs en levert direct de nieuwe tokens', async () => {
      const t = await provisionTenant(env, admin.token, planId, 'brand-d');
      const before = (
        await http(app).get(`${API}/tenant/branding`).set(bearer(t.owner.accessToken)).expect(200)
      ).body as { branding: BrandingBody };
      const res = await setColor(t.id, '#00897B').expect(200);
      const after = res.body as { tenantId: string; branding: BrandingBody };
      expect(after.branding.primaryColor).toBe('#00897b'); // genormaliseerd
      expect(after.branding.version).not.toBe(before.branding.version);
      const own = (
        await http(app).get(`${API}/tenant/branding`).set(bearer(t.owner.accessToken)).expect(200)
      ).body as { branding: BrandingBody };
      expect(own.branding.version).toBe(after.branding.version);

      const rows = await queryOwner<{ metadata: { from: string; to: string }; actor_type: string }>(
        env.urls.platform,
        `SELECT metadata, actor_type FROM audit_logs WHERE tenant_id = $1 AND action = 'platform.tenant.branding.updated'`,
        [t.id],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]?.metadata).toMatchObject({ from: '#336699', to: '#00897b' });
      expect(rows[0]?.actor_type).toBe('platform_admin');
      // Het tenantdetail in de Control Plane toont dezelfde versie.
      const detail = await http(app)
        .get(`${API}/platform/tenants/${t.id}`)
        .set(bearer(admin.token))
        .expect(200);
      expect((detail.body as { branding: BrandingBody }).branding.version).toBe(
        after.branding.version,
      );
    });

    it('weigert een te lichte kleur met 422, berekend contrast en een bruikbaar voorstel; slaat niets op', async () => {
      const t = await provisionTenant(env, admin.token, planId, 'brand-e');
      const res = await setColor(t.id, '#ffeb3b').expect(422);
      const body = res.body as {
        code: string;
        message: string;
        details: { contrast: number; required: number; suggestion: string };
      };
      expect(body.code).toBe('color_contrast_insufficient');
      expect(body.details.required).toBe(3);
      expect(body.details.contrast).toBeLessThan(3);
      expect(body.details.suggestion).toMatch(/^#[0-9a-f]{6}$/u);
      expect(body.message).toContain(body.details.suggestion);
      // Het voorstel is zelf acceptabel.
      await setColor(t.id, body.details.suggestion).expect(200);
      // De eerste, geweigerde poging heeft niets gewijzigd of vastgelegd naast de geslaagde.
      const rows = await queryOwner(
        env.urls.platform,
        `SELECT 1 FROM audit_logs WHERE tenant_id = $1 AND action = 'platform.tenant.branding.updated'`,
        [t.id],
      );
      expect(rows).toHaveLength(1);
    });

    it('weigert een ongeldig formaat (400), een onbekende onderneming (404) en een tenanttoken (401)', async () => {
      for (const bad of ['336699', '#fff', 'red', '#gggggg', '', '#3366991']) {
        await setColor(a.id, bad).expect(400);
      }
      await setColor(randomUUID(), '#336699').expect(404);
      await setColor(a.id, '#336699', a.owner.accessToken).expect(401);
      await http(app)
        .put(`${API}/platform/tenants/${a.id}/branding`)
        .send({ primaryColor: '#336699' })
        .expect(401);
      await http(app)
        .put(`${API}/platform/tenants/${a.id}/branding`)
        .set(bearer(admin.token))
        .send({ primaryColor: '#336699', accentColor: '#ff0000' })
        .expect(400); // alleen een primaire kleur (D-119)
    });

    it('een tenant kan zijn eigen kleur niet instellen (DS-05: geen schrijfroute voor tenants)', async () => {
      for (const method of ['put', 'patch', 'post'] as const) {
        const res = await http(app)
          [method](`${API}/tenant/branding`)
          .set(bearer(a.owner.accessToken))
          .send({ primaryColor: '#000000' });
        expect([404, 405]).toContain(res.status);
      }
      const rows = await queryOwner(
        env.urls.platform,
        `SELECT primary_color FROM tenant_branding WHERE tenant_id = $1`,
        [a.id],
      );
      expect(rows[0]).toEqual({ primary_color: '#336699' });
    });

    it('onderneming aanmaken met een te lichte kleur: 422 en er bestaat niets', async () => {
      const slug = `licht-${randomUUID().slice(0, 8)}`;
      const res = await http(app)
        .post(`${API}/platform/tenants`)
        .set(bearer(admin.token))
        .set('Idempotency-Key', randomUUID())
        .send({
          name: 'Licht',
          slug,
          primaryColor: '#ffffff',
          planId,
          ownerEmail: uniqueEmail('licht'),
        })
        .expect(422);
      expect((res.body as { code: string }).code).toBe('color_contrast_insufficient');
      const rows = await queryOwner(env.urls.platform, `SELECT 1 FROM tenants WHERE slug = $1`, [
        slug,
      ]);
      expect(rows).toHaveLength(0);
    });
  });

  describe('platform: voorbeeld en dashboard', () => {
    it('preview geeft tokens en contrastrapport voor een geldige kleur', async () => {
      const res = await http(app)
        .post(`${API}/platform/branding/preview`)
        .set(bearer(admin.token))
        .send({ primaryColor: '#E53935' })
        .expect(200);
      const body = res.body as {
        valid: boolean;
        branding: BrandingBody;
        report: Record<string, number>;
      };
      expect(body.valid).toBe(true);
      expect(body.branding.primaryColor).toBe('#e53935');
      expect(body.branding.tokens['color.action.on-primary']).toBe('#000000');
      expect(body.report.onPrimaryOnPrimary).toBeGreaterThanOrEqual(4.5);
    });

    it('preview van een onvoldoende kleur: 200 met valid=false, contrast en voorstel (geen opslag)', async () => {
      const res = await http(app)
        .post(`${API}/platform/branding/preview`)
        .set(bearer(admin.token))
        .send({ primaryColor: '#ffff00' })
        .expect(200);
      const body = res.body as {
        valid: boolean;
        problem: { contrast: number; suggestion: string };
      };
      expect(body.valid).toBe(false);
      expect(body.problem.contrast).toBeLessThan(3);
      expect(body.problem.suggestion).toMatch(/^#[0-9a-f]{6}$/u);
    });

    it('preview vraagt een platformtoken', async () => {
      await http(app)
        .post(`${API}/platform/branding/preview`)
        .send({ primaryColor: '#336699' })
        .expect(401);
      await http(app)
        .post(`${API}/platform/branding/preview`)
        .set(bearer(a.owner.accessToken))
        .send({ primaryColor: '#336699' })
        .expect(401);
    });

    it('dashboard telt ondernemingen per status', async () => {
      const t = await provisionTenant(env, admin.token, planId, 'brand-dash');
      const read = async () =>
        (await http(app).get(`${API}/platform/dashboard`).set(bearer(admin.token)).expect(200))
          .body as {
          tenants: Record<string, number>;
        };
      const before = await read();
      await http(app)
        .post(`${API}/platform/tenants/${t.id}/block`)
        .set(bearer(admin.token))
        .expect(200);
      const after = await read();
      expect(after.tenants.total).toBe(before.tenants.total);
      expect(after.tenants.suspended).toBe((before.tenants.suspended ?? 0) + 1);
      expect(after.tenants.active).toBe((before.tenants.active ?? 0) - 1);
      expect(
        (after.tenants.pending ?? 0) +
          (after.tenants.active ?? 0) +
          (after.tenants.suspended ?? 0) +
          (after.tenants.closed ?? 0),
      ).toBe(after.tenants.total);
      await http(app).get(`${API}/platform/dashboard`).set(bearer(a.owner.accessToken)).expect(401);
    });
  });
});
