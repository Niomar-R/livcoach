import { createAppDatabase, createWorkerDatabase } from '@livcoach/database';
import { entitlementCacheKey, parseSecretKey } from '@livcoach/domain';
import { Redis } from 'ioredis';
import { Queue } from 'bullmq';
import { getRedisConnection } from './config.js';
import { ClamAvScanner, loadClamAvConfig } from './files/clamav.adapter.js';
import { FILE_PURGE_QUEUE, FILE_SCAN_QUEUE, type FileJobData } from './files/file-processors.js';
import { createFilePurgeWorker, createFileScanWorker } from './files/file-workers.js';
import { S3ObjectStorage, loadS3Config } from './files/s3.adapter.js';
import { createMailWorker } from './mail/mail-worker.js';
import { SmtpMailAdapter, loadSmtpConfig } from './mail/smtp.adapter.js';
import { runPrivacyTick } from './privacy/privacy-runner.js';
import { MAIL_QUEUE, relayOutbox, type MailJobData } from './outbox/outbox-relay.js';

const connection = getRedisConnection();
// Alleen voor de outbox-relay: rol livcoach_worker (D-128), zonder tabelgrants.
const db = createWorkerDatabase();
const mailQueue = new Queue<MailJobData>(MAIL_QUEUE, { connection });
const fileQueues = {
  scan: new Queue<FileJobData>(FILE_SCAN_QUEUE, { connection }),
  purge: new Queue<FileJobData>(FILE_PURGE_QUEUE, { connection }),
};
// Bestandsverwerking (P2.1): tenantwerk als livcoach_app met de onderneming uit het event; de scanner
// is clamd, de opslag de privé-S3. Zonder bereikbare scanner komt geen bestand beschikbaar.
const appDb = createAppDatabase();
const storage = new S3ObjectStorage(loadS3Config());
const scanner = new ClamAvScanner(loadClamAvConfig());
const fileDeps = { db: appDb, storage, scanner, log: (m: string) => console.log(`[workers] ${m}`) };
const scanWorker = createFileScanWorker(connection, fileDeps);
const purgeWorker = createFilePurgeWorker(connection, fileDeps);
for (const worker of [scanWorker, purgeWorker]) {
  worker.on('failed', (job, error) =>
    console.error(
      `[workers] bestandsjob ${job?.id ?? '?'} (poging ${String(job?.attemptsMade ?? '?')}) mislukt: ${error.message}`,
    ),
  );
}
const cacheRedis = new Redis({
  host: process.env.REDIS_HOST ?? '127.0.0.1',
  port: Number(process.env.REDIS_PORT ?? 6379),
  ...(process.env.REDIS_PASSWORD ? { password: process.env.REDIS_PASSWORD } : {}),
});
const entitlementCache = {
  invalidate: async (tenantId: string): Promise<void> => {
    await cacheRedis.del(entitlementCacheKey(tenantId));
  },
};
const outboxKey = parseSecretKey(process.env.OUTBOX_SECRET_KEY, 'OUTBOX_SECRET_KEY');
const baseUrl = process.env.PUBLIC_BASE_URL ?? 'http://localhost:3000';
const mailWorker = createMailWorker(
  connection,
  SmtpMailAdapter.fromConfig(loadSmtpConfig()),
  outboxKey,
  baseUrl,
);
mailWorker.on('failed', (job, error) =>
  console.error(`[workers] mailjob ${job?.id ?? '?'} mislukt: ${error.message}`),
);

console.log('[workers] gestart');

let shuttingDown = false;
let relaying = false;
const interval = setInterval(
  () => {
    if (relaying || shuttingDown) return;
    relaying = true;
    relayOutbox(db, mailQueue, 50, entitlementCache, fileQueues)
      .catch((error: unknown) =>
        console.error(
          `[workers] outbox-relay mislukt: ${error instanceof Error ? error.message : 'onbekend'}`,
        ),
      )
      .finally(() => {
        relaying = false;
      });
  },
  Number(process.env.OUTBOX_POLL_MS ?? 2000),
);

// Privacy (P2.5): verwijderingen uitvoeren en afronden, verlopen exports laten vervallen. Alles via de
// SECURITY DEFINER-functies van de workerrol; gelijktijdige workers claimen met FOR UPDATE SKIP LOCKED.
let privacyRunning = false;
const privacyInterval = setInterval(
  () => {
    if (privacyRunning || shuttingDown) return;
    privacyRunning = true;
    runPrivacyTick(db, { log: (m) => console.log(`[workers] ${m}`) })
      .catch((error: unknown) =>
        console.error(
          `[workers] privacy-ronde mislukt: ${error instanceof Error ? error.message : 'onbekend'}`,
        ),
      )
      .finally(() => {
        privacyRunning = false;
      });
  },
  Number(process.env.PRIVACY_POLL_MS ?? 30_000),
);

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[workers] ${signal} ontvangen, afsluiten`);
  clearInterval(interval);
  clearInterval(privacyInterval);
  await Promise.allSettled([
    mailWorker.close(),
    scanWorker.close(),
    purgeWorker.close(),
    mailQueue.close(),
    fileQueues.scan.close(),
    fileQueues.purge.close(),
    db.disconnect(),
    appDb.disconnect(),
    cacheRedis.quit(),
  ]);
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
