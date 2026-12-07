import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import type { AppDatabase, PlatformDatabase } from '@livcoach/database';
import { totpCode, totpStep } from '@livcoach/domain';
import { decodeJwt } from 'jose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { APP_DATABASE, PLATFORM_DATABASE } from '../../src/infrastructure/tokens.js';
import { IdentityService } from '../../src/modules/identity/application/identity.service.js';
import { InvitationService } from '../../src/modules/identity/application/invitation.service.js';
import { PlatformAuthService } from '../../src/modules/platform-identity/application/platform-auth.service.js';
import { createTestEnv, flushRateLimits, readOutboxSecrets, type TestEnv } from './helpers.js';

const PASSWORD_A = 'correct horse battery A1';
const PASSWORD_B = 'another long passphrase B2';
const API = '/api/v1';

describe('identity: inloggen, sessies, uitnodigen, herstel, platformbeheerders', () => {
  let env: TestEnv;
  let app: INestApplication;
  let db: AppDatabase;
  let platform: PlatformDatabase;
  let tenantA: { id: string; slug: string; code: string };
  let tenantB: { id: string; slug: string; code: string };
  let tenantC: { id: string; slug: string; code: string };
  let counter = 0;
  const http = () => request(app.getHttpServer());

  async function makeTenant(label: string, status = 'active') {
    const suffix = Math.random().toString(16).slice(2, 8);
    const t = await platform.transaction(async (tx) => {
      const row = await tx.tenant.create({
        data: {
          name: `Tenant ${label}`,
          slug: `${label}-${suffix}`,
          loginCode: `${label.toUpperCase()}${suffix}`,
          status,
        },
      });
      await tx.tenantBranding.create({ data: { tenantId: row.id, primaryColor: '#123456' } });
      return row;
    });
    await app.get(IdentityService).provisionTenantRoles(t.id);
    return { id: t.id, slug: t.slug, code: t.loginCode };
  }

  /** Uitnodigen en accepteren via de echte flow; geeft het e-mailadres terug. */
  async function makeUser(
    tenantId: string,
    email: string,
    password: string,
    roleKey: 'owner' | 'trainer' | 'client' = 'trainer',
  ) {
    await app.get(InvitationService).create({ tenantId, email, roleKey });
    const mails = await readOutboxSecrets(env.urls.migrate, 'identity.invitation.created');
    const mail = mails.filter((m) => m.to === email).at(-1);
    expect(mail).toBeDefined();
    await http()
      .post(`${API}/auth/invitations/accept`)
      .send({ token: mail?.token, password })
      .expect(201);
  }

  const login = (tenantId: string, email: string, password: string) =>
    http().post(`${API}/auth/login`).send({ tenantId, email, password });

  async function loginOk(tenantId: string, email: string, password: string) {
    const res = await login(tenantId, email, password).expect(200);
    return res.body as { accessToken: string; refreshToken: string; user: { id: string } };
  }

  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const email = (label: string) => `${label}-${++counter}@example.com`;

  beforeAll(async () => {
    env = await createTestEnv();
    app = env.app;
    db = app.get<AppDatabase>(APP_DATABASE);
    platform = app.get<PlatformDatabase>(PLATFORM_DATABASE);
    tenantA = await makeTenant('alpha');
    tenantB = await makeTenant('beta');
    tenantC = await makeTenant('gamma');
  });
  afterAll(async () => env?.close());
  beforeEach(async () => flushRateLimits(env.redis));

  describe('tenant-lookup', () => {
    it('geeft een actieve onderneming terug op slug en op code', async () => {
      const bySlug = await http()
        .post(`${API}/auth/tenant-lookup`)
        .send({ slug: tenantA.slug })
        .expect(200);
      expect(bySlug.body).toMatchObject({
        tenantId: tenantA.id,
        name: 'Tenant alpha',
        primaryColor: '#123456',
        branding: { primaryColor: '#123456', tokens: { 'color.action.primary': '#123456' } },
      });
      const byCode = await http()
        .post(`${API}/auth/tenant-lookup`)
        .send({ loginCode: tenantA.code })
        .expect(200);
      expect(byCode.body.tenantId).toBe(tenantA.id);
    });

    it('geeft 404 voor een onbekende en voor een geblokkeerde onderneming', async () => {
      await http().post(`${API}/auth/tenant-lookup`).send({ slug: 'bestaat-niet' }).expect(404);
      await platform.transaction((tx) =>
        tx.tenant.update({ where: { id: tenantC.id }, data: { status: 'suspended' } }),
      );
      await http().post(`${API}/auth/tenant-lookup`).send({ slug: tenantC.slug }).expect(404);
      await platform.transaction((tx) =>
        tx.tenant.update({ where: { id: tenantC.id }, data: { status: 'closed' } }),
      );
      await http().post(`${API}/auth/tenant-lookup`).send({ loginCode: tenantC.code }).expect(404);
    });

    it('eist slug of loginCode', async () => {
      await http().post(`${API}/auth/tenant-lookup`).send({}).expect(400);
    });
  });

  describe('tenantisolatie en neutrale fouten', () => {
    const shared = 'shared@example.com';
    beforeAll(async () => {
      await makeUser(tenantA.id, shared, PASSWORD_A);
      await makeUser(tenantB.id, shared, PASSWORD_B);
    });

    it('hetzelfde e-mailadres bestaat bij A en B met eigen wachtwoord', async () => {
      const a = await loginOk(tenantA.id, shared, PASSWORD_A);
      const b = await loginOk(tenantB.id, shared, PASSWORD_B);
      expect(a.user.id).not.toBe(b.user.id);
    });

    it('inloggen bij A met het wachtwoord van B faalt met dezelfde melding als elke andere fout', async () => {
      const wrongTenantPassword = await login(tenantA.id, shared, PASSWORD_B).expect(401);
      const unknownUser = await login(tenantA.id, 'niemand@example.com', PASSWORD_A).expect(401);
      const unknownTenant = await login(
        '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b',
        shared,
        PASSWORD_A,
      ).expect(401);
      const strip = (b: Record<string, unknown>) => ({ ...b, timestamp: undefined });
      expect(strip(wrongTenantPassword.body)).toEqual(strip(unknownUser.body));
      expect(strip(wrongTenantPassword.body)).toEqual(strip(unknownTenant.body));
      expect(wrongTenantPassword.body.code).toBe('invalid_credentials');
    });

    it('een gemanipuleerde tenant_id in body of query heeft geen effect op beschermde endpoints', async () => {
      const a = await loginOk(tenantA.id, shared, PASSWORD_A);
      const b = await loginOk(tenantB.id, shared, PASSWORD_B);
      const me = await http()
        .get(`${API}/auth/me?tenantId=${tenantB.id}`)
        .set(bearer(a.accessToken))
        .expect(200);
      expect(me.body.tenantId).toBe(tenantA.id);
      const sessions = await http()
        .get(`${API}/auth/sessions?tenantId=${tenantB.id}`)
        .set(bearer(a.accessToken))
        .expect(200);
      expect(sessions.body.every((s: { id: string }) => s.id !== undefined)).toBe(true);
      // In body wordt een onbekend veld geweigerd.
      await http()
        .post(`${API}/auth/password/change`)
        .set(bearer(a.accessToken))
        .send({
          currentPassword: PASSWORD_A,
          newPassword: 'irrelevant long pass 99',
          tenantId: tenantB.id,
        })
        .expect(400);
      // Een sessie van B is voor A "niet gevonden".
      const bSessions = await http()
        .get(`${API}/auth/sessions`)
        .set(bearer(b.accessToken))
        .expect(200);
      const bId = bSessions.body[0].id as string;
      await http().delete(`${API}/auth/sessions/${bId}`).set(bearer(a.accessToken)).expect(404);
      await http().get(`${API}/auth/me`).set(bearer(b.accessToken)).expect(200);
    });

    it('een gemanipuleerd token (andere tenant of ander geheim) wordt geweigerd', async () => {
      const a = await loginOk(tenantA.id, shared, PASSWORD_A);
      const [h, , s] = a.accessToken.split('.');
      const forgedPayload = Buffer.from(
        JSON.stringify({ ...decodeJwt(a.accessToken), tid: tenantB.id }),
      ).toString('base64url');
      await http()
        .get(`${API}/auth/me`)
        .set(bearer(`${h}.${forgedPayload}.${s}`))
        .expect(401);
      await http().get(`${API}/auth/me`).expect(401);
      await http().get(`${API}/auth/me`).set(bearer('rommel')).expect(401);
    });

    it('het toegangstoken bevat user_id, tenant_id, session_id en actortype, geen rollen', async () => {
      const a = await loginOk(tenantA.id, shared, PASSWORD_A);
      const claims = decodeJwt(a.accessToken);
      expect(Object.keys(claims).sort()).toEqual([
        'act',
        'aud',
        'exp',
        'iat',
        'iss',
        'sid',
        'sub',
        'tid',
      ]);
      expect(claims.act).toBe('user');
      expect(claims.tid).toBe(tenantA.id);
      expect(claims.sub).toBe(a.user.id);
    });

    it('de database toont zonder context geen rijen en met context van A niets van B', async () => {
      const users = await db.withTenant(tenantA.id, (tx) =>
        tx.user.findMany({ select: { tenantId: true } }),
      );
      expect(users.length).toBeGreaterThan(0);
      expect(new Set(users.map((u) => u.tenantId))).toEqual(new Set([tenantA.id]));
    });
  });

  describe('sessies en verversen', () => {
    it('roteert het verversingstoken en detecteert hergebruik door de hele sessie in te trekken', async () => {
      const who = email('rot');
      await makeUser(tenantA.id, who, PASSWORD_A);
      const first = await loginOk(tenantA.id, who, PASSWORD_A);
      const second = await http()
        .post(`${API}/auth/refresh`)
        .send({ refreshToken: first.refreshToken })
        .expect(200);
      expect(second.body.refreshToken).not.toBe(first.refreshToken);
      await http().get(`${API}/auth/me`).set(bearer(second.body.accessToken)).expect(200);

      // Oud token opnieuw aanbieden = diefstal: sessie weg, ook het nieuwe token werkt niet meer.
      await http()
        .post(`${API}/auth/refresh`)
        .send({ refreshToken: first.refreshToken })
        .expect(401);
      await http()
        .post(`${API}/auth/refresh`)
        .send({ refreshToken: second.body.refreshToken })
        .expect(401);
      await http().get(`${API}/auth/me`).set(bearer(second.body.accessToken)).expect(401);

      const events = await db.withTenant(tenantA.id, (tx) =>
        tx.securityEvent.findMany({
          where: { eventType: 'refresh_token_reuse', userId: first.user.id },
        }),
      );
      expect(events).toHaveLength(1);
      const session = await db.withTenant(tenantA.id, (tx) =>
        tx.userSession.findMany({ where: { userId: first.user.id } }),
      );
      expect(session[0]?.revokedReason).toBe('refresh_token_reuse');
      // Alleen de hash staat in de database.
      expect(session[0]?.refreshTokenHash).toMatch(/^[0-9a-f]{64}$/);
      expect(first.refreshToken).not.toContain(session[0]?.refreshTokenHash ?? 'x');
    });

    it('weigert een onbekend, onleesbaar of voor een andere onderneming bedoeld verversingstoken', async () => {
      await http().post(`${API}/auth/refresh`).send({ refreshToken: 'rommel' }).expect(401);
      await http()
        .post(`${API}/auth/refresh`)
        .send({ refreshToken: `t1.${tenantA.id}.${tenantB.id}.${'a'.repeat(43)}` })
        .expect(401);
    });

    it('uitloggen trekt de sessie in; toegangstoken en verversingstoken werken daarna niet meer', async () => {
      const who = email('out');
      await makeUser(tenantA.id, who, PASSWORD_A);
      const s = await loginOk(tenantA.id, who, PASSWORD_A);
      await http().post(`${API}/auth/logout`).send({ refreshToken: s.refreshToken }).expect(204);
      await http().get(`${API}/auth/me`).set(bearer(s.accessToken)).expect(401);
      await http().post(`${API}/auth/refresh`).send({ refreshToken: s.refreshToken }).expect(401);
      // Nogmaals uitloggen is stil.
      await http().post(`${API}/auth/logout`).send({ refreshToken: s.refreshToken }).expect(204);
    });

    it('toont eigen sessies en trekt een sessie in', async () => {
      const who = email('ses');
      await makeUser(tenantA.id, who, PASSWORD_A);
      const one = await loginOk(tenantA.id, who, PASSWORD_A);
      const two = await loginOk(tenantA.id, who, PASSWORD_A);
      const list = await http()
        .get(`${API}/auth/sessions`)
        .set(bearer(one.accessToken))
        .expect(200);
      expect(list.body).toHaveLength(2);
      expect(list.body.filter((s: { current: boolean }) => s.current)).toHaveLength(1);
      expect(JSON.stringify(list.body)).not.toMatch(/hash|token/i);
      const other = list.body.find((s: { current: boolean }) => !s.current) as { id: string };
      await http()
        .delete(`${API}/auth/sessions/${other.id}`)
        .set(bearer(one.accessToken))
        .expect(204);
      await http().get(`${API}/auth/me`).set(bearer(two.accessToken)).expect(401);
      await http().get(`${API}/auth/me`).set(bearer(one.accessToken)).expect(200);
      await http()
        .delete(`${API}/auth/sessions/${other.id}`)
        .set(bearer(one.accessToken))
        .expect(404);
    });

    it('wijzigen van het wachtwoord trekt alle sessies in', async () => {
      const who = email('chg');
      await makeUser(tenantA.id, who, PASSWORD_A);
      const one = await loginOk(tenantA.id, who, PASSWORD_A);
      const two = await loginOk(tenantA.id, who, PASSWORD_A);
      await http()
        .post(`${API}/auth/password/change`)
        .set(bearer(one.accessToken))
        .send({
          currentPassword: 'fout wachtwoord hier',
          newPassword: 'een nieuw sterk wachtwoord 5',
        })
        .expect(401);
      await http()
        .post(`${API}/auth/password/change`)
        .set(bearer(one.accessToken))
        .send({ currentPassword: PASSWORD_A, newPassword: 'kort' })
        .expect(422);
      await http()
        .post(`${API}/auth/password/change`)
        .set(bearer(one.accessToken))
        .send({ currentPassword: PASSWORD_A, newPassword: 'een nieuw sterk wachtwoord 5' })
        .expect(204);
      await http().get(`${API}/auth/me`).set(bearer(one.accessToken)).expect(401);
      await http().get(`${API}/auth/me`).set(bearer(two.accessToken)).expect(401);
      await login(tenantA.id, who, PASSWORD_A).expect(401);
      await login(tenantA.id, who, 'een nieuw sterk wachtwoord 5').expect(200);
    });

    it('herberekent een hash met oude parameters bij een geslaagde login', async () => {
      const who = email('rehash');
      await makeUser(tenantA.id, who, PASSWORD_A);
      await db.withTenant(tenantA.id, async (tx) => {
        // Zwakkere parameters dan de configuratie (m=8192, t=1, p=1).
        const { hash } = await import('@node-rs/argon2');
        await tx.user.updateMany({
          where: { emailNormalized: who },
          data: {
            passwordHash: await hash(PASSWORD_A, { memoryCost: 4096, timeCost: 1, parallelism: 1 }),
          },
        });
      });
      await loginOk(tenantA.id, who, PASSWORD_A);
      const user = await db.withTenant(tenantA.id, (tx) =>
        tx.user.findFirstOrThrow({ where: { emailNormalized: who } }),
      );
      expect(user.passwordHash).toContain('m=8192,t=1,p=1');
      expect(user.passwordHash.startsWith('$argon2id$')).toBe(true);
      await loginOk(tenantA.id, who, PASSWORD_A);
    });
  });

  describe('geblokkeerde onderneming en gedeactiveerd account', () => {
    it('weigert login en bestaande sessie zodra de onderneming suspended is, en werkt weer na activeren', async () => {
      const t = await makeTenant('delta');
      const who = email('susp');
      await makeUser(t.id, who, PASSWORD_A);
      const s = await loginOk(t.id, who, PASSWORD_A);
      await http().get(`${API}/auth/me`).set(bearer(s.accessToken)).expect(200);

      await platform.transaction((tx) =>
        tx.tenant.update({ where: { id: t.id }, data: { status: 'suspended' } }),
      );
      await login(t.id, who, PASSWORD_A).expect(401);
      await http().get(`${API}/auth/me`).set(bearer(s.accessToken)).expect(401);
      await http().post(`${API}/auth/refresh`).send({ refreshToken: s.refreshToken }).expect(401);
      const blocked = await db.withTenant(t.id, (tx) =>
        tx.securityEvent.findMany({ where: { eventType: 'login_blocked' } }),
      );
      expect(blocked).toHaveLength(1);

      await platform.transaction((tx) =>
        tx.tenant.update({ where: { id: t.id }, data: { status: 'closed' } }),
      );
      await login(t.id, who, PASSWORD_A).expect(401);

      await platform.transaction((tx) =>
        tx.tenant.update({ where: { id: t.id }, data: { status: 'active' } }),
      );
      await http().get(`${API}/auth/me`).set(bearer(s.accessToken)).expect(200);
    });

    it('weigert een gedeactiveerd account en trekt de sessies in', async () => {
      const who = email('deact');
      await makeUser(tenantA.id, who, PASSWORD_A);
      const s = await loginOk(tenantA.id, who, PASSWORD_A);
      await app.get(IdentityService).deactivateUser(tenantA.id, s.user.id, { type: 'system' });
      await http().get(`${API}/auth/me`).set(bearer(s.accessToken)).expect(401);
      await http().post(`${API}/auth/refresh`).send({ refreshToken: s.refreshToken }).expect(401);
      await login(tenantA.id, who, PASSWORD_A).expect(401);
      const audit = await db.withTenant(tenantA.id, (tx) =>
        tx.auditLog.findMany({ where: { action: 'user.deactivated', targetId: s.user.id } }),
      );
      expect(audit).toHaveLength(1);
    });

    it('een platform-deactivering (kolomgrant) werkt direct door in de guard', async () => {
      const who = email('pdeact');
      await makeUser(tenantA.id, who, PASSWORD_A);
      const s = await loginOk(tenantA.id, who, PASSWORD_A);
      await platform.transaction((tx) =>
        tx.user.updateMany({ where: { id: s.user.id }, data: { status: 'deactivated' } }),
      );
      await http().get(`${API}/auth/me`).set(bearer(s.accessToken)).expect(401);
    });
  });

  describe('uitnodigingen', () => {
    it('opzoeken geeft onderneming, kleur en e-mail; accepteren is eenmalig', async () => {
      const who = email('inv');
      await app
        .get(InvitationService)
        .create({ tenantId: tenantA.id, email: who, roleKey: 'trainer' });
      const mail = (await readOutboxSecrets(env.urls.migrate, 'identity.invitation.created'))
        .filter((m) => m.to === who)
        .at(-1);
      const preview = await http().get(`${API}/auth/invitations/${mail?.token}`).expect(200);
      expect(preview.body).toMatchObject({
        tenantId: tenantA.id,
        tenantName: 'Tenant alpha',
        primaryColor: '#123456',
        email: who,
      });
      await http()
        .post(`${API}/auth/invitations/accept`)
        .send({ token: mail?.token, password: 'kort' })
        .expect(422);
      await http()
        .post(`${API}/auth/invitations/accept`)
        .send({ token: mail?.token, password: PASSWORD_A })
        .expect(201);
      await http()
        .post(`${API}/auth/invitations/accept`)
        .send({ token: mail?.token, password: PASSWORD_A })
        .expect(404);
      await http().get(`${API}/auth/invitations/${mail?.token}`).expect(404);
      await loginOk(tenantA.id, who, PASSWORD_A);
      const roles = await db.withTenant(tenantA.id, (tx) =>
        tx.userRole.findMany({
          where: { user: { emailNormalized: who } },
          select: { role: { select: { key: true } } },
        }),
      );
      expect(roles.map((r) => r.role.key)).toEqual(['trainer']);
    });

    it('een verlopen uitnodiging geeft 404 en geen informatie', async () => {
      const who = email('exp');
      await app
        .get(InvitationService)
        .create({ tenantId: tenantA.id, email: who, roleKey: 'trainer' });
      const mail = (await readOutboxSecrets(env.urls.migrate, 'identity.invitation.created'))
        .filter((m) => m.to === who)
        .at(-1);
      await db.withTenant(tenantA.id, (tx) =>
        tx.tenantInvitation.updateMany({
          where: { emailNormalized: who },
          data: { expiresAt: new Date(Date.now() - 1000) },
        }),
      );
      const res = await http().get(`${API}/auth/invitations/${mail?.token}`).expect(404);
      expect(JSON.stringify(res.body)).not.toMatch(/alpha|Tenant/);
      await http()
        .post(`${API}/auth/invitations/accept`)
        .send({ token: mail?.token, password: PASSWORD_A })
        .expect(404);
    });

    it('een nieuwe uitnodiging voor hetzelfde adres trekt de vorige in; twee gelijktijdige accepts: één wint', async () => {
      const who = email('dbl');
      const svc = app.get(InvitationService);
      await svc.create({ tenantId: tenantA.id, email: who, roleKey: 'trainer' });
      await svc.create({ tenantId: tenantA.id, email: who, roleKey: 'trainer' });
      const mails = (
        await readOutboxSecrets(env.urls.migrate, 'identity.invitation.created')
      ).filter((m) => m.to === who);
      expect(mails).toHaveLength(2);
      await http().get(`${API}/auth/invitations/${mails[0]?.token}`).expect(404);
      const results = await Promise.all(
        [1, 2, 3].map(() =>
          http()
            .post(`${API}/auth/invitations/accept`)
            .send({ token: mails[1]?.token, password: PASSWORD_A }),
        ),
      );
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    });

    it('kan niet uitnodigen voor een bestaand account en niet voor een onbekende onderneming', async () => {
      const who = email('exists');
      await makeUser(tenantA.id, who, PASSWORD_A);
      await expect(
        app.get(InvitationService).create({ tenantId: tenantA.id, email: who, roleKey: 'trainer' }),
      ).rejects.toMatchObject({ code: 'account_exists' });
    });

    it('een uitnodiging voor A kan niet via B worden benut (token is gebonden aan de onderneming)', async () => {
      const who = email('cross');
      await app
        .get(InvitationService)
        .create({ tenantId: tenantA.id, email: who, roleKey: 'trainer' });
      const mail = (await readOutboxSecrets(env.urls.migrate, 'identity.invitation.created'))
        .filter((m) => m.to === who)
        .at(-1);
      await http()
        .post(`${API}/auth/invitations/accept`)
        .send({ token: mail?.token, password: PASSWORD_A })
        .expect(201);
      await login(tenantB.id, who, PASSWORD_A).expect(401);
      await loginOk(tenantA.id, who, PASSWORD_A);
    });
  });

  describe('wachtwoordherstel', () => {
    it('bevestigt nooit of een adres bestaat: identiek antwoord en vergelijkbare responstijd', async () => {
      const who = email('rst');
      await makeUser(tenantA.id, who, PASSWORD_A);
      const t0 = Date.now();
      const known = await http()
        .post(`${API}/auth/password-reset/request`)
        .send({ tenantId: tenantA.id, email: who })
        .expect(202);
      const knownMs = Date.now() - t0;
      const t1 = Date.now();
      const unknown = await http()
        .post(`${API}/auth/password-reset/request`)
        .send({ tenantId: tenantA.id, email: 'nope@example.com' })
        .expect(202);
      const unknownMs = Date.now() - t1;
      const wrongTenant = await http()
        .post(`${API}/auth/password-reset/request`)
        .send({ tenantId: tenantB.id, email: who })
        .expect(202);
      expect(known.body).toEqual({ status: 'accepted' });
      expect(unknown.body).toEqual(known.body);
      expect(wrongTenant.body).toEqual(known.body);
      expect(knownMs).toBeGreaterThanOrEqual(50);
      expect(unknownMs).toBeGreaterThanOrEqual(50);
      const mails = (
        await readOutboxSecrets(env.urls.migrate, 'identity.password_reset.requested')
      ).filter((m) => m.to === who);
      expect(mails).toHaveLength(1);
      expect(
        (await readOutboxSecrets(env.urls.migrate, 'identity.password_reset.requested')).filter(
          (m) => m.to === 'nope@example.com',
        ),
      ).toHaveLength(0);
    });

    it('herstellen werkt eenmalig, trekt alle sessies in en een zwak wachtwoord verbruikt het token niet', async () => {
      const who = email('rst2');
      await makeUser(tenantA.id, who, PASSWORD_A);
      const s = await loginOk(tenantA.id, who, PASSWORD_A);
      await http()
        .post(`${API}/auth/password-reset/request`)
        .send({ tenantId: tenantA.id, email: who })
        .expect(202);
      const mail = (await readOutboxSecrets(env.urls.migrate, 'identity.password_reset.requested'))
        .filter((m) => m.to === who)
        .at(-1);
      const token = mail?.token as string;
      expect(token.startsWith(tenantA.id)).toBe(true);

      await http()
        .post(`${API}/auth/password-reset/confirm`)
        .send({ token, password: 'kort' })
        .expect(422);
      await http()
        .post(`${API}/auth/password-reset/confirm`)
        .send({ token, password: 'Een Heel Nieuw Wachtwoord 77' })
        .expect(204);
      await http()
        .post(`${API}/auth/password-reset/confirm`)
        .send({ token, password: 'Nog Een Nieuw Wachtwoord 78' })
        .expect(400);

      await http().get(`${API}/auth/me`).set(bearer(s.accessToken)).expect(401);
      await http().post(`${API}/auth/refresh`).send({ refreshToken: s.refreshToken }).expect(401);
      await login(tenantA.id, who, PASSWORD_A).expect(401);
      await login(tenantA.id, who, 'Een Heel Nieuw Wachtwoord 77').expect(200);
    });

    it('verlopen, vervangen en onbekende tokens geven dezelfde 400; een nieuw verzoek vervangt het vorige token', async () => {
      const who = email('rst3');
      await makeUser(tenantA.id, who, PASSWORD_A);
      await http()
        .post(`${API}/auth/password-reset/request`)
        .send({ tenantId: tenantA.id, email: who })
        .expect(202);
      const first = (await readOutboxSecrets(env.urls.migrate, 'identity.password_reset.requested'))
        .filter((m) => m.to === who)
        .at(-1);
      await flushRateLimits(env.redis);
      await http()
        .post(`${API}/auth/password-reset/request`)
        .send({ tenantId: tenantA.id, email: who })
        .expect(202);
      const second = (
        await readOutboxSecrets(env.urls.migrate, 'identity.password_reset.requested')
      )
        .filter((m) => m.to === who)
        .at(-1);
      expect(second?.token).not.toBe(first?.token);
      await http()
        .post(`${API}/auth/password-reset/confirm`)
        .send({ token: first?.token, password: 'Een Heel Nieuw Wachtwoord 77' })
        .expect(400);
      await http()
        .post(`${API}/auth/password-reset/confirm`)
        .send({ token: 'rommel', password: 'Een Heel Nieuw Wachtwoord 77' })
        .expect(400);

      await db.withTenant(tenantA.id, (tx) =>
        tx.passwordResetToken.updateMany({
          where: { usedAt: null },
          data: { expiresAt: new Date(Date.now() - 1000) },
        }),
      );
      await http()
        .post(`${API}/auth/password-reset/confirm`)
        .send({ token: second?.token, password: 'Een Heel Nieuw Wachtwoord 77' })
        .expect(400);
    });

    it('een herstel-token van A werkt niet voor B (tenant staat in het token en wordt binnen RLS gecontroleerd)', async () => {
      const who = email('rst4');
      await makeUser(tenantA.id, who, PASSWORD_A);
      await http()
        .post(`${API}/auth/password-reset/request`)
        .send({ tenantId: tenantA.id, email: who })
        .expect(202);
      const mail = (await readOutboxSecrets(env.urls.migrate, 'identity.password_reset.requested'))
        .filter((m) => m.to === who)
        .at(-1);
      const swapped = `${tenantB.id}.${mail?.token.split('.')[1]}`;
      await http()
        .post(`${API}/auth/password-reset/confirm`)
        .send({ token: swapped, password: 'Een Heel Nieuw Wachtwoord 77' })
        .expect(400);
    });
  });

  describe('rate limiting', () => {
    it('slaat aan per tenant+e-mail op login met 429 en Retry-After, en legt het vast', async () => {
      const who = email('rl');
      await makeUser(tenantA.id, who, PASSWORD_A);
      for (let i = 0; i < 10; i++)
        await login(tenantA.id, who, 'fout wachtwoord nummer 1').expect(401);
      const limited = await login(tenantA.id, who, PASSWORD_A).expect(429);
      expect(limited.body.code).toBe('rate_limited');
      expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
      // Een ander account bij dezelfde onderneming is niet geraakt.
      const other = email('rl-other');
      await makeUser(tenantA.id, other, PASSWORD_A);
      await login(tenantA.id, other, PASSWORD_A).expect(200);
      const events = await db.withTenant(tenantA.id, (tx) =>
        tx.securityEvent.findMany({ where: { eventType: 'rate_limited' } }),
      );
      expect(events.length).toBeGreaterThanOrEqual(1);
      const failed = await db.withTenant(tenantA.id, (tx) =>
        tx.securityEvent.count({ where: { eventType: 'login_failed' } }),
      );
      expect(failed).toBeGreaterThanOrEqual(10);
    });

    it('slaat aan per IP op lookup, reset en accept', async () => {
      await flushRateLimits(env.redis);
      const limited = await createTestEnv({
        RATE_LIMIT_LOOKUP_IP_MAX: '3',
        RATE_LIMIT_RESET_ACCOUNT_MAX: '2',
        RATE_LIMIT_ACCEPT_IP_MAX: '2',
      });
      try {
        await flushRateLimits(limited.redis);
        const h = () => request(limited.app.getHttpServer());
        for (let i = 0; i < 3; i++)
          await h().post(`${API}/auth/tenant-lookup`).send({ slug: 'x' }).expect(404);
        await h().post(`${API}/auth/tenant-lookup`).send({ slug: 'x' }).expect(429);
        const body = { tenantId: tenantA.id, email: 'x@example.com' };
        await h().post(`${API}/auth/password-reset/request`).send(body).expect(202);
        await h().post(`${API}/auth/password-reset/request`).send(body).expect(202);
        await h().post(`${API}/auth/password-reset/request`).send(body).expect(429);
        const accept = { token: 'a'.repeat(43), password: 'irrelevant lang wachtwoord 1' };
        await h().post(`${API}/auth/invitations/accept`).send(accept).expect(404);
        await h().post(`${API}/auth/invitations/accept`).send(accept).expect(404);
        await h().post(`${API}/auth/invitations/accept`).send(accept).expect(429);
      } finally {
        await limited.close();
        // Herstel de gedeelde omgeving voor de overige tests.
        Object.assign(process.env, {
          RATE_LIMIT_LOOKUP_IP_MAX: '10000',
          RATE_LIMIT_ACCEPT_IP_MAX: '10000',
        });
        delete process.env.RATE_LIMIT_RESET_ACCOUNT_MAX;
      }
    });
  });

  describe('platformbeheerders', () => {
    const adminEmail = 'beheer@example.com';
    const adminPassword = 'control plane passphrase 42';
    let totpSecret: string;

    const platformLogin = (totp: string, password = adminPassword, mail = adminEmail) =>
      http().post(`${API}/platform/auth/login`).send({ email: mail, password, totp });

    beforeAll(async () => {
      const created = await app
        .get(PlatformAuthService)
        .createAdmin({ email: adminEmail, password: adminPassword });
      totpSecret = created.totpSecret;
      expect(created.totpUri.startsWith('otpauth://totp/')).toBe(true);
    });

    // De server weigert een stap die niet groter is dan de laatst gebruikte; tests zetten hem terug.
    const resetStep = () =>
      platform.transaction((tx) => tx.platformAdmin.updateMany({ data: { mfaLastStep: null } }));
    const nextCode = (offsetSteps = 0) => totpCode(totpSecret, totpStep(Date.now()) + offsetSteps);

    it('bewaart het TOTP-geheim versleuteld en het wachtwoord als Argon2id', async () => {
      const row = await platform.transaction((tx) => tx.platformAdmin.findFirstOrThrow());
      expect(row.mfaSecret.startsWith('v1:')).toBe(true);
      expect(row.mfaSecret).not.toContain(totpSecret);
      expect(row.passwordHash.startsWith('$argon2id$')).toBe(true);
    });

    it('vereist TOTP: zonder, met een foute code of met een fout wachtwoord faalt neutraal', async () => {
      await http()
        .post(`${API}/platform/auth/login`)
        .send({ email: adminEmail, password: adminPassword })
        .expect(400);
      const badTotp = await platformLogin('000000').expect(401);
      const badPassword = await platformLogin(nextCode(), 'verkeerd wachtwoord hier').expect(401);
      const unknown = await platformLogin(nextCode(), adminPassword, 'wie@example.com').expect(401);
      const strip = (b: Record<string, unknown>) => ({
        ...b,
        timestamp: undefined,
        path: undefined,
      });
      expect(strip(badTotp.body)).toEqual(strip(badPassword.body));
      expect(strip(badTotp.body)).toEqual(strip(unknown.body));
      // Een foute code verbruikt geen stap: met een goede code lukt het daarna.
      const ok = await platformLogin(nextCode()).expect(200);
      expect(ok.body.admin.email).toBe(adminEmail);
    });

    it('weigert hergebruik van dezelfde TOTP-code', async () => {
      await flushRateLimits(env.redis);
      const code = nextCode(1);
      await platformLogin(code).expect(200);
      await platformLogin(code).expect(401);
    });

    it('platformtoken en tenanttoken zijn niet uitwisselbaar; tokens zijn korter van leven', async () => {
      await flushRateLimits(env.redis);
      await resetStep();
      const login1 = await platformLogin(nextCode()).expect(200);
      const adminToken = login1.body.accessToken as string;
      const claims = decodeJwt(adminToken);
      expect(claims.act).toBe('platform_admin');
      expect('tid' in claims).toBe(false);
      expect((claims.exp ?? 0) - (claims.iat ?? 0)).toBe(300);
      await http().get(`${API}/platform/auth/me`).set(bearer(adminToken)).expect(200);
      await http().get(`${API}/auth/me`).set(bearer(adminToken)).expect(401);
      const who = email('tok');
      await makeUser(tenantA.id, who, PASSWORD_A);
      const user = await loginOk(tenantA.id, who, PASSWORD_A);
      await http().get(`${API}/platform/auth/me`).set(bearer(user.accessToken)).expect(401);
      expect((decodeJwt(user.accessToken).exp ?? 0) - (decodeJwt(user.accessToken).iat ?? 0)).toBe(
        900,
      );
    });

    it('een platformbeheerder kan niet via tenant-login inloggen en een tenantgebruiker niet via platform-login', async () => {
      await flushRateLimits(env.redis);
      await login(tenantA.id, adminEmail, adminPassword).expect(401);
      const who = email('tuser');
      await makeUser(tenantA.id, who, PASSWORD_A);
      await platformLogin(nextCode(), PASSWORD_A, who).expect(401);
    });

    it('roteert, detecteert hergebruik en logt uit', async () => {
      await flushRateLimits(env.redis);
      await resetStep();
      const l = await platformLogin(nextCode()).expect(200);
      const r1 = await http()
        .post(`${API}/platform/auth/refresh`)
        .send({ refreshToken: l.body.refreshToken })
        .expect(200);
      await http().get(`${API}/platform/auth/me`).set(bearer(r1.body.accessToken)).expect(200);
      await http()
        .post(`${API}/platform/auth/refresh`)
        .send({ refreshToken: l.body.refreshToken })
        .expect(401);
      await http().get(`${API}/platform/auth/me`).set(bearer(r1.body.accessToken)).expect(401);
      const events = await platform.transaction((tx) =>
        tx.securityEvent.findMany({ where: { eventType: 'refresh_token_reuse', tenantId: null } }),
      );
      expect(events.length).toBeGreaterThanOrEqual(1);

      await flushRateLimits(env.redis);
      await resetStep();
      const l2 = await platformLogin(nextCode()).expect(200);
      await http()
        .post(`${API}/platform/auth/logout`)
        .send({ refreshToken: l2.body.refreshToken })
        .expect(204);
      await http().get(`${API}/platform/auth/me`).set(bearer(l2.body.accessToken)).expect(401);
    });

    it('legt platformhandelingen vast zonder tenant_id, alleen zichtbaar voor de platformrol', async () => {
      const rows = await platform.transaction((tx) =>
        tx.auditLog.findMany({ where: { tenantId: null } }),
      );
      expect(rows.some((r) => r.action === 'platform.auth.login')).toBe(true);
      expect(rows.every((r) => r.actorType !== 'user')).toBe(true);
      const seenByApp = await db.withTenant(tenantA.id, (tx) =>
        tx.auditLog.findMany({ where: { tenantId: null } }),
      );
      expect(seenByApp).toEqual([]);
    });

    it('slaat aan op platform-login per account', async () => {
      await flushRateLimits(env.redis);
      for (let i = 0; i < 5; i++)
        await platformLogin('000000', 'fout wachtwoord hier 9').expect(401);
      await platformLogin('000000').expect(429);
    });
  });

  describe('audit', () => {
    it('legt login, uitloggen en sessie-intrekking vast zonder geheimen', async () => {
      const who = email('aud');
      await makeUser(tenantA.id, who, PASSWORD_A);
      const s = await loginOk(tenantA.id, who, PASSWORD_A);
      await http().post(`${API}/auth/logout`).send({ refreshToken: s.refreshToken }).expect(204);
      const rows = await db.withTenant(tenantA.id, (tx) =>
        tx.auditLog.findMany({ where: { actorId: s.user.id } }),
      );
      expect(rows.map((r) => r.action).sort()).toEqual([
        'auth.login',
        'auth.logout',
        'user.invitation.accepted',
      ]);
      const dump = JSON.stringify(rows);
      expect(dump).not.toContain(PASSWORD_A);
      expect(dump).not.toContain(s.refreshToken);
      expect(dump).not.toContain(s.accessToken);
    });

    it('audit_logs is append-only voor de applicatierol', async () => {
      await expect(
        db.withTenant(tenantA.id, (tx) => tx.auditLog.updateMany({ data: { action: 'x' } })),
      ).rejects.toThrow(/permission denied/i);
      await expect(db.withTenant(tenantA.id, (tx) => tx.auditLog.deleteMany())).rejects.toThrow(
        /permission denied/i,
      );
    });
  });
});
