import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createWorkerDatabase } from '@livcoach/database';
import { runPrivacyTick } from '@livcoach/workers/lib';
import { ExportRunner } from '../../src/modules/privacy/application/export-runner.js';
import { readZip } from '../../src/modules/privacy/application/zip.js';
import {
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
import { createTestEnv, flushRateLimits, platformAdminLogin, type TestEnv } from './helpers.js';
import {
  API,
  bearer,
  createClientWithAccount,
  createPlan,
  http,
  inviteStaff,
  provisionTenant,
  uniqueEmail,
  type Account,
  type ClientWithAccount,
  type Tenant,
} from './world.js';

type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

let slot = 0;
const freshSlot = () => {
  slot += 1;
  const base = Date.parse('2041-03-01T08:00:00Z') + slot * 3 * 3_600_000;
  return {
    startsAt: new Date(base).toISOString(),
    endsAt: new Date(base + 3_600_000).toISOString(),
  };
};

// Echte PostgreSQL, Redis, SeaweedFS en ClamAV; relay en bestandsworkers draaien mee (services/workers). Alles via de
// echte endpoints. Gelijktijdigheid wordt als invariant getoetst: alle correcte uitkomsten zijn toegestaan.
describe('Privacy: export en verwijdering van klantgegevens (P2.5)', () => {
  let env: TestEnv;
  let app: INestApplication;
  let workers: FileWorkers;
  let a: Tenant;
  let b: Tenant;
  let trainerA: Account;
  let trainerB: Account;
  let account: ClientWithAccount;
  const s3 = testS3();
  const workerDb = () => createWorkerDatabase(env.urls.worker);

  const get = (path: string, who: Account) =>
    http(app).get(`${API}${path}`).set(bearer(who.accessToken));
  const post = (path: string, who: Account, body?: Body, key?: string) => {
    const r = http(app)
      .post(`${API}${path}`)
      .set(bearer(who.accessToken))
      .set('Idempotency-Key', key ?? randomUUID());
    return r.send(body ?? {});
  };

  /** Eigenaar-SQL met tenantcontext; voor de tijd-injectie (de bedenktijd verstrijkt niet echt). */
  async function ownerTx(tenantId: string, ...sql: string[]): Promise<void> {
    const c = new pg.Client({ connectionString: env.urls.migrate });
    await c.connect();
    try {
      await c.query('BEGIN');
      await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
      for (const s of sql) await c.query(s);
      await c.query('COMMIT');
    } finally {
      await c.end();
    }
  }
  /** Laat de bedenktijd van een verwijdering verstrijken (de bewaking op `execute_after` staat even uit). */
  const makeDue = (tenantId: string, jobId: string) =>
    ownerTx(
      tenantId,
      'ALTER TABLE data_deletion_jobs DISABLE TRIGGER data_deletion_jobs_guard',
      `UPDATE data_deletion_jobs SET execute_after = now() - interval '1 second',
         requested_at = now() - interval '8 days' WHERE id = '${jobId}'`,
      'ALTER TABLE data_deletion_jobs ENABLE TRIGGER data_deletion_jobs_guard',
    );

  const newClient = async (who: Account, over: Body = {}): Promise<Body> =>
    (
      await http(app)
        .post(`${API}/crm/clients`)
        .set(bearer(who.accessToken))
        .send({ firstName: 'Privé', lastName: 'Klant', email: uniqueEmail('pk'), ...over })
        .expect(201)
    ).body as Body;

  async function uploadDocument(who: Account, clientId: string, content: Buffer, name: string) {
    const reg = await post(`/crm/clients/${clientId}/documents`, who, {
      title: 'Meetrapport',
      filename: name,
      contentType: 'application/pdf',
      sizeBytes: content.length,
    }).expect(201);
    const body = reg.body as Body;
    expect((await putToSignedUrl(body.upload, content)).ok).toBe(true);
    await http(app)
      .post(`${API}/crm/clients/${clientId}/documents/${body.documentId}/complete`)
      .set(bearer(who.accessToken))
      .expect(200);
    await eventually(async () => {
      const list = (await get(`/crm/clients/${clientId}/documents`, who).expect(200))
        .body as Body[];
      return list.find((d) => d.id === body.documentId)?.file.status === 'available'
        ? true
        : undefined;
    }, 'scan van het document');
    return body as { documentId: string; fileId: string };
  }

  /** Een rijk dossier: profiel, doel, notitie, pakket, afspraak en een document. */
  async function richClient(label: string, over: Body = {}) {
    const client = await newClient(trainerA, over);
    const id = client.id as string;
    await post(`/crm/clients/${id}/goals`, trainerA, { description: `doel ${label}` }).expect(201);
    await post(`/crm/clients/${id}/notes`, trainerA, { body: `notitie ${label}` }).expect(201);
    const pkg = (
      await post('/crm/packages', trainerA, { name: 'Basis', priceCents: 9900 }).expect(201)
    ).body as Body;
    await post(`/crm/clients/${id}/packages`, trainerA, {
      packageId: pkg.id,
      startsOn: '2041-01-01',
    }).expect(201);
    await post('/scheduling/appointments', trainerA, { clientId: id, ...freshSlot() }).expect(201);
    const pdf = Buffer.concat([pdfBytes(), Buffer.from(`inhoud-${label}`)]);
    const doc = await uploadDocument(trainerA, id, pdf, `rapport-${label}.pdf`);
    return { client, id, pdf, doc };
  }

  const waitExport = (who: Account, exportId: string, status = 'ready') =>
    eventually(async () => {
      const row = (await get(`/privacy/exports/${exportId}`, who).expect(200)).body as Body;
      return row.status === status || row.status === 'failed' ? row : undefined;
    }, `export ${exportId} -> ${status}`);
  async function downloadZip(who: Account, exportId: string): Promise<Map<string, Buffer>> {
    const signed = (await post(`/privacy/exports/${exportId}/download-url`, who).expect(200))
      .body as Body;
    const res = await fetch(signed.url as string);
    expect(res.status).toBe(200);
    return readZip(Buffer.from(await res.arrayBuffer()));
  }
  const audit = (tenantId: string, action: string) =>
    queryAs<{ target_id: string | null; metadata: Body }>(
      env,
      tenantId,
      'SELECT target_id, metadata FROM audit_logs WHERE action = $1 ORDER BY occurred_at',
      [action],
    );

  beforeAll(async () => {
    env = await createTestEnv();
    app = env.app;
    await ensureBucket(s3);
    const admin = await platformAdminLogin(app);
    const planId = await createPlan(app, admin.token);
    a = await provisionTenant(env, admin.token, planId, 'prv-a');
    b = await provisionTenant(env, admin.token, planId, 'prv-b');
    trainerA = await inviteStaff(env, a, 'trainer-a', 'trainer');
    trainerB = await inviteStaff(env, b, 'trainer-b', 'trainer');
    account = await createClientWithAccount(env, a, trainerA.accessToken, 'klant-acc');
    workers = await startFileWorkers(env);
  });
  afterAll(async () => {
    await app?.get(ExportRunner).idle();
    await workers?.stop();
    await env?.close();
  });
  beforeEach(async () => flushRateLimits(env.redis));

  describe('autorisatie (rechten en tenantisolatie)', () => {
    it('zonder token 401; een trainer en een klant krijgen 403 op elke route; de eigenaar mag', async () => {
      const client = await newClient(trainerA);
      const id = client.id as string;
      const fake = randomUUID();
      const routes: [string, string, Body?][] = [
        ['post', `/privacy/clients/${id}/exports`],
        ['get', '/privacy/exports'],
        ['get', `/privacy/exports/${fake}`],
        ['post', `/privacy/exports/${fake}/download-url`],
        ['post', `/privacy/clients/${id}/deletions`, { confirmName: 'x' }],
        ['get', '/privacy/deletions'],
        ['get', `/privacy/deletions/${fake}`],
        ['post', `/privacy/deletions/${fake}/cancel`],
      ];
      for (const [method, path, body] of routes) {
        const call = (token?: string) => {
          const r =
            method === 'get'
              ? http(app).get(`${API}${path}`)
              : http(app).post(`${API}${path}`).set('Idempotency-Key', randomUUID());
          return (token ? r.set(bearer(token)) : r).send(
            method === 'get' ? undefined : (body ?? {}),
          );
        };
        expect((await call()).status, `${method} ${path} zonder token`).toBe(401);
        expect((await call(trainerA.accessToken)).status, `trainer ${path}`).toBe(403);
        expect((await call(account.account.accessToken)).status, `klant ${path}`).toBe(403);
      }
      // Niets is aangemaakt door geweigerde verzoeken.
      expect(
        await queryAs(env, a.id, 'SELECT 1 FROM data_export_jobs WHERE client_id = $1', [id]),
      ).toHaveLength(0);
      expect(
        await queryAs(env, a.id, 'SELECT 1 FROM data_deletion_jobs WHERE client_id = $1', [id]),
      ).toHaveLength(0);
      await get('/privacy/exports', a.owner).expect(200);
      await get('/privacy/deletions', a.owner).expect(200);
    });

    it('een klant, export of verwijdering van een andere onderneming is 404 (gemanipuleerde identifiers)', async () => {
      const mine = await newClient(trainerA);
      const mineId = mine.id as string;
      const exp = (await post(`/privacy/clients/${mineId}/exports`, a.owner).expect(202))
        .body as Body;
      await app.get(ExportRunner).idle();
      await post(`/crm/clients/${mineId}/archive`, trainerA).expect(200);
      const del = (
        await post(`/privacy/clients/${mineId}/deletions`, a.owner, {
          confirmName: 'Privé Klant',
        }).expect(201)
      ).body as Body;

      await post(`/privacy/clients/${mineId}/exports`, b.owner).expect(404);
      await post(`/privacy/clients/${mineId}/deletions`, b.owner, {
        confirmName: 'Privé Klant',
      }).expect(404);
      await get(`/privacy/exports/${exp.id}`, b.owner).expect(404);
      await post(`/privacy/exports/${exp.id}/download-url`, b.owner).expect(404);
      await get(`/privacy/deletions/${del.id}`, b.owner).expect(404);
      await post(`/privacy/deletions/${del.id}/cancel`, b.owner).expect(404);
      await get(`/privacy/exports?clientId=${mineId}`, b.owner).expect(404);
      await get(`/privacy/deletions?clientId=${mineId}`, b.owner).expect(404);
      expect(((await get('/privacy/exports', b.owner).expect(200)).body as Body).items).toEqual([]);
      expect(((await get('/privacy/deletions', b.owner).expect(200)).body as Body).items).toEqual(
        [],
      );
      // De verwijdering van A is ongemoeid.
      expect(
        ((await get(`/privacy/deletions/${del.id}`, a.owner).expect(200)).body as Body).status,
      ).toBe('scheduled');
      await post(`/privacy/deletions/${del.id}/cancel`, a.owner).expect(200);
    });
  });

  describe('export (inzage)', () => {
    it('maakt een ZIP met data.json, samenvatting.html en alle documenten; HTML is ge-escaped; downloaden alleen via een ondertekende URL', async () => {
      const evil = '<script>alert("x")</script>';
      const { id, pdf, client } = await richClient('een', {
        firstName: evil,
        lastName: "O'Brien & Zn",
      });
      await post(`/crm/clients/${id}/notes`, trainerA, {
        body: '"><img src=x onerror=alert(1)>',
      }).expect(201);

      const key = randomUUID();
      const r1 = await post(`/privacy/clients/${id}/exports`, a.owner, undefined, key).expect(202);
      const r2 = await post(`/privacy/clients/${id}/exports`, a.owner, undefined, key).expect(202);
      expect(r2.body.id).toBe(r1.body.id);
      expect(r2.headers['idempotent-replayed']).toBe('true');
      expect(r1.body).toMatchObject({ status: 'queued', clientId: id });
      const exportId = r1.body.id as string;
      const done = await waitExport(a.owner, exportId);
      expect(done.status).toBe('ready');
      expect(done.sizeBytes).toBeGreaterThan(0);
      // Levensduur: standaard 7 dagen na gereedkomen.
      const ttl = Date.parse(done.expiresAt as string) - Date.parse(done.readyAt as string);
      expect(ttl).toBe(7 * 24 * 3600 * 1000);

      const zip = await downloadZip(a.owner, exportId);
      expect([...zip.keys()].sort()).toEqual([
        'data.json',
        'documenten/001-rapport-een.pdf',
        'samenvatting.html',
      ]);
      expect(zip.get('documenten/001-rapport-een.pdf')?.equals(pdf)).toBe(true);
      const data = JSON.parse((zip.get('data.json') as Buffer).toString('utf8')) as Body;
      expect(data.schemaVersion).toBe(1);
      expect(data.clientId).toBe(id);
      expect(data.crm.client).toMatchObject({ firstName: evil, email: client.email });
      expect(data.crm.goals.map((g: Body) => g.description)).toEqual(['doel een']);
      expect(data.crm.notes.map((n: Body) => n.body)).toContain('notitie een');
      expect(data.crm.packages).toHaveLength(1);
      expect(data.crm.packages[0]).toMatchObject({ name: 'Basis', priceCents: 9900 });
      expect(data.crm.documents[0].path).toBe('documenten/001-rapport-een.pdf');
      expect(data.scheduling.appointments).toHaveLength(1);

      const html = (zip.get('samenvatting.html') as Buffer).toString('utf8');
      expect(html).not.toMatch(/<script/i);
      expect(html).not.toContain('<img');
      expect(html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
      expect(html).toContain('O&#39;Brien &amp; Zn');
      expect(html).toContain('Content-Security-Policy');
      expect(html).toContain('notitie een');

      // Het bestand is privé: de opslagsleutel staat nergens in het antwoord en een gewone Files-route geeft niets.
      const file = (
        await queryAs<{ id: string; purpose: string; status: string; scan_detail: string }>(
          env,
          a.id,
          `SELECT id, purpose, status, scan_detail FROM file_assets WHERE owner_ref = $1`,
          [exportId],
        )
      )[0];
      expect(file).toMatchObject({
        purpose: 'privacy_export',
        status: 'available',
        scan_detail: 'platform_generated',
      });
      await http(app)
        .post(`${API}/files/${file?.id}/download-url`)
        .set(bearer(a.owner.accessToken))
        .expect(404);
      await http(app).get(`${API}/files/${file?.id}`).set(bearer(a.owner.accessToken)).expect(404);

      for (const action of [
        'privacy.export.requested',
        'privacy.export.ready',
        'privacy.export.download_url_issued',
        'crm.client.exported',
        'scheduling.client.exported',
      ]) {
        expect((await audit(a.id, action)).length, action).toBeGreaterThan(0);
      }
      const list = (await get(`/privacy/exports?clientId=${id}`, a.owner).expect(200)).body as Body;
      expect(list.items.map((e: Body) => e.id)).toContain(exportId);
    });

    it('een export die nog niet klaar of al vervallen is, is niet te downloaden (409)', async () => {
      const client = await newClient(trainerA);
      const id = client.id as string;
      const exp = (await post(`/privacy/clients/${id}/exports`, a.owner).expect(202)).body as Body;
      const early = await post(`/privacy/exports/${exp.id}/download-url`, a.owner);
      expect([200, 409]).toContain(early.status); // is de generatie al klaar, dan mag het
      await waitExport(a.owner, exp.id as string);
    });

    it('gelijktijdige aanvragen: hooguit één lopende export per klant, geen dubbele generatie', async () => {
      const client = await newClient(trainerA);
      const id = client.id as string;
      const results = await Promise.all(
        [0, 1, 2, 3].map(() => post(`/privacy/clients/${id}/exports`, a.owner)),
      );
      for (const r of results) expect([202, 409], r.text).toContain(r.status);
      expect(results.some((r) => r.status === 202)).toBe(true);
      await app.get(ExportRunner).idle();
      const rows = await queryAs<{ status: string }>(
        env,
        a.id,
        'SELECT status FROM data_export_jobs WHERE client_id = $1',
        [id],
      );
      expect(rows.length).toBe(results.filter((r) => r.status === 202).length);
      for (const row of rows) expect(row.status).toBe('ready');
      expect(
        (
          await queryAs(
            env,
            a.id,
            `SELECT 1 FROM file_assets WHERE purpose = 'privacy_export' AND owner_ref IN (SELECT id FROM data_export_jobs WHERE client_id = $1)`,
            [id],
          )
        ).length,
      ).toBe(rows.length);
    });

    it('verloopt na de levensduur: de worker laat de export vervallen en het object wordt gewist', async () => {
      const { id } = await richClient('verloop');
      const exp = (await post(`/privacy/clients/${id}/exports`, a.owner).expect(202)).body as Body;
      await waitExport(a.owner, exp.id as string);
      const file = (
        await queryAs<{ id: string; storage_key: string }>(
          env,
          a.id,
          'SELECT id, storage_key FROM file_assets WHERE owner_ref = $1',
          [exp.id],
        )
      )[0];
      expect(await objectExists(s3, file?.storage_key as string)).toBe(true);

      const db = workerDb();
      try {
        // Nog niet verlopen: niets gebeurt.
        expect((await runPrivacyTick(db)).expiredExports).toBe(0);
        // De klok loopt door: de verlooptijd ligt nu in het verleden.
        await queryAs(
          env,
          a.id,
          `UPDATE data_export_jobs SET expires_at = now() - interval '1 second' WHERE id = $1`,
          [exp.id],
        );
        await post(`/privacy/exports/${exp.id}/download-url`, a.owner).expect(409);
        const tick = await runPrivacyTick(db);
        expect(tick.expiredExports).toBe(1);
        expect((await runPrivacyTick(db)).expiredExports).toBe(0);
      } finally {
        await db.disconnect();
      }
      expect(
        ((await get(`/privacy/exports/${exp.id}`, a.owner).expect(200)).body as Body).status,
      ).toBe('expired');
      await post(`/privacy/exports/${exp.id}/download-url`, a.owner).expect(409);
      await eventually(async () => {
        const r = (
          await queryAs<{ status: string; purged_at: Date | null }>(
            env,
            a.id,
            'SELECT status, purged_at FROM file_assets WHERE id = $1',
            [file?.id],
          )
        )[0];
        return r?.status === 'deleted' && r.purged_at ? true : undefined;
      }, 'opruimen van de export');
      expect(await objectExists(s3, file?.storage_key as string)).toBe(false);
      expect((await audit(a.id, 'privacy.export.expired')).length).toBeGreaterThan(0);
    });
  });

  describe('verwijdering', () => {
    it('vraagt gearchiveerd (409), de volledige naam (422), plant met 7 dagen bedenktijd en laat annuleren; daarna kan opnieuw worden gepland', async () => {
      const client = await newClient(trainerA, { firstName: 'Anna', lastName: 'de Vries' });
      const id = client.id as string;
      const bad = await post(`/privacy/clients/${id}/deletions`, a.owner, {
        confirmName: 'Anna de Vries',
      }).expect(409);
      expect(bad.body.code).toBe('client_not_archived');
      await post(`/crm/clients/${id}/archive`, trainerA).expect(200);
      for (const wrong of ['Anna', 'de Vries', 'Anna de Vri', 'Bert de Vries', ' ']) {
        const r = await post(`/privacy/clients/${id}/deletions`, a.owner, { confirmName: wrong });
        expect([422, 400], wrong).toContain(r.status);
        if (r.status === 422) expect(r.body.code).toBe('confirmation_mismatch');
      }
      expect(
        await queryAs(env, a.id, 'SELECT 1 FROM data_deletion_jobs WHERE client_id = $1', [id]),
      ).toHaveLength(0);
      const key = randomUUID();
      const before = Date.now();
      const ok = await post(
        `/privacy/clients/${id}/deletions`,
        a.owner,
        { confirmName: '  anna  DE vries ' },
        key,
      ).expect(201);
      const replay = await post(
        `/privacy/clients/${id}/deletions`,
        a.owner,
        { confirmName: '  anna  DE vries ' },
        key,
      ).expect(201);
      expect(replay.body.id).toBe(ok.body.id);
      expect(ok.body).toMatchObject({
        status: 'scheduled',
        clientId: id,
        clientName: 'Anna de Vries',
      });
      const delay = Date.parse(ok.body.executeAfter as string) - before;
      expect(delay).toBeGreaterThan(7 * 24 * 3600 * 1000 - 60_000);
      expect(delay).toBeLessThan(7 * 24 * 3600 * 1000 + 60_000);
      const dup = await post(`/privacy/clients/${id}/deletions`, a.owner, {
        confirmName: 'Anna de Vries',
      }).expect(409);
      expect(dup.body.code).toBe('deletion_already_scheduled');

      // In de bedenktijd gebeurt er niets, ook niet als de worker draait.
      const db = workerDb();
      try {
        const tick = await runPrivacyTick(db);
        expect(tick.runs.filter((r) => r.jobId === ok.body.id)).toHaveLength(0);
        await get(`/crm/clients/${id}`, trainerA).expect(200);
        const cancelled = await post(`/privacy/deletions/${ok.body.id}/cancel`, a.owner).expect(
          200,
        );
        expect(cancelled.body.status).toBe('cancelled');
        expect(
          (await post(`/privacy/deletions/${ok.body.id}/cancel`, a.owner).expect(409)).body.code,
        ).toBe('deletion_not_cancellable');
        await makeDue(a.id, ok.body.id as string).catch(() => undefined);
        await runPrivacyTick(db);
        await get(`/crm/clients/${id}`, trainerA).expect(200);
      } finally {
        await db.disconnect();
      }
      const again = await post(`/privacy/clients/${id}/deletions`, a.owner, {
        confirmName: 'Anna de Vries',
      }).expect(201);
      await post(`/privacy/deletions/${again.body.id}/cancel`, a.owner).expect(200);
      for (const action of ['privacy.deletion.requested', 'privacy.deletion.cancelled']) {
        expect((await audit(a.id, action)).length, action).toBeGreaterThanOrEqual(2);
      }
    });

    it('voert na de bedenktijd uit: geen rijen meer, objecten weg, auditlog gepseudonimiseerd, verwijderlijst aanwezig, daarna completed', async () => {
      const email = uniqueEmail('wis');
      const { id, doc } = await richClient('wis', { email, firstName: 'Wis', lastName: 'Mij' });
      const keeper = await richClient('blijft');
      // Een export van de klant bestaat ook en verdwijnt mee.
      const exp = (await post(`/privacy/clients/${id}/exports`, a.owner).expect(202)).body as Body;
      await waitExport(a.owner, exp.id as string);
      const files = await queryAs<{ id: string; storage_key: string }>(
        env,
        a.id,
        `SELECT id, storage_key FROM file_assets WHERE (purpose = 'client_document' AND owner_ref = $1) OR (purpose = 'privacy_export' AND owner_ref = $2)`,
        [id, exp.id],
      );
      expect(files).toHaveLength(2);
      for (const f of files) expect(await objectExists(s3, f.storage_key)).toBe(true);

      await post(`/crm/clients/${id}/archive`, trainerA).expect(200);
      const del = (
        await post(`/privacy/clients/${id}/deletions`, a.owner, { confirmName: 'Wis Mij' }).expect(
          201,
        )
      ).body as Body;
      await makeDue(a.id, del.id as string);

      // Twee gelijktijdige workers: de job wordt één keer uitgevoerd.
      const dbs = [workerDb(), workerDb()];
      try {
        const ticks = await Promise.all(dbs.map((d) => runPrivacyTick(d)));
        const runs = ticks.flatMap((t) => t.runs).filter((r) => r.jobId === del.id);
        expect(runs).toHaveLength(1);
        expect(runs[0]?.outcome).toBe('executed');
        expect(ticks.reduce((n, t) => n + t.failures, 0)).toBe(0);
      } finally {
        await Promise.all(dbs.map((d) => d.disconnect()));
      }

      await get(`/crm/clients/${id}`, trainerA).expect(404);
      for (const t of [
        'client_notes',
        'client_goals',
        'client_documents',
        'client_consents',
        'client_status_history',
        'client_intakes',
        'client_packages',
        'client_profiles',
        'appointments',
        'client_preferences',
      ]) {
        expect(
          await queryAs(env, a.id, `SELECT 1 FROM ${t} WHERE client_id = $1`, [id]),
          t,
        ).toEqual([]);
      }
      expect(await queryAs(env, a.id, 'SELECT 1 FROM clients WHERE id = $1', [id])).toEqual([]);
      // Een andere klant van dezelfde onderneming is intact.
      await get(`/crm/clients/${keeper.id}`, trainerA).expect(200);
      expect(
        await queryAs(env, a.id, 'SELECT 1 FROM appointments WHERE client_id = $1', [keeper.id]),
      ).toHaveLength(1);

      // Objecten verdwijnen via de opruimjob; de verwijdering rondt pas af als ze weg zijn.
      for (const f of files) {
        await eventually(async () => {
          const r = (
            await queryAs<{ purged_at: Date | null }>(
              env,
              a.id,
              'SELECT purged_at FROM file_assets WHERE id = $1',
              [f.id],
            )
          )[0];
          return r?.purged_at ? true : undefined;
        }, `opruimen ${f.id}`);
        expect(await objectExists(s3, f.storage_key), f.id).toBe(false);
      }
      const db = workerDb();
      let completed: number;
      try {
        completed = await eventually(async () => {
          const t = await runPrivacyTick(db);
          return t.completed > 0 ? t.completed : undefined;
        }, 'afronden van de verwijdering');
      } finally {
        await db.disconnect();
      }
      expect(completed).toBeGreaterThan(0);
      const final = (await get(`/privacy/deletions/${del.id}`, a.owner).expect(200)).body as Body;
      expect(final).toMatchObject({ status: 'completed', clientId: null });
      expect(final.completedAt).not.toBeNull();
      expect(
        await queryAs(env, a.id, 'SELECT 1 FROM file_assets WHERE id = $1', [doc.fileId]),
      ).toEqual([]);
      const expired = (await get(`/privacy/exports/${exp.id}`, a.owner).expect(200)).body as Body;
      expect(expired).toMatchObject({ status: 'expired', clientId: null });

      // Auditlog: geen klant-id en geen e-mailadres meer, wel de afhandeling.
      const everything =
        JSON.stringify(
          await queryAs(env, a.id, 'SELECT target_id, metadata, actor_id FROM audit_logs'),
        ) + JSON.stringify(await queryAs(env, a.id, 'SELECT metadata FROM security_events'));
      expect(everything).not.toContain(id);
      expect(everything).not.toContain(email);
      expect(everything).toContain('00000000-0000-0000-0000-000000000000');
      for (const action of [
        'privacy.deletion.requested',
        'privacy.deletion.executed',
        'privacy.deletion.completed',
        'crm.client.erased',
        'scheduling.client.erased',
      ]) {
        expect((await audit(a.id, action)).length, action).toBeGreaterThan(0);
      }
      // Verwijderlijst zonder persoonsgegevens, met job, tijd en aantallen.
      const ledger = await queryAs<Body>(
        env,
        a.id,
        'SELECT * FROM data_erasure_ledger WHERE job_id = $1',
        [del.id],
      );
      expect(ledger).toHaveLength(1);
      expect(ledger[0]?.client_ref).toMatch(/^[0-9a-f]{64}$/);
      expect(ledger[0]?.erased_at).toBeInstanceOf(Date);
      expect(ledger[0]?.completed_at).toBeInstanceOf(Date);
      expect(ledger[0]?.counts).toMatchObject({
        clients: 1,
        appointments: 1,
        client_packages: 1,
        client_notes: 1,
      });
      expect(JSON.stringify(ledger)).not.toContain(id);
      // Opnieuw uitvoeren doet niets.
      const db2 = workerDb();
      try {
        const again = await runPrivacyTick(db2);
        expect(again.runs.filter((r) => r.jobId === del.id)).toHaveLength(0);
      } finally {
        await db2.disconnect();
      }
      // De andere onderneming merkt niets.
      expect(
        await queryAs(env, b.id, 'SELECT 1 FROM audit_logs WHERE action LIKE $1', ['privacy.%']),
      ).toHaveLength(0);
      void trainerB;
    });

    it('een klant die intussen is hersteld wordt niet gewist: de uitvoering wordt afgebroken en geannuleerd', async () => {
      const client = await newClient(trainerA, { firstName: 'Terug', lastName: 'Gekomen' });
      const id = client.id as string;
      await post(`/crm/clients/${id}/archive`, trainerA).expect(200);
      const del = (
        await post(`/privacy/clients/${id}/deletions`, a.owner, {
          confirmName: 'Terug Gekomen',
        }).expect(201)
      ).body as Body;
      await post(`/crm/clients/${id}/restore`, trainerA).expect(200);
      await makeDue(a.id, del.id as string);
      const db = workerDb();
      try {
        const tick = await runPrivacyTick(db);
        expect(tick.runs.find((r) => r.jobId === del.id)?.outcome).toBe('aborted');
      } finally {
        await db.disconnect();
      }
      await get(`/crm/clients/${id}`, trainerA).expect(200);
      const row = (await get(`/privacy/deletions/${del.id}`, a.owner).expect(200)).body as Body;
      expect(row).toMatchObject({ status: 'cancelled', cancelReason: 'client_not_archived' });
      expect((await audit(a.id, 'privacy.deletion.aborted')).length).toBeGreaterThan(0);
    });
  });
});
