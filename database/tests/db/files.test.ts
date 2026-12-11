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

// Echte PostgreSQL, als livcoach_app / livcoach_platform / livcoach_worker (nooit als eigenaar), zonder mocks.
describe('Files: tenantisolatie, levenscyclus en logo-koppeling op databaseniveau (P2.1)', () => {
  let scratch: ScratchDatabase;
  let app: AppDatabase;
  let platform: PlatformDatabase;
  let platformRaw: pg.Pool;
  let workerRaw: pg.Pool;
  let readonlyRaw: pg.Pool;
  let a: string;
  let b: string;
  let userA: string;
  let userB: string;
  let roleA: string;

  const SHA = 'a'.repeat(64);

  /** Registreert een bestand in de status `pending_upload`. */
  async function newFile(
    tenantId: string,
    over: Partial<{
      purpose: string;
      ownerModule: string;
      ownerRef: string | null;
      mimeType: string;
      sizeBytes: number;
    }> = {},
  ) {
    const id = randomUUID();
    await app.withTenant(tenantId, (tx) =>
      tx.fileAsset.create({
        data: {
          id,
          tenantId,
          purpose: over.purpose ?? 'document',
          ownerModule: over.ownerModule ?? 'files',
          ownerRef: over.ownerRef ?? null,
          storageKey: `tenants/${tenantId}/files/${id}-x`,
          mimeType: over.mimeType ?? 'application/pdf',
          sizeBytes: over.sizeBytes ?? 1000,
          uploadedByType: 'user',
          uploadedBy: randomUUID(),
        },
      }),
    );
    return id;
  }
  const toScanning = (tenantId: string, id: string) =>
    app.withTenant(tenantId, (tx) =>
      tx.fileAsset.update({ where: { id }, data: { status: 'scanning' } }),
    );
  const toAvailable = (tenantId: string, id: string) =>
    app.withTenant(tenantId, (tx) =>
      tx.fileAsset.update({
        where: { id },
        data: { status: 'available', scanResult: 'clean', checksum: SHA, scannedAt: new Date() },
      }),
    );
  const newAvailableLogo = async (tenantId: string) => {
    const id = await newFile(tenantId, {
      purpose: 'tenant_logo',
      ownerModule: 'tenants',
      ownerRef: tenantId,
      mimeType: 'image/png',
    });
    await toScanning(tenantId, id);
    await toAvailable(tenantId, id);
    return id;
  };

  beforeAll(async () => {
    scratch = await createScratchDatabase();
    app = createAppDatabase(scratch.urls.app);
    platform = createPlatformDatabase(scratch.urls.platform);
    platformRaw = new pg.Pool({ connectionString: scratch.urls.platform, max: 1 });
    workerRaw = new pg.Pool({ connectionString: scratch.urls.worker, max: 1 });
    readonlyRaw = new pg.Pool({
      connectionString: scratch.urls.app.replace(
        /livcoach_app:livcoach_app_dev/u,
        'livcoach_readonly:livcoach_readonly_dev',
      ),
      max: 1,
    });
    // Het scratch-schema geeft alleen app, platform en worker USAGE; readonly krijgt het hier ook, zodat de test
    // de tabelgrants meet en niet de ontbrekende schematoegang.
    const ownerConn = new pg.Client({ connectionString: scratch.urls.migrate });
    await ownerConn.connect();
    await ownerConn.query('GRANT USAGE ON SCHEMA public TO livcoach_readonly');
    await ownerConn.end();
    const s = uniqueSuffix();
    const make = (label: string) =>
      platform.transaction(async (tx) => {
        const t = await tx.tenant.create({
          data: {
            name: `T ${label}`,
            slug: `${label}-${s}`,
            loginCode: `${label.toUpperCase()}${s}`,
            status: 'active',
          },
        });
        await tx.tenantBranding.create({ data: { tenantId: t.id, primaryColor: '#336699' } });
        await platform.createSystemRolesIn(tx, t.id);
        return t.id;
      });
    a = await make('fa');
    b = await make('fb');
    const mkUser = (tenantId: string, label: string) =>
      app.withTenant(
        tenantId,
        async (tx) =>
          (
            await tx.user.create({
              data: {
                tenantId,
                email: `${label}@example.com`,
                emailNormalized: `${label}@example.com`,
                passwordHash: 'x',
              },
            })
          ).id,
      );
    userA = await mkUser(a, `ua-${s}`);
    userB = await mkUser(b, `ub-${s}`);
    roleA = await app.withTenant(
      a,
      async (tx) => (await tx.role.findFirstOrThrow({ where: { key: 'trainer' } })).id,
    );
  });
  afterAll(async () => {
    await platformRaw?.end();
    await workerRaw?.end();
    await readonlyRaw?.end();
    await app?.disconnect();
    await platform?.disconnect();
    await scratch?.drop();
  });

  describe('isolatie', () => {
    it('A ziet alleen eigen bestanden en verleningen; een id van B geeft niets', async () => {
      const fa = await newFile(a);
      const fb = await newFile(b);
      await app.withTenant(b, (tx) =>
        tx.fileAccessGrant.create({
          data: { tenantId: b, fileId: fb, userId: userB, createdBy: userB },
        }),
      );
      const seen = await app.withTenant(a, async (tx) => ({
        files: await tx.fileAsset.findMany(),
        byId: await tx.fileAsset.findUnique({ where: { id: fb } }),
        grants: await tx.fileAccessGrant.findMany(),
      }));
      expect(seen.files.map((f) => f.id)).toContain(fa);
      expect(seen.files.every((f) => f.tenantId === a)).toBe(true);
      expect(seen.byId).toBeNull();
      expect(seen.grants).toEqual([]);
    });

    it('schrijven voor een andere onderneming mislukt (INSERT, UPDATE en verlening)', async () => {
      const fb = await newFile(b);
      await expect(newFileFor(a, b)).rejects.toThrow(/row-level security|violates/iu);
      const upd = await app.withTenant(a, (tx) =>
        tx.fileAsset.updateMany({ where: { id: fb }, data: { status: 'scanning' } }),
      );
      expect(upd.count).toBe(0);
      await expect(
        app.withTenant(a, (tx) =>
          tx.fileAccessGrant.create({
            data: { tenantId: b, fileId: fb, userId: userB, createdBy: userA },
          }),
        ),
      ).rejects.toThrow();
    });
    async function newFileFor(context: string, target: string) {
      const id = randomUUID();
      await app.withTenant(context, (tx) =>
        tx.fileAsset.create({
          data: {
            id,
            tenantId: target,
            purpose: 'document',
            ownerModule: 'files',
            storageKey: `tenants/${target}/files/${id}-x`,
            mimeType: 'application/pdf',
            sizeBytes: 5,
            uploadedByType: 'user',
            uploadedBy: randomUUID(),
          },
        }),
      );
    }

    it('zonder tenantcontext geen rijen', async () => {
      const raw = new pg.Pool({ connectionString: scratch.urls.app, max: 1 });
      try {
        expect((await raw.query('SELECT count(*)::int AS n FROM file_assets')).rows[0].n).toBe(0);
        expect(
          (await raw.query('SELECT count(*)::int AS n FROM file_access_grants')).rows[0].n,
        ).toBe(0);
      } finally {
        await raw.end();
      }
    });

    it('een verlening aan een gebruiker of rol van een andere onderneming kan niet (samengestelde FK)', async () => {
      const fa = await newFile(a);
      await expect(
        app.withTenant(a, (tx) =>
          tx.fileAccessGrant.create({
            data: { tenantId: a, fileId: fa, userId: userB, createdBy: userA },
          }),
        ),
      ).rejects.toThrow(/foreign key/iu);
      const roleB = await app.withTenant(
        b,
        async (tx) => (await tx.role.findFirstOrThrow({ where: { key: 'trainer' } })).id,
      );
      await expect(
        app.withTenant(a, (tx) =>
          tx.fileAccessGrant.create({
            data: { tenantId: a, fileId: fa, roleId: roleB, createdBy: userA },
          }),
        ),
      ).rejects.toThrow(/foreign key/iu);
    });
  });

  describe('rechten per rol: worker en readonly niets, platform alleen het logo', () => {
    it('livcoach_worker en livcoach_readonly hebben geen enkele grant op beide tabellen', async () => {
      for (const pool of [workerRaw, readonlyRaw]) {
        for (const table of ['file_assets', 'file_access_grants']) {
          await expect(pool.query(`SELECT * FROM ${table}`)).rejects.toThrow(/permission denied/iu);
          await expect(pool.query(`DELETE FROM ${table}`)).rejects.toThrow(/permission denied/iu);
        }
        await expect(pool.query(`UPDATE file_assets SET status = 'deleted'`)).rejects.toThrow(
          /permission denied/iu,
        );
      }
    });

    const insertAs = (purpose: string, tenantId: string, status = 'pending_upload') => {
      const id = randomUUID();
      return platformRaw.query(
        `INSERT INTO file_assets (id, tenant_id, purpose, owner_module, owner_ref, storage_key, mime_type, size_bytes, status, uploaded_by_type, uploaded_by)
         VALUES ($1::uuid, $2::uuid, $3, 'tenants', $2::uuid, $4, 'image/png', 5, $5, 'platform_admin', uuidv7())`,
        [id, tenantId, purpose, `tenants/${tenantId}/files/${id}-p`, status],
      );
    };

    it('livcoach_platform heeft geen enkele grant op file_access_grants', async () => {
      await expect(platformRaw.query('SELECT * FROM file_access_grants')).rejects.toThrow(
        /permission denied/iu,
      );
      await expect(platformRaw.query('DELETE FROM file_access_grants')).rejects.toThrow(
        /permission denied/iu,
      );
      await expect(
        platformRaw.query(
          `INSERT INTO file_access_grants (id, tenant_id, file_id, user_id, created_by) VALUES (uuidv7(), $1::uuid, uuidv7(), uuidv7(), uuidv7())`,
          [a],
        ),
      ).rejects.toThrow(/permission denied/iu);
    });

    it('livcoach_platform ziet alleen bestanden met doel tenant_logo, over alle ondernemingen heen', async () => {
      const doc = await newFile(a);
      const docB = await newFile(b);
      const logoA = await newFile(a, {
        purpose: 'tenant_logo',
        ownerModule: 'tenants',
        ownerRef: a,
        mimeType: 'image/png',
      });
      const logoB = await newFile(b, {
        purpose: 'tenant_logo',
        ownerModule: 'tenants',
        ownerRef: b,
        mimeType: 'image/png',
      });
      const { rows } = await platformRaw.query('SELECT id, purpose FROM file_assets');
      const ids = rows.map((r: { id: string }) => r.id);
      expect(ids).toEqual(expect.arrayContaining([logoA, logoB]));
      expect(ids).not.toContain(doc);
      expect(ids).not.toContain(docB);
      expect(new Set(rows.map((r: { purpose: string }) => r.purpose))).toEqual(
        new Set(['tenant_logo']),
      );
    });

    it('livcoach_platform kan alleen een logo aanmaken, nooit een ander doel', async () => {
      await expect(insertAs('tenant_logo', a)).resolves.toBeDefined();
      await expect(insertAs('document', a)).rejects.toThrow(/row-level security/iu);
      await expect(insertAs('progress_photo', a)).rejects.toThrow(/row-level security/iu);
      // Een nieuw bestand begint altijd als pending_upload: niet direct beschikbaar.
      await expect(insertAs('tenant_logo', a, 'available')).rejects.toThrow(
        /row-level security|check/iu,
      );
    });

    it('livcoach_platform kan geen bestand van een ander doel wijzigen, en een logo alleen in status', async () => {
      const doc = await newFile(a);
      const logo = await newFile(a, {
        purpose: 'tenant_logo',
        ownerModule: 'tenants',
        ownerRef: a,
        mimeType: 'image/png',
      });
      const upd = await platformRaw.query(
        `UPDATE file_assets SET status = 'scanning' WHERE id = $1::uuid`,
        [doc],
      );
      expect(upd.rowCount).toBe(0); // rij is onzichtbaar voor de platformrol
      // Een doel wijzigen naar of van tenant_logo mag niet (kolomgrant en WITH CHECK).
      await expect(
        platformRaw.query(`UPDATE file_assets SET purpose = 'document' WHERE id = $1::uuid`, [
          logo,
        ]),
      ).rejects.toThrow(/permission denied/iu);
      await expect(
        platformRaw.query(`UPDATE file_assets SET storage_key = 'x' WHERE id = $1::uuid`, [logo]),
      ).rejects.toThrow(/permission denied/iu);
      await expect(
        platformRaw.query(`UPDATE file_assets SET tenant_id = $2::uuid WHERE id = $1::uuid`, [
          logo,
          b,
        ]),
      ).rejects.toThrow(/permission denied/iu);
      // Wel toegestaan: status van het logo (pending_upload naar scanning).
      const ok = await platformRaw.query(
        `UPDATE file_assets SET status = 'scanning' WHERE id = $1::uuid`,
        [logo],
      );
      expect(ok.rowCount).toBe(1);
      // Geen DELETE, ook niet op een logo.
      await expect(
        platformRaw.query(`DELETE FROM file_assets WHERE id = $1::uuid`, [logo]),
      ).rejects.toThrow(/permission denied/iu);
    });

    it('de outbox-functie voor het logo geldt alleen voor logobestanden van die onderneming', async () => {
      const doc = await newFile(a);
      const logo = await newFile(a, {
        purpose: 'tenant_logo',
        ownerModule: 'tenants',
        ownerRef: a,
        mimeType: 'image/png',
      });
      await expect(
        platformRaw.query(
          `SELECT emit_logo_file_event($1::uuid, $2::uuid, 'files.file.scan_requested')`,
          [a, doc],
        ),
      ).rejects.toThrow(/not a tenant logo/iu);
      await expect(
        platformRaw.query(
          `SELECT emit_logo_file_event($1::uuid, $2::uuid, 'files.file.scan_requested')`,
          [b, logo],
        ),
      ).rejects.toThrow(/not a tenant logo/iu);
      await expect(
        platformRaw.query(
          `SELECT emit_logo_file_event($1::uuid, $2::uuid, 'identity.invitation.created')`,
          [a, logo],
        ),
      ).rejects.toThrow(/not allowed/iu);
      await expect(
        platformRaw.query(
          `SELECT emit_logo_file_event($1::uuid, $2::uuid, 'files.file.scan_requested')`,
          [a, logo],
        ),
      ).resolves.toBeDefined();
      // De platformrol kan zelf niets in de outbox schrijven of lezen.
      await expect(platformRaw.query('SELECT * FROM outbox_events')).rejects.toThrow(
        /permission denied/iu,
      );
    });

    it('de applicatierol kan bestanden nooit fysiek verwijderen (geen DELETE), verleningen wel intrekken', async () => {
      const f = await newFile(a);
      await expect(
        app.withTenant(a, (tx) => tx.fileAsset.deleteMany({ where: { id: f } })),
      ).rejects.toThrow(/permission denied/iu);
      const g = await app.withTenant(a, (tx) =>
        tx.fileAccessGrant.create({
          data: { tenantId: a, fileId: f, userId: userA, createdBy: userA },
        }),
      );
      const del = await app.withTenant(a, (tx) =>
        tx.fileAccessGrant.deleteMany({ where: { id: g.id } }),
      );
      expect(del.count).toBe(1);
    });

    it('de platformrol ziet het logo-pad ook niet via een functie: de enige functies zijn voor livcoach_app', async () => {
      const { rows } = await platformRaw.query(
        `SELECT proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'public' AND proname IN ('lookup_tenant_logo', 'lookup_tenant_by_slug')
           AND has_function_privilege('livcoach_platform', p.oid, 'EXECUTE')`,
      );
      expect(rows).toEqual([]);
    });
  });

  describe('levenscyclus (CHECK en trigger)', () => {
    it('beschikbaar kan alleen met een schone scan, controlesom en tijdstip', async () => {
      const f = await newFile(a);
      await toScanning(a, f);
      await expect(
        app.withTenant(a, (tx) =>
          tx.fileAsset.update({ where: { id: f }, data: { status: 'available' } }),
        ),
      ).rejects.toThrow(/file_assets_available_check/u);
      await expect(
        app.withTenant(a, (tx) =>
          tx.fileAsset.update({
            where: { id: f },
            data: {
              status: 'available',
              scanResult: 'infected',
              checksum: SHA,
              scannedAt: new Date(),
            },
          }),
        ),
      ).rejects.toThrow(/file_assets_available_check/u);
      await expect(
        app.withTenant(a, (tx) =>
          tx.fileAsset.update({
            where: { id: f },
            data: { status: 'available', scanResult: 'clean', scannedAt: new Date() },
          }),
        ),
      ).rejects.toThrow(/file_assets_available_check/u);
      await toAvailable(a, f);
    });

    it('afgekeurd vraagt een uitkomst die niet clean is', async () => {
      const f = await newFile(a);
      await toScanning(a, f);
      await expect(
        app.withTenant(a, (tx) =>
          tx.fileAsset.update({ where: { id: f }, data: { status: 'rejected' } }),
        ),
      ).rejects.toThrow(/file_assets_rejected_check/u);
      await expect(
        app.withTenant(a, (tx) =>
          tx.fileAsset.update({
            where: { id: f },
            data: { status: 'rejected', scanResult: 'clean' },
          }),
        ),
      ).rejects.toThrow(/file_assets_rejected_check/u);
      await app.withTenant(a, (tx) =>
        tx.fileAsset.update({
          where: { id: f },
          data: { status: 'rejected', scanResult: 'infected', scanDetail: 'Eicar' },
        }),
      );
    });

    it('geen statusovergang buiten pending_upload > scanning > available/rejected > deleted', async () => {
      const f = await newFile(a);
      await expect(toAvailable(a, f)).rejects.toThrow(/statusovergang/u); // pending -> available
      await toScanning(a, f);
      await toAvailable(a, f);
      await expect(
        app.withTenant(a, (tx) =>
          tx.fileAsset.update({ where: { id: f }, data: { status: 'scanning' } }),
        ),
      ).rejects.toThrow(/statusovergang/u);
      await app.withTenant(a, (tx) =>
        tx.fileAsset.update({
          where: { id: f },
          data: { status: 'deleted', deletedAt: new Date() },
        }),
      );
      await expect(toAvailable(a, f)).rejects.toThrow(/statusovergang|onveranderlijk/u); // deleted -> available
      const r = await newFile(a);
      await toScanning(a, r);
      await app.withTenant(a, (tx) =>
        tx.fileAsset.update({
          where: { id: r },
          data: { status: 'rejected', scanResult: 'type_mismatch' },
        }),
      );
      await expect(
        app.withTenant(a, (tx) =>
          tx.fileAsset.update({
            where: { id: r },
            data: { status: 'available', scanResult: 'clean' },
          }),
        ),
      ).rejects.toThrow(/onveranderlijk|statusovergang/u);
    });

    it('doel, onderneming, sleutel, type, grootte, controlesom en uitkomst zijn onveranderlijk', async () => {
      const f = await newFile(a);
      for (const data of [
        { purpose: 'tenant_logo' },
        { ownerModule: 'tenants' },
        { storageKey: `tenants/${a}/files/anders` },
        { mimeType: 'image/png' },
        { sizeBytes: 5 },
        { uploadedBy: randomUUID() },
        { originalName: 'x.pdf' },
      ]) {
        await expect(
          app.withTenant(a, (tx) => tx.fileAsset.update({ where: { id: f }, data })),
          JSON.stringify(data),
        ).rejects.toThrow();
      }
      // Van onderneming wisselen kan ook niet (RLS WITH CHECK).
      await expect(
        app.withTenant(a, (tx) =>
          tx.fileAsset.update({
            where: { id: f },
            data: { tenantId: b, storageKey: `tenants/${b}/files/x` },
          }),
        ),
      ).rejects.toThrow();
      await toScanning(a, f);
      await toAvailable(a, f);
      await expect(
        app.withTenant(a, (tx) =>
          tx.fileAsset.update({ where: { id: f }, data: { checksum: 'b'.repeat(64) } }),
        ),
      ).rejects.toThrow(/controlesom/u);
      await expect(
        app.withTenant(a, (tx) =>
          tx.fileAsset.update({ where: { id: f }, data: { scanResult: 'infected' } }),
        ),
      ).rejects.toThrow();
    });

    it('CHECK-constraints: sleutelprefix, grootte, logo-eigenaar, type en controlesom', async () => {
      const id = randomUUID();
      const base = {
        id,
        tenantId: a,
        purpose: 'document',
        ownerModule: 'files',
        storageKey: `tenants/${a}/files/${id}`,
        mimeType: 'application/pdf',
        sizeBytes: 5,
        uploadedByType: 'user',
        uploadedBy: randomUUID(),
      };
      const create = (over: Record<string, unknown>) =>
        app.withTenant(a, (tx) =>
          tx.fileAsset.create({ data: { ...base, id: randomUUID(), ...over } }),
        );
      await expect(create({ storageKey: `tenants/${b}/files/x` })).rejects.toThrow(
        /file_assets_storage_key_check/u,
      );
      await expect(create({ storageKey: `x/${a}/files/x` })).rejects.toThrow(
        /file_assets_storage_key_check/u,
      );
      await expect(create({ sizeBytes: 0 })).rejects.toThrow(/file_assets_size_check/u);
      await expect(create({ sizeBytes: 104857601 })).rejects.toThrow(/file_assets_size_check/u);
      await expect(
        create({ purpose: 'tenant_logo', ownerModule: 'tenants', ownerRef: b }),
      ).rejects.toThrow(/file_assets_logo_check/u);
      await expect(
        create({ purpose: 'tenant_logo', ownerModule: 'files', ownerRef: a }),
      ).rejects.toThrow(/file_assets_logo_check/u);
      await expect(create({ purpose: 'onbekend' })).rejects.toThrow(/file_assets_purpose_check/u);
      await expect(create({ mimeType: 'Image/PNG' })).rejects.toThrow(
        /file_assets_mime_type_check/u,
      );
      await expect(create({ status: 'available' })).rejects.toThrow(/file_assets_available_check/u);
      await expect(create({ checksum: 'zz' })).rejects.toThrow(/file_assets_checksum_check/u);
      await expect(create({ uploadedByType: 'robot' })).rejects.toThrow(
        /file_assets_uploaded_by_type_check/u,
      );
    });

    it('verlening: precies één begunstigde, geen dubbele verlening', async () => {
      const f = await newFile(a);
      const mk = (data: Record<string, unknown>) =>
        app.withTenant(a, (tx) =>
          tx.fileAccessGrant.create({
            data: { tenantId: a, fileId: f, createdBy: userA, ...data },
          }),
        );
      await expect(mk({})).rejects.toThrow(/file_access_grants_target_check/u);
      await expect(mk({ userId: userA, roleId: roleA })).rejects.toThrow(
        /file_access_grants_target_check/u,
      );
      await mk({ userId: userA });
      await expect(mk({ userId: userA })).rejects.toThrow(/Unique|duplicate/iu);
      await mk({ roleId: roleA, expiresAt: new Date(Date.now() + 60_000) });
      await expect(mk({ roleId: roleA })).rejects.toThrow(/Unique|duplicate/iu);
    });
  });

  describe('logo-koppeling (tenant_branding.logo_file_id)', () => {
    const setLogo = (tenantId: string, fileId: string | null) =>
      platform.transaction((tx) =>
        tx.tenantBranding.update({ where: { tenantId }, data: { logoFileId: fileId } }),
      );

    it('de platformrol kan alleen een beschikbaar logobestand van dezelfde onderneming koppelen', async () => {
      const ok = await newAvailableLogo(a);
      await setLogo(a, ok);
      // Een logo van B in A: foreign key (tenant_id, id).
      const other = await newAvailableLogo(b);
      await expect(setLogo(a, other)).rejects.toThrow(/beschikbaar logobestand|foreign key/iu);
      // Niet beschikbaar.
      const pending = await newFile(a, {
        purpose: 'tenant_logo',
        ownerModule: 'tenants',
        ownerRef: a,
        mimeType: 'image/png',
      });
      await expect(setLogo(a, pending)).rejects.toThrow(/beschikbaar logobestand/u);
      await toScanning(a, pending);
      await app.withTenant(a, (tx) =>
        tx.fileAsset.update({
          where: { id: pending },
          data: { status: 'rejected', scanResult: 'infected' },
        }),
      );
      await expect(setLogo(a, pending)).rejects.toThrow(/beschikbaar logobestand/u);
      // Een document is geen logo.
      const doc = await newFile(a);
      await toScanning(a, doc);
      await toAvailable(a, doc);
      await expect(setLogo(a, doc)).rejects.toThrow(/beschikbaar logobestand/u);
      // Onbekend bestand.
      await expect(setLogo(a, randomUUID())).rejects.toThrow(
        /beschikbaar logobestand|foreign key/iu,
      );
      await setLogo(a, null);
    });

    it('lookup-functies leveren logo_file_id alleen voor een beschikbaar logo; lookup_tenant_logo alleen voor het huidige logo', async () => {
      const logo = await newAvailableLogo(a);
      await setLogo(a, logo);
      const slug = (
        await platform.transaction((tx) => tx.tenant.findUniqueOrThrow({ where: { id: a } }))
      ).slug;
      expect((await app.lookupTenant({ slug }))?.logoFileId).toBe(logo);
      const found = await app.lookupTenantLogo(a, logo);
      expect(found).toMatchObject({ mimeType: 'image/png', checksum: SHA });
      expect(found?.storageKey).toContain(`tenants/${a}/files/`);
      // Een ander bestand van dezelfde onderneming, een ander tenant-id of een onbekend id: niets.
      const second = await newAvailableLogo(a);
      expect(await app.lookupTenantLogo(a, second)).toBeNull();
      expect(await app.lookupTenantLogo(b, logo)).toBeNull();
      expect(await app.lookupTenantLogo(a, randomUUID())).toBeNull();
      // Ontkoppeld: niet meer te leveren.
      await setLogo(a, null);
      expect(await app.lookupTenantLogo(a, logo)).toBeNull();
      expect((await app.lookupTenant({ slug }))?.logoFileId).toBeNull();
    });

    it('een gekoppeld logobestand kan niet verdwijnen zonder ontkoppelen: lookup levert niets zodra het niet meer beschikbaar is', async () => {
      const logo = await newAvailableLogo(a);
      await setLogo(a, logo);
      await app.withTenant(a, (tx) =>
        tx.fileAsset.update({
          where: { id: logo },
          data: { status: 'deleted', deletedAt: new Date() },
        }),
      );
      expect(await app.lookupTenantLogo(a, logo)).toBeNull();
      const slug = (
        await platform.transaction((tx) => tx.tenant.findUniqueOrThrow({ where: { id: a } }))
      ).slug;
      expect((await app.lookupTenant({ slug }))?.logoFileId).toBeNull();
      await setLogo(a, null);
    });
  });

  describe('migratie: rollback van de Files-migraties en herhalen', () => {
    it('down van de veertien migraties herstelt de oude lookup-functies; daarna weer up', async () => {
      const db = await createScratchDatabase();
      try {
        const reverted = await migrateDown(db.urls.migrate, 14);
        expect(reverted).toEqual([
          '20261210120100_exercises_permissions',
          '20261210120000_exercises',
          '20261210090000_appointments_trainer_overlap',
          '20261208140100_privacy_permissions',
          '20261208140000_privacy',
          '20261208080100_packages_scheduling_permissions',
          '20261208080000_packages_scheduling',
          '20261207160200_crm_permissions',
          '20261207160100_crm_files_invitations',
          '20261207160000_crm',
          '20261207150000_platform_password_reset',
          '20261207140200_tenant_logo',
          '20261207140100_files_permissions',
          '20261207140000_files',
        ]);
        const c = new pg.Client({ connectionString: db.urls.platform });
        await c.connect();
        try {
          await expect(c.query(`SELECT * FROM file_assets`)).rejects.toThrow(/does not exist/u);
        } finally {
          await c.end();
        }
        const a2 = createAppDatabase(db.urls.app);
        try {
          // De oude functie (zonder logo_file_id) bestaat weer en werkt.
          expect(await a2.lookupTenant({ slug: 'bestaat-niet' })).toBeNull();
        } finally {
          await a2.disconnect();
        }
        runMigrateDeploy(db.urls.migrate);
        const a3 = createAppDatabase(db.urls.app);
        try {
          expect(await a3.lookupTenant({ slug: 'bestaat-niet' })).toBeNull();
        } finally {
          await a3.disconnect();
        }
      } finally {
        await db.drop();
      }
    });
  });
});
