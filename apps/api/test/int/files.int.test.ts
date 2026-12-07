import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  EICAR,
  type FileView,
  type FileWorkers,
  ensureBucket,
  eventually,
  objectExists,
  pdfBytes,
  pngBytes,
  putToSignedUrl,
  queryAs,
  queryPlatform,
  startFileWorkers,
  testS3,
  uploadDocument,
} from './files-world.js';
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
  inviteStaff,
  provisionTenant,
  type Account,
  type Tenant,
} from './world.js';

interface Registered {
  fileId: string;
  upload: { url: string; method: string; headers: Record<string, string>; expiresAt: string };
}

// Echte PostgreSQL, Redis, SeaweedFS en ClamAV; de scan- en opruimworkers van services/workers draaien mee.
describe('Files: uploaden, scannen, downloaden en tenantisolatie (P2.1)', () => {
  let env: TestEnv;
  let app: INestApplication;
  let workers: FileWorkers;
  let admin: { token: string };
  let a: Tenant;
  let b: Tenant;
  let trainerA: Account;
  const s3 = testS3();

  const register = (token: string, body: Record<string, unknown>) =>
    http(app).post(`${API}/files/uploads`).set(bearer(token)).send(body);
  const statusOf = async (token: string, fileId: string): Promise<FileView> =>
    (await http(app).get(`${API}/files/${fileId}`).set(bearer(token)).expect(200)).body as FileView;
  const settled = (token: string, fileId: string) =>
    eventually(async () => {
      const view = await statusOf(token, fileId);
      return ['available', 'rejected'].includes(view.status) ? view : undefined;
    }, `scan van ${fileId}`);
  const dbFile = async (tenantId: string, id: string) =>
    (
      await queryAs<{ status: string; purged_at: Date | null; storage_key: string }>(
        env,
        tenantId,
        `SELECT status, purged_at, storage_key FROM file_assets WHERE id = $1`,
        [id],
      )
    )[0];

  beforeAll(async () => {
    // Korte levensduur voor downloads, zodat het verlopen van een URL te testen is.
    env = await createTestEnv({ FILES_DOWNLOAD_URL_TTL_SECONDS: '2' });
    app = env.app;
    await ensureBucket(s3);
    admin = await platformAdminLogin(app);
    const planId = await createPlan(app, admin.token);
    a = await provisionTenant(env, admin.token, planId, 'files-a');
    b = await provisionTenant(env, admin.token, planId, 'files-b');
    trainerA = await inviteStaff(env, a, 'trainer-a', 'trainer');
    // Workers pas na het uitnodigen: de relay verwerkt (en wist) ook de mail-events van de wereld hierboven.
    workers = await startFileWorkers(env);
  });
  afterAll(async () => {
    await workers?.stop();
    await env?.close();
  });
  // Tellers en blokkades staan in Redis en overleven een testrun: begin altijd schoon.
  beforeEach(async () => flushRateLimits(env.redis));

  describe('registreren en ondertekende upload', () => {
    it('weigert niet-toegestane typen, te grote bestanden en doelen die niet voor tenants zijn', async () => {
      const bad = await register(a.owner.accessToken, {
        purpose: 'document',
        filename: 'x.exe',
        contentType: 'application/x-msdownload',
        sizeBytes: 100,
      }).expect(422);
      expect((bad.body as { code: string }).code).toBe('file_type_not_allowed');
      const svg = await register(a.owner.accessToken, {
        purpose: 'document',
        filename: 'x.svg',
        contentType: 'image/svg+xml',
        sizeBytes: 100,
      }).expect(422);
      expect((svg.body as { code: string }).code).toBe('file_type_not_allowed');
      const big = await register(a.owner.accessToken, {
        purpose: 'document',
        filename: 'x.pdf',
        contentType: 'application/pdf',
        sizeBytes: 11 * 1024 * 1024,
      }).expect(422);
      expect((big.body as { code: string }).code).toBe('file_too_large');
      const logo = await register(a.owner.accessToken, {
        purpose: 'tenant_logo',
        filename: 'l.png',
        contentType: 'image/png',
        sizeBytes: 1000,
      }).expect(422);
      expect((logo.body as { code: string }).code).toBe('purpose_not_allowed');
      await register(a.owner.accessToken, {
        purpose: 'onbekend',
        filename: 'x',
        contentType: 'application/pdf',
        sizeBytes: 1,
      }).expect(400);
      // Onbekende velden worden geweigerd (centrale validatie).
      await register(a.owner.accessToken, {
        purpose: 'document',
        filename: 'x.pdf',
        contentType: 'application/pdf',
        sizeBytes: 5,
        tenantId: b.id,
      }).expect(400);
    });

    it('zonder sessie 401, zonder recht 403 (geen URL uitgegeven)', async () => {
      await http(app).post(`${API}/files/uploads`).send({}).expect(401);
      const denied = await register(trainerA.accessToken, {
        purpose: 'document',
        filename: 'x.pdf',
        contentType: 'application/pdf',
        sizeBytes: 5,
      }).expect(403);
      expect((denied.body as { code: string }).code).toBe('permission_denied');
      // Geen bestand aangemaakt.
      const rows = await queryAs(env, a.id, `SELECT id FROM file_assets WHERE uploaded_by = $1`, [
        trainerA.id,
      ]);
      expect(rows).toHaveLength(0);
    });

    it('de upload-URL zit vast aan type en grootte, en de sleutel is niet raadbaar en begint met de onderneming', async () => {
      const content = pdfBytes();
      const res = await register(a.owner.accessToken, {
        purpose: 'document',
        filename: '../../etc/passwd.pdf',
        contentType: 'application/pdf',
        sizeBytes: content.length,
      }).expect(201);
      const reg = res.body as Registered;
      const url = new URL(reg.upload.url);
      expect(url.searchParams.get('X-Amz-Expires')).toBe('300');
      expect(url.searchParams.get('X-Amz-SignedHeaders')).toContain('content-length');
      expect(reg.upload.headers['Content-Type']).toBe('application/pdf');
      const row = await dbFile(a.id, reg.fileId);
      expect(row?.storage_key).toMatch(
        new RegExp(`^tenants/${a.id}/files/${reg.fileId}-[A-Za-z0-9_-]{32}$`, 'u'),
      );
      expect(url.pathname).toContain(row?.storage_key ?? '?');
      // Weergavenaam is zonder pad opgeslagen en wordt niet in de sleutel gebruikt.
      const meta = await queryAs<{ original_name: string }>(
        env,
        a.id,
        `SELECT original_name FROM file_assets WHERE id = $1`,
        [reg.fileId],
      );
      expect(meta[0]?.original_name).toBe('passwd.pdf');
      // Een andere grootte of een ander type breekt de handtekening.
      expect(
        (await putToSignedUrl(reg.upload, Buffer.concat([content, Buffer.from('x')]))).status,
      ).toBe(403);
      expect((await putToSignedUrl(reg.upload, content, { contentType: 'text/html' })).status).toBe(
        403,
      );
      expect((await putToSignedUrl(reg.upload, content)).status).toBe(200);
      // Een gewijzigd pad (ander object) is niet ondertekend.
      const forged = reg.upload.url.replace(reg.fileId, randomUUID());
      expect((await putToSignedUrl({ ...reg.upload, url: forged }, content)).status).toBe(403);
    });

    it('bevestigen vóór de upload geeft 409 en laat het bestand pending_upload', async () => {
      const res = await register(a.owner.accessToken, {
        purpose: 'document',
        filename: 'leeg.pdf',
        contentType: 'application/pdf',
        sizeBytes: 50,
      }).expect(201);
      const { fileId } = res.body as Registered;
      const conflict = await http(app)
        .post(`${API}/files/${fileId}/complete`)
        .set(bearer(a.owner.accessToken))
        .expect(409);
      expect((conflict.body as { code: string }).code).toBe('upload_missing');
      expect((await dbFile(a.id, fileId))?.status).toBe('pending_upload');
      const notReady = await http(app)
        .post(`${API}/files/${fileId}/download-url`)
        .set(bearer(a.owner.accessToken))
        .expect(409);
      expect((notReady.body as { code: string }).code).toBe('file_not_available');
    });
  });

  describe('scan en beschikbaarheid', () => {
    it('een schoon document wordt beschikbaar; bevestigen is idempotent', async () => {
      const id = await uploadDocument(app, a.owner.accessToken, pdfBytes());
      const again = await http(app)
        .post(`${API}/files/${id}/complete`)
        .set(bearer(a.owner.accessToken))
        .expect(200);
      expect(['scanning', 'available']).toContain((again.body as FileView).status);
      const view = await settled(a.owner.accessToken, id);
      expect(view.status).toBe('available');
      expect(view.scanResult).toBe('clean');
      const events = await queryOwner(
        env.urls.migrate,
        `SELECT 1 FROM outbox_events WHERE event_type = 'files.file.available' AND payload->>'fileId' = $1`,
        [id],
      );
      expect(events.length).toBe(1);
    });

    it('EICAR wordt geweigerd en nooit beschikbaar; het object is uit de opslag', async () => {
      const id = await uploadDocument(app, a.owner.accessToken, EICAR);
      const view = await settled(a.owner.accessToken, id);
      expect(view).toMatchObject({ status: 'rejected', scanResult: 'infected' });
      const row = await eventually(async () => {
        const r = await dbFile(a.id, id);
        return r?.purged_at ? r : undefined;
      }, 'quarantaine');
      expect(await objectExists(s3, row.storage_key)).toBe(false);
      const dl = await http(app)
        .post(`${API}/files/${id}/download-url`)
        .set(bearer(a.owner.accessToken))
        .expect(409);
      expect((dl.body as { details: { status: string } }).details.status).toBe('rejected');
    });

    it('een bestand met een gelogen type (PNG-inhoud, opgegeven als PDF) wordt geweigerd', async () => {
      const id = await uploadDocument(
        app,
        a.owner.accessToken,
        pngBytes(400, 400),
        'application/pdf',
        'factuur.pdf',
      );
      expect(await settled(a.owner.accessToken, id)).toMatchObject({
        status: 'rejected',
        scanResult: 'type_mismatch',
      });
    });
  });

  describe('downloaden: recht per bestand, kortlevende URL', () => {
    let fileId: string;
    beforeAll(async () => {
      fileId = await uploadDocument(app, a.owner.accessToken, pdfBytes());
      await settled(a.owner.accessToken, fileId);
    });

    it('geeft een ondertekende URL die werkt en na de levensduur verloopt; niets in de auditlog dan de uitgifte', async () => {
      const res = await http(app)
        .post(`${API}/files/${fileId}/download-url`)
        .set(bearer(a.owner.accessToken))
        .expect(200);
      const dl = res.body as { url: string; expiresAt: string };
      const got = await fetch(dl.url);
      expect(got.status).toBe(200);
      expect(got.headers.get('content-type')).toBe('application/pdf');
      expect(got.headers.get('content-disposition')).toContain('attachment');
      expect(Buffer.from(await got.arrayBuffer()).equals(pdfBytes())).toBe(true);
      expect(new URL(dl.url).searchParams.get('X-Amz-Expires')).toBe('2');
      await new Promise((r) => setTimeout(r, 3500));
      expect((await fetch(dl.url)).status).toBe(403);
      const audit = await queryAs<{ metadata: unknown }>(
        env,
        a.id,
        `SELECT metadata FROM audit_logs WHERE action = 'files.file.download_url_issued' AND target_id = $1`,
        [fileId],
      );
      expect(audit.length).toBeGreaterThan(0);
      expect(JSON.stringify(audit)).not.toContain('X-Amz');
    });

    it('een andere gebruiker met recht maar zonder verlening ziet het bestand niet (404) tot er een verlening is', async () => {
      await queryOwner(
        env.urls.migrate,
        `
        INSERT INTO role_permissions (id, tenant_id, role_id, permission_id)
        SELECT uuidv7(), r.tenant_id, r.id, p.id FROM roles r, permissions p
        WHERE r.tenant_id = $1 AND r.key = 'trainer' AND p.code IN ('files.files.upload', 'files.files.read')`,
        [a.id],
      );
      for (const key of await env.redis.keys('perm:*')) await env.redis.del(key);
      const none = await http(app)
        .post(`${API}/files/${fileId}/download-url`)
        .set(bearer(trainerA.accessToken))
        .expect(404);
      expect((none.body as { code: string }).code).toBe('not_found');
      await http(app).get(`${API}/files/${fileId}`).set(bearer(trainerA.accessToken)).expect(404);
      const denied = await queryAs(
        env,
        a.id,
        `SELECT 1 FROM security_events WHERE event_type = 'file_access_denied' AND user_id = $1`,
        [trainerA.id],
      );
      expect(denied.length).toBeGreaterThan(0);

      // Verlening op de gebruiker (alleen met files.grants.manage).
      await http(app)
        .post(`${API}/files/${fileId}/grants`)
        .set(bearer(trainerA.accessToken))
        .send({ userId: trainerA.id })
        .expect(403);
      const grant = await http(app)
        .post(`${API}/files/${fileId}/grants`)
        .set(bearer(a.owner.accessToken))
        .send({ userId: trainerA.id })
        .expect(201);
      await http(app)
        .post(`${API}/files/${fileId}/grants`)
        .set(bearer(a.owner.accessToken))
        .send({ userId: trainerA.id })
        .expect(409);
      await http(app)
        .post(`${API}/files/${fileId}/download-url`)
        .set(bearer(trainerA.accessToken))
        .expect(200);
      await http(app)
        .delete(`${API}/files/${fileId}/grants/${(grant.body as { id: string }).id}`)
        .set(bearer(a.owner.accessToken))
        .expect(204);
      await http(app)
        .post(`${API}/files/${fileId}/download-url`)
        .set(bearer(trainerA.accessToken))
        .expect(404);

      // Verlening op een rol; een verlopen verlening telt niet.
      const roleId = (
        await queryOwner<{ id: string }>(
          env.urls.migrate,
          `SELECT id FROM roles WHERE tenant_id = $1 AND key = 'trainer'`,
          [a.id],
        )
      )[0]?.id;
      await http(app)
        .post(`${API}/files/${fileId}/grants`)
        .set(bearer(a.owner.accessToken))
        .send({ roleId, expiresAt: new Date(Date.now() + 2500).toISOString() })
        .expect(201);
      await http(app)
        .post(`${API}/files/${fileId}/download-url`)
        .set(bearer(trainerA.accessToken))
        .expect(200);
      await new Promise((r) => setTimeout(r, 3000));
      await http(app)
        .post(`${API}/files/${fileId}/download-url`)
        .set(bearer(trainerA.accessToken))
        .expect(404);
      // Beide begunstigden tegelijk of geen van beide is ongeldig; een gebruiker van een andere onderneming bestaat niet.
      await http(app)
        .post(`${API}/files/${fileId}/grants`)
        .set(bearer(a.owner.accessToken))
        .send({ userId: trainerA.id, roleId })
        .expect(422);
      await http(app)
        .post(`${API}/files/${fileId}/grants`)
        .set(bearer(a.owner.accessToken))
        .send({ userId: b.owner.id })
        .expect(422);
    });

    it('een uploader met alleen de basisrechten ziet zijn eigen bestand', async () => {
      const own = await uploadDocument(app, trainerA.accessToken, pdfBytes());
      await settled(trainerA.accessToken, own);
      await http(app)
        .post(`${API}/files/${own}/download-url`)
        .set(bearer(trainerA.accessToken))
        .expect(200);
      // Een ander kan zijn upload niet bevestigen.
      const reg = await register(trainerA.accessToken, {
        purpose: 'document',
        filename: 'x.pdf',
        contentType: 'application/pdf',
        sizeBytes: 5,
      }).expect(201);
      await http(app)
        .post(`${API}/files/${(reg.body as Registered).fileId}/complete`)
        .set(bearer(a.owner.accessToken))
        .expect(404);
    });
  });

  describe('tenantisolatie: A kan niets van B', () => {
    let aFile: string;
    let bFile: string;
    beforeAll(async () => {
      aFile = await uploadDocument(app, a.owner.accessToken, pdfBytes());
      bFile = await uploadDocument(app, b.owner.accessToken, pdfBytes());
      await settled(a.owner.accessToken, aFile);
      await settled(b.owner.accessToken, bFile);
    });

    it('met een geldig id van de ander: status, bevestigen, downloaden en verleningen geven 404', async () => {
      const unknown = randomUUID();
      for (const [method, path] of [
        ['get', `/files/${bFile}`],
        ['post', `/files/${bFile}/complete`],
        ['post', `/files/${bFile}/download-url`],
        ['get', `/files/${bFile}/grants`],
      ] as const) {
        const real = await http(app)[method](`${API}${path}`).set(bearer(a.owner.accessToken));
        const fake = await http(app)
          [method](`${API}${path.replace(bFile, unknown)}`)
          .set(bearer(a.owner.accessToken));
        expect(real.status, `${method} ${path}`).toBe(404);
        // Niet te onderscheiden van een bestand dat niet bestaat.
        expect(real.body).toMatchObject({ code: (fake.body as { code: string }).code });
      }
      await http(app)
        .post(`${API}/files/${bFile}/grants`)
        .set(bearer(a.owner.accessToken))
        .send({ userId: a.owner.id })
        .expect(404);
      // En andersom.
      await http(app)
        .post(`${API}/files/${aFile}/download-url`)
        .set(bearer(b.owner.accessToken))
        .expect(404);
    });

    it('de database toont A alleen de eigen bestanden en weigert een rij voor B (RLS)', async () => {
      const seenByA = await queryAs<{ id: string }>(env, a.id, `SELECT id FROM file_assets`);
      expect(seenByA.map((r) => r.id)).toContain(aFile);
      expect(seenByA.map((r) => r.id)).not.toContain(bFile);
      await expect(
        queryAs(
          env,
          a.id,
          `UPDATE file_assets SET status = 'deleted', deleted_at = now() WHERE id = $1`,
          [bFile],
        ),
      ).resolves.toEqual([]);
      expect((await dbFile(b.id, bFile))?.status).toBe('available');
      // Een rij voor een andere onderneming invoegen kan niet.
      await expect(
        queryAs(
          env,
          a.id,
          `INSERT INTO file_assets (id, tenant_id, purpose, owner_module, storage_key, mime_type, size_bytes, uploaded_by_type, uploaded_by)
          VALUES (uuidv7(), $1::uuid, 'document', 'files', $2, 'application/pdf', 5, 'user', uuidv7())`,
          [b.id, `tenants/${b.id}/x`],
        ),
      ).rejects.toThrow(/row-level security/u);
      // Zonder context geen rijen.
      const none = await queryAs(env, randomUUID(), `SELECT id FROM file_assets`);
      expect(none).toEqual([]);
    });
  });

  describe('logo van een onderneming via de Control Plane (D-116)', () => {
    const registerLogo = (tenantId: string, body: Record<string, unknown>, token = admin.token) =>
      http(app)
        .post(`${API}/platform/tenants/${tenantId}/logo/uploads`)
        .set(bearer(token))
        .send(body);

    async function uploadLogo(
      tenantId: string,
      content: Buffer,
      contentType = 'image/png',
    ): Promise<string> {
      const res = await registerLogo(tenantId, {
        filename: 'logo.png',
        contentType,
        sizeBytes: content.length,
      }).expect(201);
      const reg = res.body as Registered;
      expect((await putToSignedUrl(reg.upload, content)).status).toBe(200);
      await http(app)
        .post(`${API}/platform/tenants/${tenantId}/logo/uploads/${reg.fileId}/complete`)
        .set(bearer(admin.token))
        .expect(200);
      return reg.fileId;
    }
    const logoStatus = (tenantId: string, fileId: string) =>
      eventually(async () => {
        const v = (
          await http(app)
            .get(`${API}/platform/tenants/${tenantId}/logo/uploads/${fileId}`)
            .set(bearer(admin.token))
            .expect(200)
        ).body as FileView;
        return ['available', 'rejected'].includes(v.status) ? v : undefined;
      }, 'logo-scan');
    const setLogo = (tenantId: string, fileId: string) =>
      http(app)
        .put(`${API}/platform/tenants/${tenantId}/logo`)
        .set(bearer(admin.token))
        .send({ fileId });

    it('weigert SVG, te grote bestanden en tenanttokens', async () => {
      const svg = await registerLogo(a.id, {
        filename: 'l.svg',
        contentType: 'image/svg+xml',
        sizeBytes: 500,
      }).expect(422);
      expect((svg.body as { code: string }).code).toBe('file_type_not_allowed');
      const big = await registerLogo(a.id, {
        filename: 'l.png',
        contentType: 'image/png',
        sizeBytes: 600 * 1024,
      }).expect(422);
      expect((big.body as { code: string }).code).toBe('file_too_large');
      await registerLogo(
        a.id,
        { filename: 'l.png', contentType: 'image/png', sizeBytes: 10 },
        a.owner.accessToken,
      ).expect(401);
      await registerLogo(randomUUID(), {
        filename: 'l.png',
        contentType: 'image/png',
        sizeBytes: 10,
      }).expect(404);
    });

    it('volledige keten: upload, scan, koppelen, levering vóór en na het inloggen', async () => {
      const png = pngBytes(512, 128);
      const fileId = await uploadLogo(a.id, png);
      expect(await logoStatus(a.id, fileId)).toMatchObject({
        status: 'available',
        scanResult: 'clean',
      });
      await setLogo(a.id, fileId).expect(200);

      const url = `/api/v1/public/tenants/${a.id}/logo/${fileId}`;
      const branding = await http(app)
        .get(`${API}/tenant/branding`)
        .set(bearer(a.owner.accessToken))
        .expect(200);
      expect((branding.body as { logoUrl: string }).logoUrl).toBe(url);
      const lookup = await http(app)
        .post(`${API}/auth/tenant-lookup`)
        .send({ slug: a.slug })
        .expect(200);
      expect((lookup.body as { logoUrl: string }).logoUrl).toBe(url);
      const detail = await http(app)
        .get(`${API}/platform/tenants/${a.id}`)
        .set(bearer(admin.token))
        .expect(200);
      expect((detail.body as { logoUrl: string }).logoUrl).toBe(url);

      // Publieke levering, zonder sessie.
      const img = await http(app)
        .get(url.replace('/api/v1', API))
        .buffer(true)
        .parse((res, cb) => {
          const parts: Buffer[] = [];
          res.on('data', (c: Buffer) => parts.push(c));
          res.on('end', () => {
            cb(null, Buffer.concat(parts));
          });
        })
        .expect(200);
      expect(img.headers['content-type']).toBe('image/png');
      expect((img.body as Buffer).equals(png)).toBe(true);
      expect(img.headers['x-content-type-options']).toBe('nosniff');
      expect(img.headers['content-security-policy']).toContain("default-src 'none'");
      expect(img.headers['cache-control']).toContain('public');
      const etag = img.headers.etag as string;
      expect(etag).toMatch(/^"[0-9a-f]{64}"$/u);
      await http(app).get(url.replace('/api/v1', API)).set('If-None-Match', etag).expect(304);

      // Een ander bestand of een andere onderneming levert niets: dit is geen toegang tot "alle bestanden".
      await http(app).get(`${API}/public/tenants/${a.id}/logo/${randomUUID()}`).expect(404);
      await http(app).get(`${API}/public/tenants/${b.id}/logo/${fileId}`).expect(404);
      const document = await uploadDocument(app, a.owner.accessToken, pdfBytes());
      await settled(a.owner.accessToken, document);
      await http(app).get(`${API}/public/tenants/${a.id}/logo/${document}`).expect(404);
      // B heeft nog geen logo.
      const bBranding = await http(app)
        .get(`${API}/tenant/branding`)
        .set(bearer(b.owner.accessToken))
        .expect(200);
      expect((bBranding.body as { logoUrl: string | null }).logoUrl).toBeNull();
    });

    it('een tenantgebruiker kan het logo-bestand niet als document downloaden of koppelen', async () => {
      const current = (
        await queryOwner<{ id: string }>(
          env.urls.migrate,
          `SELECT logo_file_id AS id FROM tenant_branding WHERE tenant_id = $1`,
          [a.id],
        )
      )[0]?.id as string;
      await http(app)
        .post(`${API}/files/${current}/download-url`)
        .set(bearer(a.owner.accessToken))
        .expect(404);
      await http(app).get(`${API}/files/${current}`).set(bearer(a.owner.accessToken)).expect(404);
    });

    it('koppelen van een bestand van een andere onderneming, een document, een afgekeurd of onvoltooid bestand wordt geweigerd', async () => {
      const bLogo = await uploadLogo(b.id, pngBytes(512, 128));
      await logoStatus(b.id, bLogo);
      await setLogo(a.id, bLogo).expect(404); // bestaat niet in de context van A
      const doc = await uploadDocument(app, a.owner.accessToken, pdfBytes());
      await settled(a.owner.accessToken, doc);
      await setLogo(a.id, doc).expect(404); // verkeerd doel
      const virus = await uploadLogo(a.id, EICAR);
      expect(await logoStatus(a.id, virus)).toMatchObject({
        status: 'rejected',
        scanResult: 'infected',
      });
      expect(((await setLogo(a.id, virus).expect(409)).body as { code: string }).code).toBe(
        'file_not_available',
      );
      const tiny = await uploadLogo(a.id, pngBytes(100, 100));
      expect(await logoStatus(a.id, tiny)).toMatchObject({
        status: 'rejected',
        scanResult: 'dimensions_invalid',
      });
      const pending = await registerLogo(a.id, {
        filename: 'l.png',
        contentType: 'image/png',
        sizeBytes: 1000,
      }).expect(201);
      await setLogo(a.id, (pending.body as Registered).fileId).expect(409);
      // De database bewaakt hetzelfde, ook buiten de API: een logo moet een beschikbaar logobestand zijn.
      await expect(
        queryPlatform(env, `UPDATE tenant_branding SET logo_file_id = $2 WHERE tenant_id = $1`, [
          a.id,
          virus,
        ]),
      ).rejects.toThrow(/beschikbaar logobestand/u);
    });

    it('vervangen ruimt het oude logo op (oude URL 404, object weg); verwijderen ontkoppelt', async () => {
      const oldId = (
        await queryOwner<{ id: string }>(
          env.urls.migrate,
          `SELECT logo_file_id AS id FROM tenant_branding WHERE tenant_id = $1`,
          [a.id],
        )
      )[0]?.id as string;
      const oldRow = await dbFile(a.id, oldId);
      const next = await uploadLogo(a.id, pngBytes(640, 160));
      await logoStatus(a.id, next);
      await setLogo(a.id, next).expect(200);
      await http(app).get(`${API}/public/tenants/${a.id}/logo/${oldId}`).expect(404);
      await http(app).get(`${API}/public/tenants/${a.id}/logo/${next}`).expect(200);
      const purged = await eventually(async () => {
        const r = await dbFile(a.id, oldId);
        return r?.status === 'deleted' && r.purged_at ? r : undefined;
      }, 'opruimen oud logo');
      expect(await objectExists(s3, purged.storage_key)).toBe(false);
      expect(oldRow?.storage_key).toBe(purged.storage_key);

      await http(app)
        .delete(`${API}/platform/tenants/${a.id}/logo`)
        .set(bearer(admin.token))
        .expect(204);
      await http(app).get(`${API}/public/tenants/${a.id}/logo/${next}`).expect(404);
      const gone = await http(app)
        .get(`${API}/tenant/branding`)
        .set(bearer(a.owner.accessToken))
        .expect(200);
      expect((gone.body as { logoUrl: string | null }).logoUrl).toBeNull();
      const lookup = await http(app)
        .post(`${API}/auth/tenant-lookup`)
        .send({ slug: a.slug })
        .expect(200);
      expect((lookup.body as { logoUrl: string | null }).logoUrl).toBeNull();
      const logAudit = await queryAs<{ action: string }>(
        env,
        a.id,
        `SELECT action FROM audit_logs WHERE tenant_id = $1 AND action LIKE 'platform.tenant.logo.%' ORDER BY occurred_at`,
        [a.id],
      );
      expect(logAudit.map((r) => r.action)).toEqual(
        expect.arrayContaining(['platform.tenant.logo.set', 'platform.tenant.logo.removed']),
      );
    });
  });
});

describe('Files: publieke logolevering is rate limited per IP', () => {
  let env: TestEnv;
  beforeAll(async () => {
    env = await createTestEnv({ RATE_LIMIT_LOGO_IP_MAX: '3' });
  });
  afterAll(async () => {
    await flushRateLimits(env.redis);
    await env?.close();
  });

  it("na de limiet volgt 429 met Retry-After, ook voor onbestaande logo's", async () => {
    await flushRateLimits(env.redis);
    const url = `${API}/public/tenants/${randomUUID()}/logo/${randomUUID()}`;
    for (let i = 0; i < 3; i += 1) await http(env.app).get(url).expect(404);
    const limited = await http(env.app).get(url).expect(429);
    expect(limited.headers['retry-after']).toBeDefined();
  });
});
