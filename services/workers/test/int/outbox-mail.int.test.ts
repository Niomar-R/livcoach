import { randomBytes } from 'node:crypto';
import {
  createAppDatabase,
  createPlatformDatabase,
  createWorkerDatabase,
} from '@livcoach/database';
import type { AppDatabase, PlatformDatabase, WorkerDatabase } from '@livcoach/database';
import {
  ENTITLEMENT_CHANGED_EVENT,
  entitlementCacheKey,
  parseSecretKey,
  sealSecret,
} from '@livcoach/domain';
import { Redis } from 'ioredis';
import { Queue, QueueEvents, Worker } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getRedisConnection } from '../../src/config.js';
import { createMailProcessor } from '../../src/mail/mail-worker.js';
import type { MailMessage, MailPort } from '../../src/mail/mail.port.js';
import { MAIL_QUEUE, relayOutbox, type MailJobData } from '../../src/outbox/outbox-relay.js';
import { createScratchDatabase, type ScratchDatabase } from './scratch-db.js';

// Echte PostgreSQL en Redis; alleen de SMTP-kant is een fake MailPort.
describe('outbox-relay -> BullMQ -> mailadapter', () => {
  let scratch: ScratchDatabase;
  let app: AppDatabase;
  let relay: WorkerDatabase;
  let platform: PlatformDatabase;
  let tenantId: string;
  const key = parseSecretKey(Buffer.alloc(32, 5).toString('base64'));
  const prefix = `test-${randomBytes(4).toString('hex')}`;
  const connection = getRedisConnection();
  const sent: MailMessage[] = [];
  const fake: MailPort = { send: async (m) => void sent.push(m) };
  let queue: Queue<MailJobData>;
  let worker: Worker<MailJobData>;
  let events: QueueEvents;

  const addEvent = (to: string, template = 'invitation') =>
    app.withTenant(tenantId, (tx) =>
      tx.outboxEvent.create({
        data: {
          tenantId,
          eventType:
            template === 'invitation'
              ? 'identity.invitation.created'
              : 'identity.password_reset.requested',
          payload: {
            template,
            secret: sealSecret(
              JSON.stringify({
                to,
                token: 'tok_' + 'x'.repeat(39),
                tenantName: 'Coaching by Gerr',
                expiresAt: '2030-01-01T00:00:00.000Z',
              }),
              key,
              'outbox.v1',
            ),
          },
        },
      }),
    );

  beforeAll(async () => {
    scratch = await createScratchDatabase();
    app = createAppDatabase(scratch.urls.app);
    relay = createWorkerDatabase(scratch.urls.worker);
    platform = createPlatformDatabase(scratch.urls.platform);
    tenantId = (
      await platform.transaction((tx) =>
        tx.tenant.create({
          data: { name: 'T', slug: `t-${prefix}`, loginCode: prefix, status: 'active' },
        }),
      )
    ).id;
    queue = new Queue<MailJobData>(MAIL_QUEUE, { connection, prefix });
    worker = new Worker<MailJobData>(
      MAIL_QUEUE,
      createMailProcessor(fake, key, 'https://livcoach.test/'),
      {
        connection,
        prefix,
      },
    );
    events = new QueueEvents(MAIL_QUEUE, { connection, prefix });
    await events.waitUntilReady();
  });

  afterAll(async () => {
    await worker?.close();
    await events?.close();
    await queue?.obliterate({ force: true }).catch(() => undefined);
    await queue?.close();
    await app?.disconnect();
    await relay?.disconnect();
    await platform?.disconnect();
    await scratch?.drop();
  });

  it('levert één mail per event, ook bij gelijktijdige en herhaalde relay-runs', async () => {
    await addEvent('klant@example.com');
    await addEvent('trainer@example.com', 'password_reset');

    const counts = await Promise.all([
      relayOutbox(relay, queue),
      relayOutbox(relay, queue),
      relayOutbox(relay, queue),
    ]);
    expect(counts.reduce((a, b) => a + b, 0)).toBe(2);
    expect(await relayOutbox(relay, queue)).toBe(0);

    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('mail niet verstuurd')), 15_000);
      const poll = setInterval(() => {
        if (sent.length >= 2) {
          clearTimeout(t);
          clearInterval(poll);
          resolve();
        }
      }, 50);
    });
    await new Promise((r) => setTimeout(r, 500));
    expect(sent).toHaveLength(2);
    const invitation = sent.find((m) => m.to === 'klant@example.com');
    expect(invitation?.subject).toContain('Coaching by Gerr');
    expect(invitation?.text).toContain('https://livcoach.test/invitations/tok_');
    const reset = sent.find((m) => m.to === 'trainer@example.com');
    expect(reset?.text).toContain('https://livcoach.test/reset-password?token=tok_');
  });

  it('dezelfde event-id opnieuw inplannen (herstart na een mislukte commit) levert geen tweede mail op', async () => {
    const event = await addEvent('dubbel@example.com');
    // Eerste relay-run slaagt in Redis maar de transactie mislukt: het event blijft onverwerkt.
    await expect(
      relay.processOutbox(10, async (evts) => {
        for (const e of evts) {
          const { template, secret } = e.payload as { template: string; secret: string };
          await queue.add(
            'send',
            { eventId: e.id, tenantId: e.tenantId, template, secret },
            { jobId: e.id, removeOnComplete: { age: 3600 } },
          );
        }
        throw new Error('commit mislukt');
      }),
    ).rejects.toThrow('commit mislukt');
    expect(await relayOutbox(relay, queue)).toBe(1);
    await new Promise((r) => setTimeout(r, 1500));
    expect(sent.filter((m) => m.to === 'dubbel@example.com')).toHaveLength(1);
    expect(event.id).toBeTruthy();
  });

  it('subscriptions.entitlement.changed maakt alleen de cache van die onderneming ongeldig; bij een Redis-fout blijft het event staan', async () => {
    const redis = new Redis({
      host: process.env.REDIS_HOST ?? '127.0.0.1',
      port: Number(process.env.REDIS_PORT ?? 6379),
    });
    const cache = {
      invalidate: async (id: string) => void (await redis.del(entitlementCacheKey(id))),
    };
    const otherTenant = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
    try {
      await redis.set(entitlementCacheKey(tenantId), '[]', 'EX', 60);
      await redis.set(entitlementCacheKey(otherTenant), '[]', 'EX', 60);
      const event = await app.withTenant(tenantId, (tx) =>
        tx.outboxEvent.create({
          data: { tenantId, eventType: ENTITLEMENT_CHANGED_EVENT, payload: { moduleKey: 'crm' } },
        }),
      );
      // Een Redis-storing: het event blijft onverwerkt zodat de relay het opnieuw probeert.
      const broken = { invalidate: async () => Promise.reject(new Error('redis weg')) };
      await expect(relayOutbox(relay, queue, 50, broken)).rejects.toThrow('redis weg');
      const pending = await app.withTenant(tenantId, (tx) =>
        tx.outboxEvent.findUniqueOrThrow({ where: { tenantId_id: { tenantId, id: event.id } } }),
      );
      expect(pending.processedAt).toBeNull();
      expect(await redis.exists(entitlementCacheKey(tenantId))).toBe(1);

      expect(await relayOutbox(relay, queue, 50, cache)).toBe(1);
      expect(await redis.exists(entitlementCacheKey(tenantId))).toBe(0);
      expect(await redis.exists(entitlementCacheKey(otherTenant))).toBe(1);
      expect(await relayOutbox(relay, queue, 50, cache)).toBe(0);
    } finally {
      await redis.del(entitlementCacheKey(tenantId), entitlementCacheKey(otherTenant));
      redis.disconnect();
    }
  });

  it('na verwerking staat het geheim niet meer in de database', async () => {
    const rows = await app.withTenant(tenantId, (tx) => tx.outboxEvent.findMany());
    expect(rows.length).toBeGreaterThanOrEqual(3);
    for (const r of rows) {
      expect(r.processedAt).not.toBeNull();
      expect(JSON.stringify(r.payload)).not.toContain('secret');
      expect(JSON.stringify(r.payload)).not.toContain('@example.com');
    }
  });
});
