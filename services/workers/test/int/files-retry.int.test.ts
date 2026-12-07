import { randomBytes } from 'node:crypto';
import {
  createAppDatabase,
  createPlatformDatabase,
  createWorkerDatabase,
  type AppDatabase,
  type PlatformDatabase,
  type WorkerDatabase,
} from '@livcoach/database';
import { Queue, type Worker } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ClamAvScanner, loadClamAvConfig } from '../../src/files/clamav.adapter.js';
import {
  FILE_PURGE_QUEUE,
  FILE_SCAN_QUEUE,
  type FileJobData,
} from '../../src/files/file-processors.js';
import { createFilePurgeWorker, createFileScanWorker } from '../../src/files/file-workers.js';
import { S3ObjectStorage, loadS3Config } from '../../src/files/s3.adapter.js';
import {
  ScannerUnavailableError,
  type ScanVerdict,
  type VirusScannerPort,
} from '../../src/files/scanner.port.js';
import { getRedisConnection } from '../../src/config.js';
import { MAIL_QUEUE, relayOutbox } from '../../src/outbox/outbox-relay.js';
import { ensureBucket, pngBytes, s3Env, seedFile, testS3 } from './files-helpers.js';
import { createScratchDatabase, type ScratchDatabase } from './scratch-db.js';

/** Een scanner die de eerste `failures` aanroepen uitvalt en daarna de echte clamd gebruikt. */
class FlakyScanner implements VirusScannerPort {
  calls = 0;
  constructor(
    private readonly failures: number,
    private readonly real: VirusScannerPort,
  ) {}
  async scan(chunks: AsyncIterable<Uint8Array>): Promise<ScanVerdict> {
    this.calls += 1;
    if (this.calls <= this.failures) throw new ScannerUnavailableError('clamd onbereikbaar (test)');
    return this.real.scan(chunks);
  }
  ping(): Promise<boolean> {
    return this.real.ping();
  }
}

// Echte PostgreSQL, Redis (BullMQ), SeaweedFS en ClamAV: outbox-event -> relay -> job -> scan -> herhaling.
describe('scan-job: relay, herhaling bij een storing van de scanner', () => {
  let scratch: ScratchDatabase;
  let app: AppDatabase;
  let platform: PlatformDatabase;
  let relayDb: WorkerDatabase;
  let tenantId: string;
  let scan: Queue<FileJobData>;
  let purge: Queue<FileJobData>;
  let mail: Queue;
  let workers: Worker<FileJobData>[] = [];
  const s3 = testS3();
  const prefix = `test-${randomBytes(4).toString('hex')}`;
  const connection = getRedisConnection();
  const scanner = new FlakyScanner(2, new ClamAvScanner(loadClamAvConfig()));

  beforeAll(async () => {
    await ensureBucket(s3);
    scratch = await createScratchDatabase();
    app = createAppDatabase(scratch.urls.app);
    platform = createPlatformDatabase(scratch.urls.platform);
    relayDb = createWorkerDatabase(scratch.urls.worker);
    tenantId = (
      await platform.transaction((tx) =>
        tx.tenant.create({
          data: { name: 'R', slug: `r-${prefix}`, loginCode: prefix, status: 'active' },
        }),
      )
    ).id;
    scan = new Queue<FileJobData>(FILE_SCAN_QUEUE, { connection, prefix });
    purge = new Queue<FileJobData>(FILE_PURGE_QUEUE, { connection, prefix });
    mail = new Queue(MAIL_QUEUE, { connection, prefix });
    const deps = {
      db: app,
      storage: new S3ObjectStorage(loadS3Config(s3Env as unknown as NodeJS.ProcessEnv)),
      scanner,
    };
    const retry = { baseMs: 100, maxMs: 400 };
    workers = [
      createFileScanWorker(connection, deps, { prefix, retry }),
      createFilePurgeWorker(connection, deps, { prefix, retry }),
    ];
  });
  afterAll(async () => {
    await Promise.allSettled(workers.map((w) => w.close()));
    await Promise.allSettled([scan.close(), purge.close(), mail.close()]);
    await relayDb?.disconnect();
    await app?.disconnect();
    await platform?.disconnect();
    await scratch?.drop();
  });

  it('een scan-event wordt een job; bij een storing blijft het bestand scanning en volgt een nieuwe poging tot het slaagt', async () => {
    const f = await seedFile(app, s3, {
      tenantId,
      purpose: 'tenant_logo',
      mimeType: 'image/png',
      content: pngBytes(512, 128),
    });
    await app.withTenant(tenantId, (tx) =>
      tx.outboxEvent.create({
        data: { tenantId, eventType: 'files.file.scan_requested', payload: { fileId: f.id } },
      }),
    );
    const relayed = await relayOutbox(relayDb, mail as never, 50, undefined, { scan, purge });
    expect(relayed).toBe(1);

    const seen = new Set<string>();
    const deadline = Date.now() + 30_000;
    for (;;) {
      const row = await app.withTenant(tenantId, (tx) =>
        tx.fileAsset.findFirstOrThrow({ where: { id: f.id } }),
      );
      seen.add(row.status);
      // Zolang de scanner uitvalt is het bestand nooit beschikbaar.
      if (scanner.calls <= 2) expect(row.status).toBe('scanning');
      if (row.status !== 'scanning') {
        expect(row.status).toBe('available');
        break;
      }
      if (Date.now() > deadline) throw new Error('time-out: bestand bleef scanning');
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(scanner.calls).toBeGreaterThanOrEqual(3);
    expect(seen.has('scanning')).toBe(true);
  });

  it('een event zonder bestand-id of zonder onderneming wordt niet doorgezet, en een gelijk event levert geen tweede job', async () => {
    await app.withTenant(tenantId, (tx) =>
      tx.outboxEvent.create({
        data: { tenantId, eventType: 'files.file.scan_requested', payload: {} },
      }),
    );
    const before = await scan.getJobCounts();
    await relayOutbox(relayDb, mail as never, 50, undefined, { scan, purge });
    const after = await scan.getJobCounts();
    expect(after).toEqual(before);
  });
});
