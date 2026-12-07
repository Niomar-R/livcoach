import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createWorkerDatabase } from '@livcoach/database';
import { CONSENT_DEFINITIONS, REQUIRED_CONSENT_TYPES } from '@livcoach/domain';
import { CrmPrivacyService } from '../../src/modules/crm/application/crm-privacy.service.js';
import {
  EICAR,
  type FileWorkers,
  ensureBucket,
  eventually,
  objectExists,
  pdfBytes,
  putToSignedUrl,
  queryAs,
  startFileWorkers,
  testS3,
} from './files-world.js';
import {
  createTestEnv,
  flushRateLimits,
  platformAdminLogin,
  readOutboxSecrets,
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
  PASSWORD,
  provisionTenant,
  uniqueEmail,
  type Account,
  type ClientWithAccount,
  type Tenant,
} from './world.js';

type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

// Echte PostgreSQL, Redis, SeaweedFS en ClamAV; de scanworkers draaien mee. Alles via de echte endpoints.
describe('CRM: klantdossiers, intake, documenten, toestemmingen en uitnodiging (P2.2)', () => {
  let env: TestEnv;
  let app: INestApplication;
  let workers: FileWorkers;
  let a: Tenant;
  let b: Tenant;
  let trainerA: Account;
  let trainerB: Account;
  let c1: ClientWithAccount; // klant met account in A
  let c2: ClientWithAccount; // tweede klant met account in A
  const s3 = testS3();

  const get = (path: string, who: Account) =>
    http(app).get(`${API}${path}`).set(bearer(who.accessToken));
  const post = (path: string, who: Account, body?: Body) =>
    http(app)
      .post(`${API}${path}`)
      .set(bearer(who.accessToken))
      .send(body ?? {});
  const put = (path: string, who: Account, body: Body) =>
    http(app).put(`${API}${path}`).set(bearer(who.accessToken)).send(body);
  const patch = (path: string, who: Account, body: Body) =>
    http(app).patch(`${API}${path}`).set(bearer(who.accessToken)).send(body);
  const del = (path: string, who: Account) =>
    http(app).delete(`${API}${path}`).set(bearer(who.accessToken));

  const newClient = async (who: Account, label: string, extra: Body = {}): Promise<string> =>
    (
      (
        await post('/crm/clients', who, {
          firstName: label,
          lastName: 'Test',
          email: uniqueEmail(label),
          ...extra,
        }).expect(201)
      ).body as Body
    ).id as string;

  const auditActions = async (tenantId: string, action: string) =>
    queryAs<{ metadata: Body; actor_id: string }>(
      env,
      tenantId,
      `SELECT metadata, actor_id FROM audit_logs WHERE action = $1 ORDER BY occurred_at`,
      [action],
    );

  async function publishedForm(
    who: Account,
    name = 'Intake',
  ): Promise<{ formId: string; versionId: string }> {
    const form = (await post('/crm/intake-forms', who, { name }).expect(201)).body as Body;
    const versionId = form.versions[0].id as string;
    await put(`/crm/intake-forms/${form.id}/versions/${versionId}/questions`, who, {
      questions: [
        {
          questionKey: 'goal',
          questionText: 'Wat is je doel?',
          answerType: 'text',
          required: true,
        },
        {
          questionKey: 'injuries',
          questionText: 'Blessures?',
          answerType: 'multi_choice',
          options: ['knie', 'rug', 'geen'],
        },
        { questionKey: 'smoker', questionText: 'Rookt u?', answerType: 'boolean' },
      ],
    }).expect(200);
    await post(`/crm/intake-forms/${form.id}/versions/${versionId}/publish`, who).expect(200);
    return { formId: form.id as string, versionId };
  }

  async function uploadClientDocument(
    who: Account,
    clientId: string,
    content: Buffer,
    over: Body = {},
  ) {
    const reg = await post(`/crm/clients/${clientId}/documents`, who, {
      title: 'Meetrapport',
      filename: 'rapport.pdf',
      contentType: 'application/pdf',
      sizeBytes: content.length,
      ...over,
    }).expect(201);
    const body = reg.body as {
      documentId: string;
      fileId: string;
      upload: { url: string; headers: Record<string, string> };
    };
    const put_ = await putToSignedUrl(body.upload, content);
    expect(put_.ok).toBe(true);
    await post(`/crm/clients/${clientId}/documents/${body.documentId}/complete`, who).expect(200);
    return body;
  }
  const settled = (who: Account, clientId: string, documentId: string) =>
    eventually(async () => {
      const list = (await get(`/crm/clients/${clientId}/documents`, who).expect(200))
        .body as Body[];
      const doc = list.find((d) => d.id === documentId);
      return doc && ['available', 'rejected'].includes(doc.file.status as string) ? doc : undefined;
    }, `scan van document ${documentId}`);

  beforeAll(async () => {
    env = await createTestEnv();
    app = env.app;
    await ensureBucket(s3);
    const admin = await platformAdminLogin(app);
    const planId = await createPlan(app, admin.token);
    a = await provisionTenant(env, admin.token, planId, 'crm-a');
    b = await provisionTenant(env, admin.token, planId, 'crm-b');
    trainerA = await inviteStaff(env, a, 'trainer-a', 'trainer');
    trainerB = await inviteStaff(env, b, 'trainer-b', 'trainer');
    c1 = await createClientWithAccount(env, a, trainerA.accessToken, 'klant-een');
    c2 = await createClientWithAccount(env, a, trainerA.accessToken, 'klant-twee');
    workers = await startFileWorkers(env);
  });
  afterAll(async () => {
    await workers?.stop();
    await env?.close();
  });
  beforeEach(async () => flushRateLimits(env.redis));

  describe('dossier, status en zoeken (CL-01, CL-02)', () => {
    it('maakt een dossier zonder account; hetzelfde genormaliseerde e-mailadres wordt geweigerd, bij een andere onderneming mag het', async () => {
      const email = uniqueEmail('dubbel');
      const first = await post('/crm/clients', trainerA, {
        firstName: 'Anna',
        lastName: 'Jansen',
        email: email.toUpperCase(),
        status: 'active',
        profile: { dateOfBirth: '1990-04-23', sex: 'female', heightCm: 171.5, country: 'NL' },
      }).expect(201);
      expect(first.body).toMatchObject({
        firstName: 'Anna',
        hasAccount: false,
        status: 'active',
        profile: { heightCm: 171.5, dateOfBirth: '1990-04-23' },
      });
      const dup = await post('/crm/clients', trainerA, {
        firstName: 'X',
        lastName: 'Y',
        email,
      }).expect(409);
      expect(dup.body.code).toBe('client_email_taken');
      await post('/crm/clients', trainerB, { firstName: 'Anna', lastName: 'Jansen', email }).expect(
        201,
      );
    });

    it('een Idempotency-Key maakt precies één dossier', async () => {
      const key = randomUUID();
      const body = { firstName: 'Idem', lastName: 'Potent', email: uniqueEmail('idem') };
      const r1 = await http(app)
        .post(`${API}/crm/clients`)
        .set(bearer(trainerA.accessToken))
        .set('Idempotency-Key', key)
        .send(body)
        .expect(201);
      const r2 = await http(app)
        .post(`${API}/crm/clients`)
        .set(bearer(trainerA.accessToken))
        .set('Idempotency-Key', key)
        .send(body)
        .expect(201);
      expect(r2.body.id).toBe(r1.body.id);
    });

    it('elke statuswijziging staat met tijdstip en gebruiker in de statusgeschiedenis; een gelijke status voegt niets toe', async () => {
      const id = await newClient(trainerA, 'status');
      await post(`/crm/clients/${id}/status`, trainerA, { status: 'active' }).expect(200);
      await post(`/crm/clients/${id}/status`, trainerA, { status: 'active' }).expect(200);
      await post(`/crm/clients/${id}/status`, a.owner, { status: 'ended' }).expect(200);
      await post(`/crm/clients/${id}/status`, trainerA, { status: 'bogus' }).expect(400);
      const history = (await get(`/crm/clients/${id}/status-history`, trainerA).expect(200))
        .body as Body[];
      expect(history.map((h) => [h.fromStatus, h.toStatus, h.changedBy])).toEqual([
        [null, 'prospect', trainerA.id],
        ['prospect', 'active', trainerA.id],
        ['active', 'ended', a.owner.id],
      ]);
      expect(history.every((h) => !Number.isNaN(Date.parse(h.changedAt as string)))).toBe(true);
    });

    it('gelijktijdige statuswijzigingen laten een sluitende keten achter (invariant, geen timingaanname)', async () => {
      const id = await newClient(trainerA, 'race');
      const statuses = ['active', 'paused', 'ended', 'active', 'paused', 'prospect'];
      const results = await Promise.all(
        statuses.map((status) => post(`/crm/clients/${id}/status`, trainerA, { status })),
      );
      for (const r of results) expect([200, 409]).toContain(r.status);
      const history = (await get(`/crm/clients/${id}/status-history`, trainerA).expect(200))
        .body as Body[];
      const final = (await get(`/crm/clients/${id}`, trainerA).expect(200)).body as Body;
      expect(history[0]).toMatchObject({ fromStatus: null, toStatus: 'prospect' });
      for (let i = 1; i < history.length; i += 1)
        expect(history[i]?.fromStatus).toBe(history[i - 1]?.toStatus);
      expect(history.at(-1)?.toStatus).toBe(final.status);
    });

    it('wijzigen, archiveren en herstellen; een gearchiveerd dossier is niet te wijzigen en staat niet in de standaardlijst', async () => {
      const id = await newClient(trainerA, 'arch');
      const upd = await patch(`/crm/clients/${id}`, trainerA, {
        phone: '0612345678',
        lastName: 'Nieuw',
      }).expect(200);
      expect(upd.body).toMatchObject({ phone: '0612345678', lastName: 'Nieuw' });
      await patch(`/crm/clients/${id}`, trainerA, { email: 'niet-geldig' }).expect(400);
      await post(`/crm/clients/${id}/archive`, trainerA).expect(200);
      const blocked = await patch(`/crm/clients/${id}`, trainerA, { phone: '0698765432' }).expect(
        409,
      );
      expect(blocked.body.code).toBe('client_archived');
      await post(`/crm/clients/${id}/notes`, trainerA, { body: 'x' }).expect(409);
      const active = (await get('/crm/clients?limit=100', trainerA).expect(200)).body as Body;
      expect(active.items.map((c: Body) => c.id)).not.toContain(id);
      const archived = (await get('/crm/clients?archived=true', trainerA).expect(200)).body as Body;
      expect(archived.items.map((c: Body) => c.id)).toContain(id);
      await post(`/crm/clients/${id}/restore`, trainerA).expect(200);
      await patch(`/crm/clients/${id}`, trainerA, { phone: '0698765432' }).expect(200);
    });

    it('zoekt op naam (hoofdletterongevoelig, meerdere woorden), filtert op status en pagineert met een cursor', async () => {
      const tag = randomUUID().slice(0, 6);
      for (const [first, last, status] of [
        ['Mira', `Zoek${tag}`, 'active'],
        ['Mina', `Zoek${tag}`, 'paused'],
        ['Piet', `Zoek${tag}`, 'active'],
      ]) {
        await newClient(trainerA, first as string, { lastName: last, status });
      }
      const q = (qs: string) =>
        get(`/crm/clients?${qs}`, trainerA)
          .expect(200)
          .then((r) => (r.body as Body).items as Body[]);
      expect((await q(`q=ZOEK${tag.toUpperCase()}`)).length).toBe(3);
      expect((await q(`q=mira+zoek${tag}`)).map((c) => c.firstName)).toEqual(['Mira']);
      expect((await q(`q=zoek${tag}&status=paused`)).map((c) => c.firstName)).toEqual(['Mina']);
      const page1 = (
        await get(`/crm/clients?q=zoek${tag}&limit=2&includeTotal=true`, trainerA).expect(200)
      ).body as Body;
      expect(page1.items.length).toBe(2);
      expect(page1.total).toBe(3);
      const page2 = (
        await get(`/crm/clients?q=zoek${tag}&limit=2&cursor=${page1.nextCursor}`, trainerA).expect(
          200,
        )
      ).body as Body;
      expect(page2.items.length).toBe(1);
      expect(page2.nextCursor).toBeNull();
      await get('/crm/clients?limit=1000', trainerA).expect(400);
    });
  });

  describe('autorisatie: lagen 3, 4 en 5', () => {
    it('een klant heeft geen enkel personeelsrecht: elk personeelsendpoint is 403, ook op het eigen dossier', async () => {
      const own = c1.clientId;
      for (const [method, path] of [
        ['get', '/crm/clients'],
        ['get', `/crm/clients/${own}`],
        ['get', `/crm/clients/${own}/notes`],
        ['get', `/crm/clients/${own}/intakes`],
        ['get', `/crm/clients/${own}/documents`],
        ['get', `/crm/clients/${own}/consents`],
        ['get', `/crm/clients/${own}/status-history`],
        ['get', `/crm/clients/${own}/preferences`],
        ['get', `/crm/clients/${own}/invitations`],
        ['get', '/crm/intake-forms'],
        ['post', '/crm/clients'],
      ] as const) {
        const res = await http(app)
          [method](`${API}${path}`)
          .set(bearer(c1.account.accessToken))
          .send({});
        expect([method, path, res.status]).toEqual([method, path, 403]);
        expect(res.body.code).toBe('permission_denied');
      }
    });

    it('een trainer zonder één recht krijgt 403 op precies dat endpoint (rechtvolgorde: module aan, recht ontbreekt)', async () => {
      const limited = await inviteStaff(env, a, 'trainer-beperkt', 'trainer');
      const id = await newClient(limited, 'beperkt');
      await get(`/crm/clients/${id}/notes`, limited).expect(200);
      // Haalt het recht tijdelijk uit de systeemrol trainer van A (alleen in deze test, daarna hersteld).
      const owner = new pg.Client({ connectionString: env.urls.migrate });
      await owner.connect();
      const flush = async () => {
        const keys = await env.redis.keys(`*perm:${a.id}:*`);
        if (keys.length) await env.redis.del(...keys);
      };
      const where = `tenant_id = $1 AND permission_id = (SELECT id FROM permissions WHERE code = 'crm.notes.read')
                     AND role_id = (SELECT id FROM roles WHERE tenant_id = $1 AND key = 'trainer')`;
      let removed: { id: string; permission_id: string; role_id: string }[] = [];
      try {
        await owner.query('ALTER TABLE role_permissions NO FORCE ROW LEVEL SECURITY');
        removed = (
          await owner.query(
            `DELETE FROM role_permissions WHERE ${where} RETURNING id, permission_id, role_id`,
            [a.id],
          )
        ).rows;
        expect(removed).toHaveLength(1);
        await flush();
        const denied = await get(`/crm/clients/${id}/notes`, limited).expect(403);
        expect(denied.body.code).toBe('permission_denied');
        await get(`/crm/clients/${id}`, limited).expect(200);
        const events = await queryAs<{ metadata: Body }>(
          env,
          a.id,
          `SELECT metadata FROM security_events WHERE event_type = 'permission_denied' ORDER BY occurred_at DESC LIMIT 1`,
        );
        expect(JSON.stringify(events[0]?.metadata)).toContain('crm.notes.read');
      } finally {
        for (const r of removed) {
          await owner.query(
            'INSERT INTO role_permissions (id, tenant_id, role_id, permission_id) VALUES ($1, $2, $3, $4)',
            [r.id, a.id, r.role_id, r.permission_id],
          );
        }
        await owner.query('ALTER TABLE role_permissions FORCE ROW LEVEL SECURITY');
        await owner.end();
        await flush();
      }
      await get(`/crm/clients/${id}/notes`, limited).expect(200);
    });

    it('personeel zonder eigen dossier krijgt 404 op /crm/me; de klant ziet alleen het eigen dossier', async () => {
      await get('/crm/me', a.owner).expect(404);
      await get('/crm/me', trainerA).expect(403);
      const mine = (await get('/crm/me', c1.account).expect(200)).body as Body;
      expect(mine).toMatchObject({ id: c1.clientId, firstName: 'klant-een' });
      expect(Object.keys(mine).sort()).toEqual([
        'email',
        'firstName',
        'goals',
        'id',
        'intakeAvailable',
        'lastName',
        'phone',
        'profile',
      ]);
      const other = (await get('/crm/me', c2.account).expect(200)).body as Body;
      expect(other.id).toBe(c2.clientId);
    });
  });

  describe('notities nooit voor de klant (CL-04)', () => {
    it('geen enkele klantroute bevat een notitie; de klant heeft geen toegang tot de notitieroute', async () => {
      const secret = `GEHEIME-NOTITIE-${randomUUID()}`;
      await post(`/crm/clients/${c1.clientId}/notes`, trainerA, { body: secret }).expect(201);
      await patch(`/crm/clients/${c1.clientId}`, trainerA, { intakeOpenForClient: true }).expect(
        200,
      );
      await post(`/crm/clients/${c1.clientId}/goals`, trainerA, {
        description: 'Tien kilometer rennen',
        targetDate: '2027-06-01',
      }).expect(201);
      const seen = JSON.stringify(
        await Promise.all(
          ['/crm/me', '/crm/me/intakes', '/crm/me/documents', '/crm/me/consents'].map(
            async (p) => (await get(p, c1.account).expect(200)).body,
          ),
        ),
      );
      expect(seen).not.toContain(secret);
      expect(seen).toContain('Tien kilometer rennen');
      await get(`/crm/clients/${c1.clientId}/notes`, c1.account).expect(403);
      await patch(`/crm/clients/${c1.clientId}/notes/${randomUUID()}`, c1.account, {
        body: 'x',
      }).expect(403);
      const notes = (await get(`/crm/clients/${c1.clientId}/notes`, trainerA).expect(200))
        .body as Body[];
      expect(notes.some((n) => n.body === secret)).toBe(true);
      // Het lezen en wijzigen van notities staat in het auditlog, zonder de inhoud.
      const viewed = await auditActions(a.id, 'crm.notes.viewed');
      expect(viewed.length).toBeGreaterThan(0);
      const everything = JSON.stringify(
        await queryAs(env, a.id, 'SELECT metadata FROM audit_logs'),
      );
      expect(everything).not.toContain(secret);
    });

    it('doelen, voorkeuren en profiel: trainer wijzigt, klant ziet doelen en profiel maar nooit voorkeuren', async () => {
      const id = c2.clientId;
      const goal = (
        await post(`/crm/clients/${id}/goals`, trainerA, { description: 'Afvallen' }).expect(201)
      ).body as Body;
      await patch(`/crm/clients/${id}/goals/${goal.id}`, trainerA, { status: 'achieved' }).expect(
        200,
      );
      await put(`/crm/clients/${id}/preferences/voorkeur_dag`, trainerA, {
        value: 'ochtend',
      }).expect(200);
      await put(`/crm/clients/${id}/preferences/Ongeldig-Sleutel`, trainerA, { value: 'x' }).expect(
        400,
      );
      expect(
        ((await get(`/crm/clients/${id}/preferences`, trainerA).expect(200)).body as Body[]).map(
          (p) => p.key,
        ),
      ).toEqual(['voorkeur_dag']);
      await put(`/crm/clients/${id}/profile`, trainerA, {
        sex: 'male',
        heightCm: 180,
        dateOfBirth: '1985-01-02',
      }).expect(200);
      await put(`/crm/clients/${id}/profile`, trainerA, { heightCm: 20 }).expect(400);
      const mine = (await get('/crm/me', c2.account).expect(200)).body as Body;
      expect(mine.goals).toMatchObject([{ description: 'Afvallen', status: 'achieved' }]);
      expect(mine.profile).toMatchObject({ sex: 'male', heightCm: 180 });
      expect(JSON.stringify(mine)).not.toContain('ochtend');
      await del(`/crm/clients/${id}/preferences/voorkeur_dag`, trainerA).expect(204);
      await del(`/crm/clients/${id}/preferences/voorkeur_dag`, trainerA).expect(404);
    });
  });

  describe('intake (IN-01 t/m IN-05)', () => {
    it('sjabloon, versies en een volledige klantintake; ingediende intake wijzigt niet meer; herintake bewaart de eerste', async () => {
      const { formId, versionId } = await publishedForm(trainerA);
      // Een gepubliceerde versie is onveranderlijk.
      await put(`/crm/intake-forms/${formId}/versions/${versionId}/questions`, trainerA, {
        questions: [{ questionKey: 'x', questionText: 'x', answerType: 'text' }],
      }).expect(409);
      await put(`/crm/intake-forms/${formId}/versions/${randomUUID()}/questions`, trainerA, {
        questions: [],
      }).expect(404);
      const concept = (await post(`/crm/intake-forms/${formId}/versions`, trainerA).expect(201))
        .body as Body;
      expect(concept.versions.map((v: Body) => [v.versionNo, v.status])).toEqual([
        [1, 'published'],
        [2, 'draft'],
      ]);
      await post(`/crm/intake-forms/${formId}/versions`, trainerA).expect(409);
      const draftId = concept.versions[1].id as string;
      expect(concept.versions[1].questions).toHaveLength(3);
      await post(`/crm/clients/${c1.clientId}/intakes`, trainerA, {
        formVersionId: draftId,
      }).expect(422);

      const intake = (
        await post(`/crm/clients/${c1.clientId}/intakes`, trainerA, {
          formVersionId: versionId,
        }).expect(201)
      ).body as Body;
      // De klant mag invullen: de trainer heeft de intake geopend (hierboven).
      expect(
        ((await get('/crm/me/intakes', c1.account).expect(200)).body as Body[]).map((i) => i.id),
      ).toContain(intake.id);
      await put(`/crm/me/intakes/${intake.id}/answers`, c1.account, {
        answers: [{ questionKey: 'smoker', value: 'ja' }],
      }).expect(422);
      await put(`/crm/me/intakes/${intake.id}/answers`, c1.account, {
        answers: [{ questionKey: 'injuries', value: ['knie', 'onbekend'] }],
      }).expect(422);
      await put(`/crm/me/intakes/${intake.id}/answers`, c1.account, {
        answers: [{ questionKey: 'onbekend', value: 'x' }],
      }).expect(422);
      await put(`/crm/me/intakes/${intake.id}/answers`, c1.account, {
        answers: [
          { questionKey: 'injuries', value: ['knie', 'rug'] },
          { questionKey: 'smoker', value: false },
        ],
      }).expect(200);
      const missing = await post(`/crm/me/intakes/${intake.id}/submit`, c1.account).expect(422);
      expect(missing.body.code).toBe('required_answers_missing');
      await put(`/crm/clients/${c1.clientId}/intakes/${intake.id}/answers`, trainerA, {
        answers: [{ questionKey: 'goal', value: 'Sterker worden' }],
      }).expect(200);
      await post(`/crm/me/intakes/${intake.id}/submit`, c1.account).expect(200);
      const locked = await put(`/crm/me/intakes/${intake.id}/answers`, c1.account, {
        answers: [{ questionKey: 'goal', value: 'Wijziging' }],
      }).expect(409);
      expect(locked.body.code).toBe('intake_not_editable');
      await put(`/crm/clients/${c1.clientId}/intakes/${intake.id}/answers`, trainerA, {
        answers: [{ questionKey: 'goal', value: 'Wijziging' }],
      }).expect(409);
      await post(`/crm/clients/${c1.clientId}/intakes/${intake.id}/complete`, trainerA).expect(200);

      // Herintake op een nieuwe versie: de eerste intake blijft zoals hij was (vraagtekst en antwoord).
      await put(`/crm/intake-forms/${formId}/versions/${draftId}/questions`, trainerA, {
        questions: [
          {
            questionKey: 'goal',
            questionText: 'Nieuwe formulering',
            answerType: 'text',
            required: true,
          },
        ],
      }).expect(200);
      await post(`/crm/intake-forms/${formId}/versions/${draftId}/publish`, trainerA).expect(200);
      const second = (
        await post(`/crm/clients/${c1.clientId}/intakes`, trainerA, {
          formVersionId: draftId,
        }).expect(201)
      ).body as Body;
      await put(`/crm/clients/${c1.clientId}/intakes/${second.id}/answers`, trainerA, {
        answers: [{ questionKey: 'goal', value: 'Marathon' }],
      }).expect(200);
      const first = (
        await get(`/crm/clients/${c1.clientId}/intakes/${intake.id}`, trainerA).expect(200)
      ).body as Body;
      expect(first.status).toBe('completed');
      expect(first.answers.find((x: Body) => x.questionKey === 'goal')).toMatchObject({
        questionText: 'Wat is je doel?',
        value: 'Sterker worden',
      });
      expect(first.answers.find((x: Body) => x.questionKey === 'injuries').value).toEqual([
        'knie',
        'rug',
      ]);
      const list = (await get(`/crm/clients/${c1.clientId}/intakes`, trainerA).expect(200))
        .body as Body[];
      expect(list.map((i) => i.id).sort()).toEqual([intake.id, second.id].sort());
      // Antwoorden inzien wordt vastgelegd (IN-05), door personeel en door de klant zelf, zonder inhoud.
      const viewed = await auditActions(a.id, 'crm.intake.viewed');
      expect(
        viewed.some((v) => v.metadata.intakeId === intake.id && v.metadata.self === false),
      ).toBe(true);
      await get(`/crm/me/intakes/${intake.id}`, c1.account).expect(200);
      expect(
        (await auditActions(a.id, 'crm.intake.viewed')).some((v) => v.metadata.self === true),
      ).toBe(true);
      expect(
        JSON.stringify(await queryAs(env, a.id, 'SELECT metadata FROM audit_logs')),
      ).not.toContain('Sterker worden');
    });

    it('een klant ziet alleen de eigen intake en alleen als de trainer die heeft opengezet (IN-04)', async () => {
      const { versionId } = await publishedForm(trainerA, 'Tweede');
      const intake = (
        await post(`/crm/clients/${c2.clientId}/intakes`, trainerA, {
          formVersionId: versionId,
        }).expect(201)
      ).body as Body;
      expect(c2.account).toBeDefined();
      expect((await get('/crm/me/intakes', c2.account).expect(200)).body).toEqual([]);
      await get(`/crm/me/intakes/${intake.id}`, c2.account).expect(404);
      await put(`/crm/me/intakes/${intake.id}/answers`, c2.account, { answers: [] }).expect(404);
      await patch(`/crm/clients/${c2.clientId}`, trainerA, { intakeOpenForClient: true }).expect(
        200,
      );
      await get(`/crm/me/intakes/${intake.id}`, c2.account).expect(200);
      // De intake van een andere klant is via /me nooit bereikbaar, ook niet met een geldig id.
      const c1Intake = (
        (await get(`/crm/clients/${c1.clientId}/intakes`, trainerA).expect(200)).body as Body[]
      )[0] as Body;
      await get(`/crm/me/intakes/${c1Intake.id}`, c2.account).expect(404);
      await patch(`/crm/clients/${c2.clientId}`, trainerA, { intakeOpenForClient: false }).expect(
        200,
      );
      await get(`/crm/me/intakes/${intake.id}`, c2.account).expect(404);
    });
  });

  describe('documenten (CL-05, CL-08)', () => {
    it('upload, virusscan en download alleen na autorisatie; een verborgen document is voor de klant onbereikbaar, ook via de API', async () => {
      const content = pdfBytes();
      const doc = await uploadClientDocument(trainerA, c1.clientId, content);
      const done = await settled(trainerA, c1.clientId, doc.documentId);
      expect(done.file.status).toBe('available');
      expect(done.visibleToClient).toBe(false);
      const dl = (
        await post(
          `/crm/clients/${c1.clientId}/documents/${doc.documentId}/download-url`,
          trainerA,
        ).expect(200)
      ).body as { url: string };
      const bytes = Buffer.from(await (await fetch(dl.url)).arrayBuffer());
      expect(bytes.equals(content)).toBe(true);
      // Direct op de opslag zonder handtekening: niet publiek.
      const bare = dl.url.split('?')[0] as string;
      expect((await fetch(bare)).ok).toBe(false);

      // Verborgen: de klant ziet het niet en kan het niet downloaden.
      expect((await get('/crm/me/documents', c1.account).expect(200)).body).toEqual([]);
      await post(`/crm/me/documents/${doc.documentId}/download-url`, c1.account).expect(404);
      // Zichtbaar maken: nu wel, alleen voor het eigen dossier.
      await patch(`/crm/clients/${c1.clientId}/documents/${doc.documentId}`, trainerA, {
        visibleToClient: true,
        title: 'Rapport',
      }).expect(200);
      expect(
        ((await get('/crm/me/documents', c1.account).expect(200)).body as Body[]).map((d) => d.id),
      ).toEqual([doc.documentId]);
      const own = (
        await post(`/crm/me/documents/${doc.documentId}/download-url`, c1.account).expect(200)
      ).body as { url: string };
      expect(Buffer.from(await (await fetch(own.url)).arrayBuffer()).equals(content)).toBe(true);
      // Een andere klant van dezelfde onderneming krijgt 404 op dat document.
      await post(`/crm/me/documents/${doc.documentId}/download-url`, c2.account).expect(404);
      expect((await get('/crm/me/documents', c2.account).expect(200)).body).toEqual([]);
      // De algemene Files-routes geven nooit toegang tot een klantdocument (ook niet voor de eigenaar).
      await get(`/files/${doc.fileId}`, a.owner).expect(404);
      await post(`/files/${doc.fileId}/download-url`, a.owner).expect(404);
      await post(`/files/${doc.fileId}/complete`, a.owner).expect(404);
      await post(`/files/${doc.fileId}/grants`, a.owner, { userId: c2.account.id }).expect(404);
      // Gearchiveerd: weer verborgen voor de klant.
      await patch(`/crm/clients/${c1.clientId}/documents/${doc.documentId}`, trainerA, {
        archived: true,
      }).expect(200);
      await post(`/crm/me/documents/${doc.documentId}/download-url`, c1.account).expect(404);
      // Het downloaden is vastgelegd, zonder de URL.
      const views = await auditActions(a.id, 'crm.document.viewed');
      expect(views.length).toBeGreaterThanOrEqual(2);
      expect(
        JSON.stringify(await queryAs(env, a.id, 'SELECT metadata FROM audit_logs')),
      ).not.toContain(bare);
    });

    it('een geïnfecteerd of vals bestand wordt nooit beschikbaar en is niet te downloaden', async () => {
      const doc = await uploadClientDocument(trainerA, c1.clientId, EICAR, {
        title: 'Virus',
        visibleToClient: true,
      });
      const done = await settled(trainerA, c1.clientId, doc.documentId);
      expect(done.file.status).toBe('rejected');
      const res = await post(
        `/crm/clients/${c1.clientId}/documents/${doc.documentId}/download-url`,
        trainerA,
      );
      expect([404, 409]).toContain(res.status);
      expect(
        ((await get('/crm/me/documents', c1.account).expect(200)).body as Body[]).map((d) => d.id),
      ).not.toContain(doc.documentId);
    });

    it('type en grootte worden bij het registreren afgedwongen; een document kan niet bij een andere klant worden bevestigd', async () => {
      const bad = await post(`/crm/clients/${c1.clientId}/documents`, trainerA, {
        title: 'x',
        filename: 'x.exe',
        contentType: 'application/x-msdownload',
        sizeBytes: 5,
      }).expect(422);
      expect(bad.body.code).toBe('file_type_not_allowed');
      await post(`/crm/clients/${c1.clientId}/documents`, trainerA, {
        title: 'x',
        filename: 'x.pdf',
        contentType: 'application/pdf',
        sizeBytes: 11 * 1024 * 1024,
      }).expect(422);
      const reg = (
        await post(`/crm/clients/${c1.clientId}/documents`, trainerA, {
          title: 'Y',
          filename: 'y.pdf',
          contentType: 'application/pdf',
          sizeBytes: 100,
        }).expect(201)
      ).body as Body;
      await post(
        `/crm/clients/${c2.clientId}/documents/${reg.documentId}/complete`,
        trainerA,
      ).expect(404);
    });
  });

  describe('toestemmingen (client_consents)', () => {
    it('vastleggen met de actuele tekstversie, intrekken (ook door de klant zelf) en niet bij een ander dossier', async () => {
      const id = await newClient(trainerA, 'toestemming');
      const def = CONSENT_DEFINITIONS.find((d) => d.type === 'progress_photos');
      const stale = await post(`/crm/clients/${id}/consents`, trainerA, {
        type: 'progress_photos',
        version: 'oud',
      }).expect(422);
      expect(stale.body.code).toBe('consent_version_outdated');
      await post(`/crm/clients/${id}/consents`, trainerA, {
        type: 'onbekend',
        version: '1',
      }).expect(422);
      const granted = (
        await post(`/crm/clients/${id}/consents`, trainerA, {
          type: 'progress_photos',
          version: def?.version,
        }).expect(201)
      ).body as Body;
      expect(granted).toMatchObject({
        consentType: 'progress_photos',
        source: 'trainer_recorded',
        withdrawnAt: null,
      });
      const again = (
        await post(`/crm/clients/${id}/consents`, trainerA, {
          type: 'progress_photos',
          version: def?.version,
        }).expect(201)
      ).body as Body;
      expect(again.id).toBe(granted.id);
      const withdrawn = (
        await post(`/crm/clients/${id}/consents/${granted.id}/withdraw`, trainerA).expect(200)
      ).body as Body;
      expect(withdrawn.withdrawnAt).not.toBeNull();
      expect(
        ((await get(`/crm/clients/${id}/consents`, trainerA).expect(200)).body as Body[]).length,
      ).toBe(1);

      // Klant: eigen toestemmingen zien, geven en intrekken; die van een ander niet.
      const mine = (await get('/crm/me/consents', c1.account).expect(200)).body as Body[];
      expect(mine.map((c) => c.consentType).sort()).toEqual([...REQUIRED_CONSENT_TYPES].sort());
      const own = (
        await post('/crm/me/consents', c1.account, {
          type: 'progress_photos',
          version: def?.version,
        }).expect(201)
      ).body as Body;
      expect(own.source).toBe('client_app');
      const theirs = (
        (await get('/crm/me/consents', c2.account).expect(200)).body as Body[]
      )[0] as Body;
      await post(`/crm/me/consents/${theirs.id}/withdraw`, c1.account).expect(404);
      await post(`/crm/me/consents/${own.id}/withdraw`, c1.account).expect(200);
      expect((await auditActions(a.id, 'crm.consent.withdrawn')).length).toBeGreaterThanOrEqual(2);
    });
  });

  describe('klantuitnodiging (D-068, CL-03)', () => {
    const tokenFor = async (email: string): Promise<string> => {
      const mails = await readOutboxSecrets(env.urls.migrate, 'identity.invitation.created');
      const mail = mails.filter((m) => m.to === email).at(-1);
      if (!mail) throw new Error('geen mail');
      return mail.token;
    };
    const accept = (token: string, consents?: Body[]) =>
      http(app)
        .post(`${API}/auth/invitations/accept`)
        .send({ token, password: PASSWORD, ...(consents ? { consents } : {}) });
    const required = () =>
      CONSENT_DEFINITIONS.filter((d) => d.requiredForAccount).map((d) => ({
        type: d.type,
        version: d.version,
      }));

    it('zonder vereiste toestemming ontstaat geen account; met alle toestemmingen wordt het account aan het dossier gekoppeld en worden ze vastgelegd', async () => {
      const email = uniqueEmail('uitnodiging');
      const id = await newClient(trainerA, 'uitnodiging', { email });
      const created = (await post(`/crm/clients/${id}/invitations`, trainerA).expect(201))
        .body as Body;
      expect(created).toMatchObject({ email, status: 'pending' });
      const token = await tokenFor(email);
      const preview = (await http(app).get(`${API}/auth/invitations/${token}`).expect(200))
        .body as Body;
      expect(preview.consents.map((c: Body) => [c.type, c.required]).sort()).toEqual([
        ['health_data_processing', true],
        ['privacy_statement', true],
        ['progress_photos', false],
      ]);
      expect(preview.consents.every((c: Body) => typeof c.text === 'string' && c.version)).toBe(
        true,
      );

      const none = await accept(token).expect(422);
      expect(none.body.code).toBe('consent_required');
      const partial = await accept(token, [required()[0] as Body]).expect(422);
      expect(partial.body.details.missing).toEqual(['privacy_statement']);
      await accept(token, [
        { type: 'health_data_processing', version: 'oud' },
        required()[1] as Body,
      ]).expect(422);
      await http(app)
        .post(`${API}/auth/login`)
        .send({ tenantId: a.id, email, password: PASSWORD })
        .expect(401);
      expect(
        ((await get(`/crm/clients/${id}`, trainerA).expect(200)).body as Body).hasAccount,
      ).toBe(false);

      await accept(token, [
        ...required(),
        { type: 'progress_photos', version: CONSENT_DEFINITIONS[2]?.version },
      ]).expect(201);
      expect(
        ((await get(`/crm/clients/${id}`, trainerA).expect(200)).body as Body).hasAccount,
      ).toBe(true);
      const consents = (await get(`/crm/clients/${id}/consents`, trainerA).expect(200))
        .body as Body[];
      expect(consents.map((c) => [c.consentType, c.source, c.version]).sort()).toEqual(
        [
          ...required().map((r) => [r.type, 'invitation_accept', r.version]),
          ['progress_photos', 'invitation_accept', CONSENT_DEFINITIONS[2]?.version],
        ].sort(),
      );
      const account = await login(app, a.id, email);
      expect(((await get('/crm/me', account).expect(200)).body as Body).id).toBe(id);
      // Eenmalig: de link werkt niet meer en een tweede uitnodiging kan niet (er is al een account).
      await accept(token, required()).expect(404);
      const again = await post(`/crm/clients/${id}/invitations`, trainerA)
        .set('Idempotency-Key', randomUUID())
        .expect(409);
      expect(again.body.code).toBe('client_has_account');
    });

    it('een Idempotency-Key geeft één uitnodiging; opnieuw versturen trekt de oude in; intrekken en een gewijzigd e-mailadres maken de link ongeldig', async () => {
      const email = uniqueEmail('herhaal');
      const id = await newClient(trainerA, 'herhaal', { email });
      const key = randomUUID();
      const send = () =>
        http(app)
          .post(`${API}/crm/clients/${id}/invitations`)
          .set(bearer(trainerA.accessToken))
          .set('Idempotency-Key', key)
          .expect(201);
      const first = (await send()).body as Body;
      expect(((await send()).body as Body).id).toBe(first.id);
      expect(
        (await readOutboxSecrets(env.urls.migrate, 'identity.invitation.created')).filter(
          (m) => m.to === email,
        ),
      ).toHaveLength(1);
      const oldToken = await tokenFor(email);
      const resent = (
        await post(`/crm/clients/${id}/invitations/${first.id}/resend`, trainerA).expect(201)
      ).body as Body;
      expect(resent.id).not.toBe(first.id);
      await http(app).get(`${API}/auth/invitations/${oldToken}`).expect(404);
      await accept(oldToken, required()).expect(404);
      const list = (await get(`/crm/clients/${id}/invitations`, trainerA).expect(200))
        .body as Body[];
      expect(list.map((i) => i.status).sort()).toEqual(['pending', 'revoked']);
      await del(`/crm/clients/${id}/invitations/${resent.id}`, trainerA).expect(204);
      const twice = await del(`/crm/clients/${id}/invitations/${resent.id}`, trainerA).expect(409);
      expect(twice.body.code).toBe('invitation_not_open');
      await post(`/crm/clients/${id}/invitations/${resent.id}/resend`, trainerA).expect(201);
      const token = await tokenFor(email);
      await http(app).get(`${API}/auth/invitations/${token}`).expect(200);
      // Het e-mailadres van het dossier verandert: de openstaande uitnodiging hoort daar niet meer bij.
      await patch(`/crm/clients/${id}`, trainerA, { email: uniqueEmail('ander') }).expect(200);
      await http(app).get(`${API}/auth/invitations/${token}`).expect(404);
      // Een gearchiveerd dossier is niet uit te nodigen.
      await post(`/crm/clients/${id}/archive`, trainerA).expect(200);
      await post(`/crm/clients/${id}/invitations`, trainerA).expect(409);
    });

    it('twee gelijktijdige acceptaties van dezelfde link geven precies één account en één gekoppeld dossier (invariant)', async () => {
      const email = uniqueEmail('race-accept');
      const id = await newClient(trainerA, 'raceaccept', { email });
      await post(`/crm/clients/${id}/invitations`, trainerA).expect(201);
      const token = await tokenFor(email);
      const results = await Promise.all(Array.from({ length: 4 }, () => accept(token, required())));
      for (const r of results) expect([201, 404, 409]).toContain(r.status);
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      const users = await queryAs(env, a.id, `SELECT id FROM users WHERE email_normalized = $1`, [
        email,
      ]);
      expect(users).toHaveLength(1);
      const linked = await queryAs<{ user_id: string }>(
        env,
        a.id,
        'SELECT user_id FROM clients WHERE id = $1',
        [id],
      );
      expect(linked[0]?.user_id).toBe((users[0] as { id: string }).id);
      expect(
        await queryAs(
          env,
          a.id,
          `SELECT 1 FROM client_consents WHERE client_id = $1 AND withdrawn_at IS NULL`,
          [id],
        ),
      ).toHaveLength(2);
    });

    it('een klantuitnodiging zonder dossier is niet te accepteren (faalt dicht) en klanten kunnen zichzelf niet registreren (CL-03)', async () => {
      // Een rol `client` kan niet via de personeelsroute worden uitgenodigd.
      await post('/tenant/invitations', a.owner, {
        email: uniqueEmail('x'),
        roleKey: 'client',
      }).expect(400);
      // Geen publiek registratie-endpoint.
      for (const path of ['/auth/register', '/auth/signup', '/crm/register']) {
        expect([404, 401, 403]).toContain(
          (
            await http(app)
              .post(`${API}${path}`)
              .send({ email: 'a@example.com', password: PASSWORD })
          ).status,
        );
      }
    });
  });

  describe('tenantisolatie (XM-01 t/m XM-04, CL-06)', () => {
    let docA: { documentId: string; fileId: string };
    let noteA: string;
    let intakeA: string;
    let consentA: string;
    let invitationA: string;

    beforeAll(async () => {
      docA = await uploadClientDocument(trainerA, c2.clientId, pdfBytes(), {
        visibleToClient: true,
      });
      await settled(trainerA, c2.clientId, docA.documentId);
      noteA = (
        (await post(`/crm/clients/${c2.clientId}/notes`, trainerA, { body: 'privé' }).expect(201))
          .body as Body
      ).id as string;
      intakeA = (
        (
          (await get(`/crm/clients/${c1.clientId}/intakes`, trainerA).expect(200)).body as Body[]
        )[0] as Body
      ).id as string;
      consentA = (
        (
          (await get(`/crm/clients/${c2.clientId}/consents`, trainerA).expect(200)).body as Body[]
        )[0] as Body
      ).id as string;
      const pending = await newClient(trainerA, 'iso-uitnodiging');
      invitationA = (
        (await post(`/crm/clients/${pending}/invitations`, trainerA).expect(201)).body as Body
      ).id as string;
    });

    it("een trainer van B kan geen enkel onderdeel van een klant van A opvragen of wijzigen: overal 404, ook met geldige id's", async () => {
      const id = c2.clientId;
      const calls: [string, string, Body | undefined][] = [
        ['get', `/crm/clients/${id}`, undefined],
        ['patch', `/crm/clients/${id}`, { phone: '0612345678' }],
        ['post', `/crm/clients/${id}/status`, { status: 'active' }],
        ['post', `/crm/clients/${id}/archive`, undefined],
        ['post', `/crm/clients/${id}/restore`, undefined],
        ['put', `/crm/clients/${id}/profile`, { sex: 'male' }],
        ['get', `/crm/clients/${id}/status-history`, undefined],
        ['get', `/crm/clients/${id}/goals`, undefined],
        ['post', `/crm/clients/${id}/goals`, { description: 'x' }],
        ['get', `/crm/clients/${id}/preferences`, undefined],
        ['put', `/crm/clients/${id}/preferences/k`, { value: 'v' }],
        ['get', `/crm/clients/${id}/notes`, undefined],
        ['post', `/crm/clients/${id}/notes`, { body: 'x' }],
        ['patch', `/crm/clients/${id}/notes/${noteA}`, { body: 'x' }],
        ['get', `/crm/clients/${c1.clientId}/intakes`, undefined],
        ['get', `/crm/clients/${c1.clientId}/intakes/${intakeA}`, undefined],
        ['put', `/crm/clients/${c1.clientId}/intakes/${intakeA}/answers`, { answers: [] }],
        ['post', `/crm/clients/${c1.clientId}/intakes/${intakeA}/complete`, undefined],
        ['get', `/crm/clients/${id}/documents`, undefined],
        ['post', `/crm/clients/${id}/documents/${docA.documentId}/download-url`, undefined],
        ['post', `/crm/clients/${id}/documents/${docA.documentId}/complete`, undefined],
        ['patch', `/crm/clients/${id}/documents/${docA.documentId}`, { visibleToClient: false }],
        [
          'post',
          `/crm/clients/${id}/documents`,
          { title: 'x', filename: 'x.pdf', contentType: 'application/pdf', sizeBytes: 5 },
        ],
        ['get', `/crm/clients/${id}/consents`, undefined],
        ['post', `/crm/clients/${id}/consents/${consentA}/withdraw`, undefined],
        [
          'post',
          `/crm/clients/${id}/consents`,
          { type: 'progress_photos', version: CONSENT_DEFINITIONS[2]?.version },
        ],
        ['get', `/crm/clients/${id}/invitations`, undefined],
        ['post', `/crm/clients/${id}/invitations`, undefined],
      ];
      for (const [method, path, body] of calls) {
        const res = await http(app)
          [method as 'get'](`${API}${path}`)
          .set(bearer(trainerB.accessToken))
          .send(body ?? {});
        expect([method, path, res.status]).toEqual([method, path, 404]);
        expect(res.body.code).toBe('not_found');
      }
      // Ook de eigenaar van B komt er niet bij; en de gegevens van A zijn onaangetast.
      await get(`/crm/clients/${id}`, b.owner).expect(404);
      await post(
        `/crm/clients/${c1.clientId}/documents/${docA.documentId}/download-url`,
        b.owner,
      ).expect(404);
      expect(
        ((await get(`/crm/clients/${id}`, trainerA).expect(200)).body as Body).phone,
      ).toBeNull();
      // Bestanden van A via de algemene Files-routes: ook 404 voor B.
      await get(`/files/${docA.fileId}`, b.owner).expect(404);
      await post(`/files/${docA.fileId}/download-url`, b.owner).expect(404);
    });

    it('een klant van A ziet via /crm/me nooit gegevens van B, en lijsten en zoekopdrachten van B bevatten niets van A', async () => {
      const bClient = await newClient(trainerB, 'klant-b', { lastName: 'KlantB' });
      const listB = (await get('/crm/clients?limit=100&includeTotal=true', trainerB).expect(200))
        .body as Body;
      expect(listB.items.map((c: Body) => c.id)).toContain(bClient);
      expect(listB.items.map((c: Body) => c.id)).not.toContain(c1.clientId);
      expect(
        (
          (await get(`/crm/clients?q=${encodeURIComponent('klant-een')}`, trainerB).expect(200))
            .body as Body
        ).items,
      ).toEqual([]);
      // Een cursor van A geeft in B geen gegevens van A.
      const pageA = (await get('/crm/clients?limit=1', trainerA).expect(200)).body as Body;
      const viaB = (
        await get(`/crm/clients?cursor=${pageA.nextCursor}&limit=100`, trainerB).expect(200)
      ).body as Body;
      expect(viaB.items.every((c: Body) => c.id !== c1.clientId && c.id !== c2.clientId)).toBe(
        true,
      );
      expect(JSON.stringify(viaB)).not.toContain(c1.email);
    });

    it('gemanipuleerde identifiers (tenantId, clientId in body of query) geven geen toegang en geen informatie', async () => {
      await post('/crm/clients', trainerB, {
        firstName: 'M',
        lastName: 'M',
        email: uniqueEmail('mani'),
        tenantId: a.id,
      }).expect(400);
      await get(`/crm/clients?tenantId=${a.id}`, trainerB).expect(400);
      await get(`/crm/clients?clientId=${c2.clientId}`, trainerB).expect(400);
      await post(`/crm/clients/${c2.clientId}/goals`, trainerA, {
        description: 'x',
        clientId: c1.clientId,
        tenantId: b.id,
      }).expect(400);
      await put('/crm/me/intakes/' + randomUUID() + '/answers', c2.account, {
        answers: [],
        clientId: c1.clientId,
      }).expect(400);
      await post(`/crm/clients/${c2.clientId}/intakes`, trainerA, {
        formVersionId: randomUUID(),
      }).expect(422);
      // De onderneming komt uit de sessie: een startintake op een formulierversie van B is bij A onbekend.
      const { versionId } = await publishedForm(trainerB, 'Van B');
      await post(`/crm/clients/${c2.clientId}/intakes`, trainerA, {
        formVersionId: versionId,
      }).expect(422);
      expect(
        await queryAs(env, a.id, 'SELECT 1 FROM clients WHERE tenant_id <> $1', [a.id]),
      ).toEqual([]);
      // Een klant van A kan met een id van B niets bereiken: /me kent geen id.
      await post(`/crm/me/documents/${docA.documentId}/download-url`, c1.account).expect(404);
      await post(`/crm/me/consents/${consentA}/withdraw`, c1.account).expect(404);
      // Een uitnodiging van A opnieuw versturen of intrekken door B.
      const pendingClient = (
        (await get('/crm/clients?q=iso-uitnodiging', trainerA).expect(200)).body as Body
      ).items[0] as Body;
      await post(
        `/crm/clients/${pendingClient.id}/invitations/${invitationA}/resend`,
        trainerB,
      ).expect(404);
      await del(`/crm/clients/${pendingClient.id}/invitations/${invitationA}`, trainerB).expect(
        404,
      );
      // Met een eigen klant van B maar een uitnodiging van A in het pad: ook 404.
      const own = await newClient(trainerB, 'eigen-b');
      await post(`/crm/clients/${own}/invitations/${invitationA}/resend`, trainerB).expect(404);
      await del(`/crm/clients/${own}/invitations/${invitationA}`, trainerB).expect(404);
    });

    it('RLS op databaseniveau: livcoach_app met de tenantcontext van B ziet nooit een rij van A, in geen enkele CRM-tabel', async () => {
      for (const t of [
        'clients',
        'client_profiles',
        'client_goals',
        'client_notes',
        'client_documents',
        'client_consents',
        'client_status_history',
        'client_intakes',
        'intake_answers',
        'client_preferences',
        'intake_forms',
      ]) {
        const rows = await queryAs<{ tenant_id: string }>(env, b.id, `SELECT tenant_id FROM ${t}`);
        expect(
          rows.every((r) => r.tenant_id === b.id),
          t,
        ).toBe(true);
      }
      expect(
        await queryAs(env, b.id, 'SELECT 1 FROM clients WHERE id = $1', [c1.clientId]),
      ).toEqual([]);
      expect(
        await queryAs(env, b.id, 'SELECT 1 FROM client_documents WHERE id = $1', [docA.documentId]),
      ).toEqual([]);
    });
  });

  describe('auditlog', () => {
    it("legt wijzigingen en het inzien van een dossier vast, met id's en zonder persoonsgegevens of inhoud", async () => {
      const email = uniqueEmail('audit-geheim');
      const id = await newClient(trainerA, 'AuditVoornaam', { email, lastName: 'AuditAchternaam' });
      await get(`/crm/clients/${id}`, trainerA).expect(200);
      await post(`/crm/clients/${id}/status`, trainerA, { status: 'active' }).expect(200);
      for (const action of [
        'crm.client.created',
        'crm.client.viewed',
        'crm.client.status_changed',
      ]) {
        expect((await auditActions(a.id, action)).length, action).toBeGreaterThan(0);
      }
      const all = JSON.stringify(
        await queryAs(env, a.id, 'SELECT target_id, metadata FROM audit_logs'),
      );
      expect(all).not.toContain('AuditVoornaam');
      expect(all).not.toContain('AuditAchternaam');
      expect(all).not.toContain(email);
    });
  });

  describe('export en wissen voor Privacy (D-124)', () => {
    it('exporteert alle gegevens van één klant via de API-poort; wissen heeft geen API-pad', async () => {
      const victim = await createClientWithAccount(env, a, trainerA.accessToken, 'export');
      const doc = await uploadClientDocument(trainerA, victim.clientId, pdfBytes(), {
        visibleToClient: true,
      });
      await settled(trainerA, victim.clientId, doc.documentId);
      await post(`/crm/clients/${victim.clientId}/notes`, trainerA, {
        body: 'export deze notitie',
      }).expect(201);
      const exported = await app.get(CrmPrivacyService).exportClient(a.id, victim.clientId);
      expect(exported.userId).toBe(victim.account.id);
      expect(exported.fileIds).toEqual([doc.fileId]);
      expect(JSON.stringify(exported.data)).toContain('export deze notitie');
      expect(exported.data.consents).toHaveLength(2);
      await expect(
        app.get(CrmPrivacyService).exportClient(b.id, victim.clientId),
      ).rejects.toThrow();
      // De API-rol mag niet wissen: de applicatieverbinding krijgt permission denied, ook met tenantcontext.
      await expect(
        queryAs(env, a.id, 'SELECT crm_erase_client($1)', [victim.clientId]),
      ).rejects.toThrow(/permission denied/i);
      expect(app.get(CrmPrivacyService)).not.toHaveProperty('eraseClient');
      await get(`/crm/clients/${victim.clientId}`, trainerA).expect(200);
    });

    it('het wisproces (worker) wist één klant fysiek en het object verdwijnt uit de opslag; andere klanten en ondernemingen blijven', async () => {
      const worker = createWorkerDatabase(env.urls.worker);
      try {
        const victim = await createClientWithAccount(env, a, trainerA.accessToken, 'wis');
        const keeper = await newClient(trainerA, 'blijft');
        const doc = await uploadClientDocument(trainerA, victim.clientId, pdfBytes(), {
          visibleToClient: true,
        });
        await settled(trainerA, victim.clientId, doc.documentId);
        // Een tweede document dat nog niet is bevestigd: ook dat object mag niet achterblijven.
        const unfinished = (
          await post(`/crm/clients/${victim.clientId}/documents`, trainerA, {
            title: 'Half',
            filename: 'h.pdf',
            contentType: 'application/pdf',
            sizeBytes: 100,
          }).expect(201)
        ).body as Body;
        await putToSignedUrl(unfinished.upload, Buffer.alloc(100, 1));
        await post(`/crm/clients/${victim.clientId}/notes`, trainerA, {
          body: 'wis deze notitie',
        }).expect(201);
        await post(`/crm/clients/${victim.clientId}/goals`, trainerA, {
          description: 'wis dit doel',
        }).expect(201);
        const { versionId } = await publishedForm(trainerA, 'Wis');
        const intake = (
          await post(`/crm/clients/${victim.clientId}/intakes`, trainerA, {
            formVersionId: versionId,
          }).expect(201)
        ).body as Body;
        await put(`/crm/clients/${victim.clientId}/intakes/${intake.id}/answers`, trainerA, {
          answers: [{ questionKey: 'goal', value: 'wis dit antwoord' }],
        }).expect(200);
        const keys = await queryAs<{ id: string; storage_key: string }>(
          env,
          a.id,
          `SELECT id, storage_key FROM file_assets WHERE purpose = 'client_document' AND owner_ref = $1`,
          [victim.clientId],
        );
        expect(keys).toHaveLength(2);
        for (const k of keys) expect(await objectExists(s3, k.storage_key), k.id).toBe(true);

        // Een worker met de context van B kan een klant van A niet wissen.
        await expect(worker.eraseCrmClient(b.id, victim.clientId)).rejects.toThrow(/niet gevonden/);
        await get(`/crm/clients/${victim.clientId}`, trainerA).expect(200);

        const outcome = await worker.eraseCrmClient(a.id, victim.clientId);
        expect(outcome.deleted).toMatchObject({
          clients: 1,
          client_notes: 1,
          client_goals: 1,
          client_documents: 2,
          client_consents: 2,
          intake_answers: 1,
          files: 2,
        });
        expect(outcome.fileIds.sort()).toEqual(keys.map((k) => k.id).sort());
        await get(`/crm/clients/${victim.clientId}`, trainerA).expect(404);
        await get('/crm/me', victim.account).expect(404);
        for (const t of [
          'client_notes',
          'client_goals',
          'client_documents',
          'client_consents',
          'client_status_history',
          'client_intakes',
        ]) {
          expect(
            await queryAs(env, a.id, `SELECT 1 FROM ${t} WHERE client_id = $1`, [victim.clientId]),
            t,
          ).toEqual([]);
        }
        expect(
          await queryAs(env, a.id, 'SELECT 1 FROM intake_answers WHERE intake_id = $1', [
            intake.id,
          ]),
        ).toEqual([]);
        // Bestandsobjecten verdwijnen via de bestaande opruimjob (relay en purge-worker draaien mee).
        for (const k of keys) {
          const row = await eventually(async () => {
            const r = (
              await queryAs<{ status: string; purged_at: Date | null }>(
                env,
                a.id,
                'SELECT status, purged_at FROM file_assets WHERE id = $1',
                [k.id],
              )
            )[0];
            return r?.status === 'deleted' && r.purged_at ? r : undefined;
          }, `opruimen ${k.id}`);
          expect(row.purged_at).not.toBeNull();
          expect(await objectExists(s3, k.storage_key), k.id).toBe(false);
        }
        expect(
          await queryAs(env, a.id, 'SELECT 1 FROM clients WHERE id = $1', [keeper]),
        ).toHaveLength(1);
        expect((await auditActions(a.id, 'crm.client.erased')).length).toBe(1);
        expect(
          JSON.stringify(await queryAs(env, a.id, 'SELECT metadata FROM audit_logs')),
        ).not.toContain('wis dit doel');
      } finally {
        await worker.disconnect();
      }
    });
  });

  describe('module crm uitgeschakeld (laag 3)', () => {
    it('alle CRM-endpoints geven 403 module_disabled, ook voor de eigenaar; weer inschakelen herstelt ze', async () => {
      await put('/tenant/modules/crm', a.owner, { enabled: false }).expect(200);
      try {
        for (const who of [trainerA, a.owner, c1.account]) {
          for (const path of [
            '/crm/clients',
            `/crm/clients/${c1.clientId}`,
            '/crm/me',
            '/crm/intake-forms',
            '/crm/consent-definitions',
            '/crm/me/documents',
          ]) {
            const res = await get(path, who);
            expect([path, res.status, res.body.code]).toEqual([path, 403, 'module_disabled']);
          }
        }
        await post('/crm/clients', a.owner, {
          firstName: 'a',
          lastName: 'b',
          email: uniqueEmail('uit'),
        }).expect(403);
        // De gegevens blijven bewaard.
      } finally {
        await put('/tenant/modules/crm', a.owner, { enabled: true }).expect(200);
      }
      await get(`/crm/clients/${c1.clientId}`, trainerA).expect(200);
      await get('/crm/me', c1.account).expect(200);
    });
  });
});
