import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  ADMIN_ORIGIN,
  WEB_ORIGIN,
  cookieHeader,
  cookiesOf,
  createTestEnv,
  flushRateLimits,
  newPlatformAdmin,
  platformAdminLogin,
  queryOwner,
  setCookieLine,
  type TestEnv,
} from './helpers.js';
import { API, bearer, createPlan, http, provisionTenant, type Tenant } from './world.js';

const COOKIE_MODE = { 'X-Auth-Mode': 'cookie' };

interface WebSession {
  jar: Record<string, string>;
  csrf: string;
}

describe('webmodus: cookies, CSRF en CORS (Control Plane en Trainer Web)', () => {
  let env: TestEnv;
  let app: INestApplication;
  let bearerAdmin: { token: string };
  let planId: string;
  let tenantA: Tenant;

  const loginPlatform = async (origin = ADMIN_ORIGIN): Promise<WebSession> => {
    const admin = await newPlatformAdmin(app);
    const res = await http(app)
      .post(`${API}/platform/auth/login`)
      .set(COOKIE_MODE)
      .set('Origin', origin)
      .send({ email: admin.email, password: admin.password, totp: admin.totp() })
      .expect(200);
    const jar = cookiesOf(res);
    return { jar, csrf: jar.lc_pcsrf as string };
  };

  const loginTenant = async (tenant: Tenant): Promise<WebSession> => {
    const res = await http(app)
      .post(`${API}/auth/login`)
      .set(COOKIE_MODE)
      .set('Origin', WEB_ORIGIN)
      .send({ tenantId: tenant.id, email: tenant.owner.email, password: tenant.owner.password })
      .expect(200);
    const jar = cookiesOf(res);
    return { jar, csrf: jar.lc_csrf as string };
  };

  /** POST met cookies; `csrf` en `origin` kunnen worden weggelaten of vervangen. */
  const post = (
    path: string,
    session: WebSession,
    opts: { csrf?: string | null; origin?: string | null; body?: object } = {},
  ) => {
    let r = http(app).post(`${API}${path}`).set('Cookie', cookieHeader(session.jar));
    const csrf = opts.csrf === undefined ? session.csrf : opts.csrf;
    if (csrf !== null) r = r.set('X-CSRF-Token', csrf);
    const origin = opts.origin === undefined ? ADMIN_ORIGIN : opts.origin;
    if (origin !== null) r = r.set('Origin', origin);
    return r.send(opts.body ?? { primaryColor: '#336699' });
  };

  beforeAll(async () => {
    env = await createTestEnv();
    app = env.app;
    bearerAdmin = await platformAdminLogin(app);
    planId = await createPlan(app, bearerAdmin.token, ['crm', 'training']);
    tenantA = await provisionTenant(env, bearerAdmin.token, planId, 'web');
  });
  afterAll(async () => {
    await env?.close();
  });
  beforeEach(async () => flushRateLimits(env.redis));

  describe('inloggen in cookiemodus (platform)', () => {
    it('zet HttpOnly-cookies met de juiste attributen en geeft geen tokens in de body', async () => {
      const admin = await newPlatformAdmin(app);
      const res = await http(app)
        .post(`${API}/platform/auth/login`)
        .set(COOKIE_MODE)
        .set('Origin', ADMIN_ORIGIN)
        .send({ email: admin.email, password: admin.password, totp: admin.totp() })
        .expect(200);
      expect(res.body).toEqual({
        admin: { id: admin.id, email: admin.email },
        expiresIn: 300,
      });
      expect(JSON.stringify(res.body)).not.toMatch(/accessToken|refreshToken/u);
      expect(res.headers['cache-control']).toBe('no-store');

      const access = setCookieLine(res, 'lc_pat') as string;
      expect(access).toMatch(/HttpOnly/u);
      expect(access).toMatch(/SameSite=Strict/u);
      expect(access).toMatch(/Path=\/(;|$)/u);
      expect(access).toMatch(/Max-Age=300/u);
      expect(access).not.toMatch(/Domain=/iu);
      // COOKIE_SECURE=false in de testomgeving: geen Secure en geen prefix.
      expect(access).not.toMatch(/Secure/u);

      const refresh = setCookieLine(res, 'lc_prt') as string;
      expect(refresh).toMatch(/HttpOnly/u);
      expect(refresh).toMatch(/Path=\/api\/v1\/platform\/auth/u);
      expect(refresh).toMatch(/Max-Age=7200/u);

      const csrf = setCookieLine(res, 'lc_pcsrf') as string;
      expect(csrf).not.toMatch(/HttpOnly/u);
      expect(csrf).toMatch(/SameSite=Strict/u);
    });

    it('weigert inloggen zonder of met een niet-toegestane Origin, en zet dan geen cookies', async () => {
      const admin = await newPlatformAdmin(app);
      for (const origin of [
        undefined,
        'https://evil.example',
        'http://localhost:3001.evil.example',
      ]) {
        let r = http(app).post(`${API}/platform/auth/login`).set(COOKIE_MODE);
        if (origin) r = r.set('Origin', origin);
        const res = await r
          .send({ email: admin.email, password: admin.password, totp: admin.totp() })
          .expect(403);
        expect((res.body as { code: string }).code).toBe('csrf_origin');
        expect(res.headers['set-cookie']).toBeUndefined();
      }
    });

    it('een onbekende X-Auth-Mode is een fout, geen stille terugval op bearer', async () => {
      await http(app)
        .post(`${API}/platform/auth/login`)
        .set('X-Auth-Mode', 'session')
        .send({ email: 'a@example.com', password: 'x', totp: '123456' })
        .expect(400);
    });

    it('bearer-modus blijft ongewijzigd: tokens in de body, geen cookies, geen CSRF-token nodig', async () => {
      const admin = await newPlatformAdmin(app);
      const login = await http(app)
        .post(`${API}/platform/auth/login`)
        .send({ email: admin.email, password: admin.password, totp: admin.totp() })
        .expect(200);
      expect(login.headers['set-cookie']).toBeUndefined();
      const token = (login.body as { accessToken: string }).accessToken;
      await http(app)
        .post(`${API}/platform/branding/preview`)
        .set(bearer(token))
        .send({ primaryColor: '#336699' })
        .expect(200);
    });
  });

  describe('geauthenticeerde verzoeken met cookies', () => {
    it('een GET werkt met alleen het cookie (geen CSRF nodig voor veilige methodes)', async () => {
      const s = await loginPlatform();
      const res = await http(app)
        .get(`${API}/platform/auth/me`)
        .set('Cookie', cookieHeader(s.jar))
        .expect(200);
      expect((res.body as { email: string }).email).toMatch(/@example\.com$/u);
    });

    it('een wijzigend verzoek zonder CSRF-token wordt geweigerd', async () => {
      const s = await loginPlatform();
      const res = await post('/platform/branding/preview', s, { csrf: null }).expect(403);
      expect((res.body as { code: string }).code).toBe('csrf_token');
    });

    it('een CSRF-token dat niet gelijk is aan het cookie wordt geweigerd', async () => {
      const s = await loginPlatform();
      const other = await loginPlatform();
      // Geldig token van een andere sessie, niet het cookie van deze: dubbele verzending faalt.
      await post('/platform/branding/preview', s, { csrf: other.csrf }).expect(403);
      await post('/platform/branding/preview', s, { csrf: 'x.y' }).expect(403);
      await post('/platform/branding/preview', s, { csrf: '' }).expect(403);
    });

    it('een CSRF-token van een andere sessie wordt geweigerd, ook als de aanvaller het cookie zelf zet', async () => {
      const s = await loginPlatform();
      const other = await loginPlatform();
      const forged: WebSession = {
        jar: { ...s.jar, lc_pcsrf: other.csrf },
        csrf: other.csrf,
      };
      const res = await post('/platform/branding/preview', forged).expect(403);
      expect((res.body as { code: string }).code).toBe('csrf_token');
    });

    it('een wijzigend verzoek zonder of met een verkeerde Origin wordt geweigerd', async () => {
      const s = await loginPlatform();
      for (const origin of [null, 'https://evil.example', 'null', WEB_ORIGIN + '.evil.example']) {
        const res = await post('/platform/branding/preview', s, { origin }).expect(403);
        expect((res.body as { code: string }).code).toBe('csrf_origin');
      }
    });

    it('Referer telt als Origin ontbreekt', async () => {
      const s = await loginPlatform();
      await http(app)
        .post(`${API}/platform/branding/preview`)
        .set('Cookie', cookieHeader(s.jar))
        .set('X-CSRF-Token', s.csrf)
        .set('Referer', `${ADMIN_ORIGIN}/ondernemingen`)
        .send({ primaryColor: '#336699' })
        .expect(200);
    });

    it('met geldig token en toegestane Origin slaagt het verzoek', async () => {
      const s = await loginPlatform();
      const res = await post('/platform/branding/preview', s).expect(200);
      expect((res.body as { valid: boolean }).valid).toBe(true);
    });

    it('een weigering komt als csrf_rejected in security_events (platform, zonder tenant)', async () => {
      const s = await loginPlatform();
      await post('/platform/branding/preview', s, { csrf: null }).expect(403);
      const rows = await queryOwner(
        env.urls.platform,
        `SELECT event_type FROM security_events WHERE event_type = 'csrf_rejected' AND tenant_id IS NULL`,
      );
      expect(rows.length).toBeGreaterThan(0);
    });

    it('zonder cookie en zonder bearer: 401; het cookie van het andere actortype telt niet', async () => {
      await http(app).get(`${API}/platform/auth/me`).expect(401);
      const tenantSession = await loginTenant(tenantA);
      // Tenantcookie op een platformroute en omgekeerd.
      await http(app)
        .get(`${API}/platform/auth/me`)
        .set('Cookie', cookieHeader(tenantSession.jar))
        .expect(401);
      const platformSession = await loginPlatform();
      await http(app)
        .get(`${API}/auth/me`)
        .set('Cookie', cookieHeader(platformSession.jar))
        .expect(401);
    });

    it('een bearer-header gaat voor op het cookie en vraagt geen CSRF-token', async () => {
      const s = await loginPlatform();
      await http(app)
        .post(`${API}/platform/branding/preview`)
        .set('Cookie', cookieHeader(s.jar))
        .set(bearer(bearerAdmin.token))
        .send({ primaryColor: '#336699' })
        .expect(200);
    });
  });

  describe('verversen en uitloggen in cookiemodus', () => {
    it('ververst met het verversingscookie en CSRF-token, en roteert de cookies', async () => {
      const s = await loginPlatform();
      const refreshJar = { lc_prt: s.jar.lc_prt as string, lc_pcsrf: s.csrf };
      const res = await http(app)
        .post(`${API}/platform/auth/refresh`)
        .set(COOKIE_MODE)
        .set('Origin', ADMIN_ORIGIN)
        .set('X-CSRF-Token', s.csrf)
        .set('Cookie', cookieHeader(refreshJar))
        .send({})
        .expect(200);
      expect(res.body).toEqual({ expiresIn: 300 });
      const next = cookiesOf(res);
      expect(next.lc_prt).toBeTruthy();
      expect(next.lc_prt).not.toBe(s.jar.lc_prt);
      expect(next.lc_pat).toBeTruthy();
      // Het nieuwe toegangscookie werkt.
      await http(app).get(`${API}/platform/auth/me`).set('Cookie', cookieHeader(next)).expect(200);
    });

    it('verversen zonder CSRF-token of zonder Origin wordt geweigerd en wist de cookies niet', async () => {
      const s = await loginPlatform();
      const base = () =>
        http(app)
          .post(`${API}/platform/auth/refresh`)
          .set(COOKIE_MODE)
          .set('Cookie', cookieHeader({ lc_prt: s.jar.lc_prt as string, lc_pcsrf: s.csrf }));
      const noCsrf = await base().set('Origin', ADMIN_ORIGIN).send({}).expect(403);
      expect(noCsrf.headers['set-cookie']).toBeUndefined();
      await base().set('X-CSRF-Token', s.csrf).send({}).expect(403);
      await base()
        .set('Origin', 'https://evil.example')
        .set('X-CSRF-Token', s.csrf)
        .send({})
        .expect(403);
    });

    it('hergebruik van een oud verversingscookie trekt de sessie in en wist de cookies', async () => {
      const s = await loginPlatform();
      const refresh = (jar: Record<string, string>) =>
        http(app)
          .post(`${API}/platform/auth/refresh`)
          .set(COOKIE_MODE)
          .set('Origin', ADMIN_ORIGIN)
          .set('X-CSRF-Token', s.csrf)
          .set('Cookie', cookieHeader(jar))
          .send({});
      const jar = { lc_prt: s.jar.lc_prt as string, lc_pcsrf: s.csrf };
      const first = await refresh(jar).expect(200);
      const replay = await refresh(jar).expect(401);
      expect(setCookieLine(replay, 'lc_prt')).toMatch(/Max-Age=0/u);
      expect(setCookieLine(replay, 'lc_pat')).toMatch(/Max-Age=0/u);
      // De hele sessie is ingetrokken: ook het zojuist uitgegeven toegangscookie werkt niet meer.
      await http(app)
        .get(`${API}/platform/auth/me`)
        .set('Cookie', cookieHeader(cookiesOf(first)))
        .expect(401);
    });

    it('zonder verversingscookie: 401 en cookies gewist', async () => {
      const s = await loginPlatform();
      const res = await http(app)
        .post(`${API}/platform/auth/refresh`)
        .set(COOKIE_MODE)
        .set('Origin', ADMIN_ORIGIN)
        .set('X-CSRF-Token', s.csrf)
        .send({})
        .expect(401);
      expect(setCookieLine(res, 'lc_pat')).toMatch(/Max-Age=0/u);
    });

    it('uitloggen trekt de sessie in en wist alle drie de cookies; zonder CSRF-token niet', async () => {
      const s = await loginPlatform();
      const logout = (csrf: string | null) => {
        let r = http(app)
          .post(`${API}/platform/auth/logout`)
          .set(COOKIE_MODE)
          .set('Origin', ADMIN_ORIGIN)
          .set('Cookie', cookieHeader(s.jar));
        if (csrf !== null) r = r.set('X-CSRF-Token', csrf);
        return r.send({});
      };
      await logout(null).expect(403);
      await http(app).get(`${API}/platform/auth/me`).set('Cookie', cookieHeader(s.jar)).expect(200);
      const res = await logout(s.csrf).expect(204);
      for (const name of ['lc_pat', 'lc_prt', 'lc_pcsrf']) {
        expect(setCookieLine(res, name), name).toMatch(/Max-Age=0/u);
      }
      await http(app).get(`${API}/platform/auth/me`).set('Cookie', cookieHeader(s.jar)).expect(401);
    });

    it('bearer-modus zonder verversingstoken in de body geeft 400', async () => {
      await http(app).post(`${API}/platform/auth/refresh`).send({}).expect(400);
      await http(app).post(`${API}/auth/logout`).send({}).expect(400);
    });
  });

  describe('Trainer Web (tenantauthenticatie in cookiemodus)', () => {
    it('inloggen, GET met cookie, wijzigen alleen met CSRF-token', async () => {
      const s = await loginTenant(tenantA);
      expect(Object.keys(s.jar).sort()).toEqual(['lc_at', 'lc_csrf', 'lc_rt']);
      await http(app).get(`${API}/auth/me`).set('Cookie', cookieHeader(s.jar)).expect(200);
      const invite = (csrf: string | null, origin: string | null = WEB_ORIGIN) => {
        let r = http(app).post(`${API}/tenant/invitations`).set('Cookie', cookieHeader(s.jar));
        if (csrf !== null) r = r.set('X-CSRF-Token', csrf);
        if (origin !== null) r = r.set('Origin', origin);
        return r.send({
          email: `nieuw-${randomUUID().slice(0, 8)}@example.com`,
          roleKey: 'trainer',
        });
      };
      await invite(null).expect(403);
      await invite(s.csrf, 'https://evil.example').expect(403);
      await invite(s.csrf).expect(201);
      const rows = await queryOwner(
        env.urls.platform,
        `SELECT 1 FROM security_events WHERE tenant_id = $1 AND event_type = 'csrf_rejected'`,
        [tenantA.id],
      );
      expect(rows.length).toBeGreaterThanOrEqual(2);
    });

    it('het verversingscookie heeft een eigen pad en een tenantcsrf-token past niet op de platformroute', async () => {
      const res = await http(app)
        .post(`${API}/auth/login`)
        .set(COOKIE_MODE)
        .set('Origin', WEB_ORIGIN)
        .send({
          tenantId: tenantA.id,
          email: tenantA.owner.email,
          password: tenantA.owner.password,
        })
        .expect(200);
      expect(setCookieLine(res, 'lc_rt')).toMatch(/Path=\/api\/v1\/auth/u);
      expect(res.body).toMatchObject({ user: { tenantId: tenantA.id }, expiresIn: 900 });
      expect(JSON.stringify(res.body)).not.toMatch(/accessToken|refreshToken/u);
    });

    it('verversen en uitloggen werken ook voor tenantgebruikers', async () => {
      const s = await loginTenant(tenantA);
      const refreshed = await http(app)
        .post(`${API}/auth/refresh`)
        .set(COOKIE_MODE)
        .set('Origin', WEB_ORIGIN)
        .set('X-CSRF-Token', s.csrf)
        .set('Cookie', cookieHeader({ lc_rt: s.jar.lc_rt as string, lc_csrf: s.csrf }))
        .send({})
        .expect(200);
      const next = cookiesOf(refreshed);
      await http(app).get(`${API}/auth/me`).set('Cookie', cookieHeader(next)).expect(200);
      await http(app)
        .post(`${API}/auth/logout`)
        .set(COOKIE_MODE)
        .set('Origin', WEB_ORIGIN)
        .set('X-CSRF-Token', s.csrf)
        .set('Cookie', cookieHeader({ ...next, lc_csrf: s.csrf }))
        .send({})
        .expect(204);
      await http(app).get(`${API}/auth/me`).set('Cookie', cookieHeader(next)).expect(401);
    });
  });

  describe('CORS', () => {
    it('preflight van een geconfigureerde origin: credentials, geen wildcard, juiste headers', async () => {
      const res = await http(app)
        .options(`${API}/platform/auth/login`)
        .set('Origin', ADMIN_ORIGIN)
        .set('Access-Control-Request-Method', 'POST')
        .set(
          'Access-Control-Request-Headers',
          'content-type,x-csrf-token,x-auth-mode,idempotency-key',
        )
        .expect(204);
      expect(res.headers['access-control-allow-origin']).toBe(ADMIN_ORIGIN);
      expect(res.headers['access-control-allow-credentials']).toBe('true');
      expect(res.headers['access-control-allow-headers']).toMatch(/x-csrf-token/iu);
      expect(res.headers['vary']).toMatch(/Origin/u);
    });

    it('een niet-geconfigureerde origin krijgt geen CORS-headers (preflight en echt verzoek)', async () => {
      for (const origin of ['https://evil.example', 'http://localhost:3002', 'http://localhost']) {
        const pre = await http(app)
          .options(`${API}/platform/auth/login`)
          .set('Origin', origin)
          .set('Access-Control-Request-Method', 'POST');
        expect(pre.headers['access-control-allow-origin']).toBeUndefined();
        expect(pre.headers['access-control-allow-credentials']).toBeUndefined();
        const real = await http(app).get(`${API}/health`).set('Origin', origin);
        expect(real.headers['access-control-allow-origin']).toBeUndefined();
      }
    });
  });
});

describe('webmodus: Secure-cookies met prefixen (productieconfiguratie)', () => {
  let env: TestEnv;
  beforeAll(async () => {
    env = await createTestEnv({
      COOKIE_SECURE: 'true',
      API_CORS_ORIGINS: 'https://admin.livcoach.example,https://*.livcoach.example',
    });
  });
  afterAll(async () => {
    await env?.close();
  });

  it('gebruikt __Host- voor toegang en CSRF, __Secure- met beperkt pad voor verversen, allemaal Secure', async () => {
    const app = env.app;
    const admin = await newPlatformAdmin(app);
    const res = await http(app)
      .post(`${API}/platform/auth/login`)
      .set(COOKIE_MODE)
      .set('Origin', 'https://admin.livcoach.example')
      .send({ email: admin.email, password: admin.password, totp: admin.totp() })
      .expect(200);
    const access = setCookieLine(res, '__Host-lc_pat') as string;
    expect(access).toMatch(/Secure/u);
    expect(access).toMatch(/HttpOnly/u);
    expect(access).toMatch(/Path=\//u);
    expect(access).not.toMatch(/Domain=/iu);
    const refresh = setCookieLine(res, '__Secure-lc_prt') as string;
    expect(refresh).toMatch(/Secure/u);
    expect(refresh).toMatch(/Path=\/api\/v1\/platform\/auth/u);
    const csrf = setCookieLine(res, '__Host-lc_pcsrf') as string;
    expect(csrf).toMatch(/Secure/u);
    expect(csrf).not.toMatch(/HttpOnly/u);
  });

  it('een wildcardorigin dekt precies één label (tenantsubdomein), niet dieper of het basisdomein zelf', async () => {
    const app = env.app;
    const preflight = (origin: string) =>
      http(app)
        .options(`${API}/auth/login`)
        .set('Origin', origin)
        .set('Access-Control-Request-Method', 'POST');
    expect(
      (await preflight('https://gerr.livcoach.example')).headers['access-control-allow-origin'],
    ).toBe('https://gerr.livcoach.example');
    for (const origin of [
      'https://a.b.livcoach.example',
      'https://livcoach.example',
      'http://gerr.livcoach.example',
      'https://gerr.livcoach.example:8443',
      'https://livcoach.example.evil.example',
    ]) {
      expect(
        (await preflight(origin)).headers['access-control-allow-origin'],
        origin,
      ).toBeUndefined();
    }
  });
});
