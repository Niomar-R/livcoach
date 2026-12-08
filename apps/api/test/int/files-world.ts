import { randomBytes } from 'node:crypto';
import { HeadObjectCommand } from '@aws-sdk/client-s3';
import { CreateBucketCommand, HeadBucketCommand, S3Client } from '@aws-sdk/client-s3';
import { createAppDatabase, createWorkerDatabase } from '@livcoach/database';
import {
  ClamAvScanner,
  S3ObjectStorage,
  createFilePurgeWorker,
  createFileScanWorker,
  loadClamAvConfig,
  loadS3Config,
  relayOutbox,
  FILE_PURGE_QUEUE,
  FILE_SCAN_QUEUE,
  MAIL_QUEUE,
  type FileJobData,
} from '@livcoach/workers/lib';
import { Queue, type Worker } from 'bullmq';
import pg from 'pg';
import { crc32 } from 'node:zlib';
import type { INestApplication } from '@nestjs/common';
import { TEST_ENV, type TestEnv, relayedOutboxSecrets } from './helpers.js';
import { API, bearer, http } from './world.js';

/** Het standaard EICAR-testbestand: onschadelijk, door elke virusscanner als virus herkend. */
export const EICAR = Buffer.from(
  'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*',
  'latin1',
);

export const pdfBytes = (): Buffer =>
  Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');

/** Geldige PNG-structuur met de gevraagde afmetingen (zonder beeldgegevens). */
export function pngBytes(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

export function testS3(): S3Client {
  return new S3Client({
    endpoint: TEST_ENV.S3_ENDPOINT as string,
    region: 'us-east-1',
    forcePathStyle: true,
    credentials: {
      accessKeyId: TEST_ENV.S3_ACCESS_KEY as string,
      secretAccessKey: TEST_ENV.S3_SECRET_KEY as string,
    },
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
}

/** Het aanmaken van de bucket is infrastructuur; de tests doen het alleen als hij nog niet bestaat. */
export async function ensureBucket(s3: S3Client): Promise<void> {
  const bucket = TEST_ENV.S3_BUCKET as string;
  try {
    await s3.send(new HeadBucketCommand({ Bucket: bucket }));
  } catch {
    await s3.send(new CreateBucketCommand({ Bucket: bucket }));
  }
}

export async function objectExists(s3: S3Client, key: string): Promise<boolean> {
  return s3
    .send(new HeadObjectCommand({ Bucket: TEST_ENV.S3_BUCKET as string, Key: key }))
    .then(() => true)
    .catch(() => false);
}

export interface FileWorkers {
  stop(): Promise<void>;
}

/**
 * Draait de ECHTE outbox-relay en scan- en opruimworkers (services/workers) naast de API, op dezelfde
 * testdatabase, met echte ClamAV en SeaweedFS. Zo loopt een bestand door de hele keten.
 */
export async function startFileWorkers(env: TestEnv): Promise<FileWorkers> {
  const prefix = `test-${randomBytes(4).toString('hex')}`;
  const connection = {
    host: process.env.REDIS_HOST ?? '127.0.0.1',
    port: Number(process.env.REDIS_PORT ?? 6379),
    maxRetriesPerRequest: null,
  };
  const relayDb = createWorkerDatabase(env.urls.worker);
  const appDb = createAppDatabase(env.urls.app);
  const queues = {
    scan: new Queue<FileJobData>(FILE_SCAN_QUEUE, { connection, prefix }),
    purge: new Queue<FileJobData>(FILE_PURGE_QUEUE, { connection, prefix }),
  };
  const mailQueue = new Queue(MAIL_QUEUE, { connection, prefix });
  // Bewaart het (versleutelde) geheim van elke doorgezette mail, zodat tests die de mail lezen niet
  // afhangen van wie eerst is: de test of deze meelopende relay.
  const capturingMailQueue = {
    add: (name: string, data: { eventId: string; secret: string }, opts?: unknown) => {
      relayedOutboxSecrets.set(data.eventId, data.secret);
      return mailQueue.add(name, data as never, opts as never);
    },
  };
  const deps = {
    db: appDb,
    storage: new S3ObjectStorage(loadS3Config(TEST_ENV as unknown as NodeJS.ProcessEnv)),
    scanner: new ClamAvScanner(loadClamAvConfig()),
  };
  const retry = { baseMs: 200, maxMs: 1000 };
  const workers: Worker<FileJobData>[] = [
    createFileScanWorker(connection, deps, { prefix, retry }),
    createFilePurgeWorker(connection, deps, { prefix, retry }),
  ];
  let running = false;
  let stopped = false;
  const timer = setInterval(() => {
    if (running || stopped) return;
    running = true;
    relayOutbox(relayDb, capturingMailQueue as never, 50, undefined, queues)
      .catch(() => undefined)
      .finally(() => {
        running = false;
      });
  }, 200);
  return {
    async stop() {
      stopped = true;
      clearInterval(timer);
      await Promise.allSettled([
        ...workers.map((w) => w.close()),
        queues.scan.close(),
        queues.purge.close(),
        mailQueue.close(),
        relayDb.disconnect(),
        appDb.disconnect(),
      ]);
    },
  };
}

/** Wacht tot `read` een waarde teruggeeft die niet `undefined` is (polling, met een tijdslimiet). */
export async function eventually<T>(
  read: () => Promise<T | undefined>,
  what: string,
  timeoutMs = 45_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`time-out: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

export interface FileView {
  id: string;
  status: string;
  scanResult: string | null;
}

/** Uploadt bytes naar een ondertekende URL zoals een client dat doet. */
export async function putToSignedUrl(
  target: { url: string; headers: Record<string, string> },
  body: Buffer,
  overrides: { contentType?: string } = {},
): Promise<Response> {
  return fetch(target.url, {
    method: 'PUT',
    headers: { 'Content-Type': overrides.contentType ?? target.headers['Content-Type'] ?? '' },
    body: new Uint8Array(body),
  });
}

/** Registreert, uploadt en bevestigt een document als de gegeven tenantgebruiker. */
export async function uploadDocument(
  app: INestApplication,
  token: string,
  content: Buffer,
  contentType = 'application/pdf',
  filename = 'rapport.pdf',
): Promise<string> {
  const reg = await http(app)
    .post(`${API}/files/uploads`)
    .set(bearer(token))
    .send({ purpose: 'document', filename, contentType, sizeBytes: content.length })
    .expect(201);
  const body = reg.body as {
    fileId: string;
    upload: { url: string; headers: Record<string, string> };
  };
  const put = await putToSignedUrl(body.upload, content);
  if (!put.ok) throw new Error(`upload mislukt: ${put.status.toString()}`);
  await http(app).post(`${API}/files/${body.fileId}/complete`).set(bearer(token)).expect(200);
  return body.fileId;
}

/**
 * Leest of schrijft als `livcoach_app` met de tenantcontext van één onderneming (RLS geldt volledig).
 * De eigenaar ziet door FORCE RLS bewust geen bestandsrijen; dit is de manier om de database te inspecteren.
 */
export async function queryAs<T extends pg.QueryResultRow = pg.QueryResultRow>(
  env: TestEnv,
  tenantId: string,
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  const client = new pg.Client({ connectionString: env.urls.app });
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
    const { rows } = await client.query<T>(sql, params);
    await client.query('COMMIT');
    return rows;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

/** Voert SQL uit als `livcoach_platform` (de Control Plane-rol), zonder tenantcontext. */
export async function queryPlatform<T extends pg.QueryResultRow = pg.QueryResultRow>(
  env: TestEnv,
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  const client = new pg.Client({ connectionString: env.urls.platform });
  await client.connect();
  try {
    return (await client.query<T>(sql, params)).rows;
  } finally {
    await client.end();
  }
}
