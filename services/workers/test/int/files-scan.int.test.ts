import { randomBytes } from 'node:crypto';
import { HeadObjectCommand } from '@aws-sdk/client-s3';
import {
  createAppDatabase,
  createPlatformDatabase,
  type AppDatabase,
  type PlatformDatabase,
} from '@livcoach/database';
import type { Job } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ClamAvScanner, loadClamAvConfig, parseReply } from '../../src/files/clamav.adapter.js';
import {
  type FileJobData,
  createPurgeProcessor,
  createScanProcessor,
} from '../../src/files/file-processors.js';
import { S3ObjectStorage, loadS3Config } from '../../src/files/s3.adapter.js';
import {
  ScannerUnavailableError,
  type ScanVerdict,
  type VirusScannerPort,
} from '../../src/files/scanner.port.js';
import {
  EICAR,
  ensureBucket,
  pdfBytes,
  pngBytes,
  s3Env,
  seedFile,
  testS3,
} from './files-helpers.js';
import { createScratchDatabase, type ScratchDatabase } from './scratch-db.js';

const job = (tenantId: string, fileId: string): Job<FileJobData> =>
  ({ data: { eventId: 'e', tenantId, fileId } }) as Job<FileJobData>;

// Echte PostgreSQL, SeaweedFS (S3) en ClamAV; geen mocks behalve een scanner die expres uitvalt.
describe('bestandsscan (ClamAV, magic bytes, grootte, afmetingen)', () => {
  let scratch: ScratchDatabase;
  let app: AppDatabase;
  let platform: PlatformDatabase;
  const s3 = testS3();
  const storage = new S3ObjectStorage({ ...loadS3Config(s3Env as unknown as NodeJS.ProcessEnv) });
  const clam = new ClamAvScanner(loadClamAvConfig());
  let a: string;
  let b: string;
  const prefix = randomBytes(3).toString('hex');

  const scanProcessor = (scanner: VirusScannerPort = clam) =>
    createScanProcessor({ db: app, storage, scanner });
  const fileOf = (tenantId: string, id: string) =>
    app.withTenant(tenantId, (tx) => tx.fileAsset.findFirstOrThrow({ where: { id } }));
  const exists = async (key: string): Promise<boolean> =>
    s3
      .send(new HeadObjectCommand({ Bucket: s3Env.S3_BUCKET, Key: key }))
      .then(() => true)
      .catch(() => false);

  beforeAll(async () => {
    await ensureBucket(s3);
    scratch = await createScratchDatabase();
    app = createAppDatabase(scratch.urls.app);
    platform = createPlatformDatabase(scratch.urls.platform);
    const make = (label: string) =>
      platform.transaction(
        async (tx) =>
          (
            await tx.tenant.create({
              data: {
                name: label,
                slug: `${label}-${prefix}`,
                loginCode: `${label}${prefix}`,
                status: 'active',
              },
            })
          ).id,
      );
    a = await make('fa');
    b = await make('fb');
  });
  afterAll(async () => {
    await app?.disconnect();
    await platform?.disconnect();
    await scratch?.drop();
  });

  it('clamd is bereikbaar en ziet de EICAR-teststring als virus', async () => {
    expect(await clam.ping()).toBe(true);
    async function* once(): AsyncGenerator<Uint8Array> {
      yield EICAR;
    }
    const verdict = await clam.scan(once());
    expect(verdict.clean).toBe(false);
    expect(verdict).toMatchObject({ signature: expect.stringContaining('Eicar') as string });
  });

  it('parseReply: OK, FOUND en alles anders is een storing', () => {
    expect(parseReply('stream: OK\0')).toEqual({ clean: true });
    expect(parseReply('stream: Win.Test.EICAR_HDB-1 FOUND\0')).toEqual({
      clean: false,
      signature: 'Win.Test.EICAR_HDB-1',
    });
    expect(() => parseReply('INSTREAM size limit exceeded. ERROR\0')).toThrow(
      ScannerUnavailableError,
    );
    expect(() => parseReply('')).toThrow(ScannerUnavailableError);
  });

  it('een schoon logo wordt beschikbaar, met SHA-256 en een event', async () => {
    const png = pngBytes(512, 128);
    const f = await seedFile(app, s3, {
      tenantId: a,
      purpose: 'tenant_logo',
      mimeType: 'image/png',
      content: png,
    });
    await scanProcessor()(job(a, f.id));
    const row = await fileOf(a, f.id);
    expect(row.status).toBe('available');
    expect(row.scanResult).toBe('clean');
    expect(row.checksum).toMatch(/^[0-9a-f]{64}$/u);
    expect(row.scannedAt).not.toBeNull();
    const events = await app.withTenant(a, (tx) =>
      tx.outboxEvent.findMany({ where: { eventType: 'files.file.available' } }),
    );
    expect(events.some((e) => (e.payload as { fileId: string }).fileId === f.id)).toBe(true);
    expect(await exists(f.key)).toBe(true);
  });

  it('EICAR wordt geweigerd en het object uit de opslag verwijderd (quarantaine)', async () => {
    const f = await seedFile(app, s3, {
      tenantId: a,
      purpose: 'document',
      mimeType: 'application/pdf',
      content: EICAR,
    });
    await scanProcessor()(job(a, f.id));
    const row = await fileOf(a, f.id);
    expect(row.status).toBe('rejected');
    expect(row.scanResult).toBe('infected');
    expect(row.scanDetail).toContain('Eicar');
    expect(row.purgedAt).not.toBeNull();
    expect(await exists(f.key)).toBe(false);
  });

  it('een bestand dat liegt over zijn type (extensie/opgegeven type) wordt geweigerd', async () => {
    // Opgegeven als PNG, maar het is een PDF.
    const lie = await seedFile(app, s3, {
      tenantId: a,
      purpose: 'document',
      mimeType: 'image/png',
      content: pdfBytes(),
    });
    await scanProcessor()(job(a, lie.id));
    expect(await fileOf(a, lie.id)).toMatchObject({
      status: 'rejected',
      scanResult: 'type_mismatch',
    });
    // Opgegeven als PDF, maar het is een PNG.
    const lie2 = await seedFile(app, s3, {
      tenantId: a,
      purpose: 'document',
      mimeType: 'application/pdf',
      content: pngBytes(300, 300),
    });
    await scanProcessor()(job(a, lie2.id));
    expect(await fileOf(a, lie2.id)).toMatchObject({
      status: 'rejected',
      scanResult: 'type_mismatch',
    });
    // Een uitvoerbaar bestand onder een toegestaan type.
    const exe = await seedFile(app, s3, {
      tenantId: a,
      purpose: 'document',
      mimeType: 'image/jpeg',
      content: Buffer.from('MZ\x90\x00 niet echt', 'latin1'),
    });
    await scanProcessor()(job(a, exe.id));
    expect(await fileOf(a, exe.id)).toMatchObject({
      status: 'rejected',
      scanResult: 'type_mismatch',
    });
  });

  it('een te groot (of anders dan geregistreerd) object wordt geweigerd zonder scan', async () => {
    const png = pngBytes(512, 128);
    const f = await seedFile(app, s3, {
      tenantId: a,
      purpose: 'tenant_logo',
      mimeType: 'image/png',
      content: png,
      declaredSize: png.length - 3,
    });
    let scanned = false;
    const spy: VirusScannerPort = {
      scan: async () => {
        scanned = true;
        return { clean: true };
      },
      ping: async () => true,
    };
    await scanProcessor(spy)(job(a, f.id));
    expect(await fileOf(a, f.id)).toMatchObject({
      status: 'rejected',
      scanResult: 'size_mismatch',
    });
    expect(scanned).toBe(false);
    // Boven de grens van het doel (logo: 512 KiB), ook als de registratie klopt.
    const big = Buffer.concat([pngBytes(512, 128), Buffer.alloc(600 * 1024)]);
    const g = await seedFile(app, s3, {
      tenantId: a,
      purpose: 'tenant_logo',
      mimeType: 'image/png',
      content: big,
    });
    await scanProcessor()(job(a, g.id));
    expect(await fileOf(a, g.id)).toMatchObject({
      status: 'rejected',
      scanResult: 'size_mismatch',
    });
  });

  it('een logo met onvoldoende of absurde afmetingen wordt geweigerd', async () => {
    for (const [w, h] of [
      [100, 100],
      [8000, 100],
      [512, 4],
    ] as const) {
      const f = await seedFile(app, s3, {
        tenantId: a,
        purpose: 'tenant_logo',
        mimeType: 'image/png',
        content: pngBytes(w, h),
      });
      await scanProcessor()(job(a, f.id));
      expect(await fileOf(a, f.id), `${w.toString()}x${h.toString()}`).toMatchObject({
        status: 'rejected',
        scanResult: 'dimensions_invalid',
      });
    }
  });

  it('een ontbrekend object wordt afgekeurd (object_missing)', async () => {
    const f = await seedFile(app, s3, {
      tenantId: a,
      purpose: 'document',
      mimeType: 'application/pdf',
      content: null,
    });
    await scanProcessor()(job(a, f.id));
    expect(await fileOf(a, f.id)).toMatchObject({
      status: 'rejected',
      scanResult: 'object_missing',
    });
  });

  it('scanner onbereikbaar: de job faalt, het bestand blijft scanning en wordt NIET beschikbaar (geen fail-open)', async () => {
    const down = new ClamAvScanner({ host: '127.0.0.1', port: 1, timeoutMs: 1000 });
    const f = await seedFile(app, s3, {
      tenantId: a,
      purpose: 'tenant_logo',
      mimeType: 'image/png',
      content: pngBytes(512, 128),
    });
    await expect(scanProcessor(down)(job(a, f.id))).rejects.toThrow(ScannerUnavailableError);
    expect(await fileOf(a, f.id)).toMatchObject({
      status: 'scanning',
      scanResult: null,
      checksum: null,
    });
    expect(await exists(f.key)).toBe(true);
    // Een onbegrijpelijk antwoord telt ook als storing.
    const confused: VirusScannerPort = {
      scan: async (): Promise<ScanVerdict> => parseReply('stream: ERROR'),
      ping: async () => false,
    };
    await expect(scanProcessor(confused)(job(a, f.id))).rejects.toThrow(ScannerUnavailableError);
    expect((await fileOf(a, f.id)).status).toBe('scanning');
    // Zodra de scanner terug is, volgt de herhaling en wordt het bestand beschikbaar.
    await scanProcessor()(job(a, f.id));
    expect((await fileOf(a, f.id)).status).toBe('available');
  });

  it('een job met de onderneming van een ander raakt dit bestand niet; een afgehandeld bestand wordt overgeslagen', async () => {
    const f = await seedFile(app, s3, {
      tenantId: a,
      purpose: 'tenant_logo',
      mimeType: 'image/png',
      content: pngBytes(512, 128),
    });
    await scanProcessor()(job(b, f.id)); // onderneming B kent dit bestand niet
    expect((await fileOf(a, f.id)).status).toBe('scanning');
    await scanProcessor()(job(a, f.id));
    let called = false;
    const spy: VirusScannerPort = {
      scan: async () => {
        called = true;
        return { clean: true };
      },
      ping: async () => true,
    };
    await scanProcessor(spy)(job(a, f.id));
    expect(called).toBe(false);
  });

  it('opruimen: alleen een als verwijderd gemarkeerd bestand verliest zijn object', async () => {
    const f = await seedFile(app, s3, {
      tenantId: a,
      purpose: 'tenant_logo',
      mimeType: 'image/png',
      content: pngBytes(512, 128),
    });
    await scanProcessor()(job(a, f.id));
    const purge = createPurgeProcessor({ db: app, storage, scanner: clam });
    await purge(job(a, f.id)); // beschikbaar: blijft staan
    expect(await exists(f.key)).toBe(true);
    await app.withTenant(a, (tx) =>
      tx.fileAsset.update({
        where: { id: f.id },
        data: { status: 'deleted', deletedAt: new Date() },
      }),
    );
    await purge(job(b, f.id)); // verkeerde onderneming: niets
    expect(await exists(f.key)).toBe(true);
    await purge(job(a, f.id));
    expect(await exists(f.key)).toBe(false);
    expect((await fileOf(a, f.id)).purgedAt).not.toBeNull();
  });
});
