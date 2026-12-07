import { createWorkerDatabase } from '@livcoach/database';
import { entitlementCacheKey, parseSecretKey } from '@livcoach/domain';
import { Redis } from 'ioredis';
import { Queue } from 'bullmq';
import { getRedisConnection } from './config.js';
import { createMailWorker } from './mail/mail-worker.js';
import { SmtpMailAdapter, loadSmtpConfig } from './mail/smtp.adapter.js';
import { MAIL_QUEUE, relayOutbox, type MailJobData } from './outbox/outbox-relay.js';

const connection = getRedisConnection();
// Alleen voor de outbox-relay: rol livcoach_worker (D-128), zonder tabelgrants.
const db = createWorkerDatabase();
const mailQueue = new Queue<MailJobData>(MAIL_QUEUE, { connection });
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
    relayOutbox(db, mailQueue, 50, entitlementCache)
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

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[workers] ${signal} ontvangen, afsluiten`);
  clearInterval(interval);
  await Promise.allSettled([
    mailWorker.close(),
    mailQueue.close(),
    db.disconnect(),
    cacheRedis.quit(),
  ]);
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
