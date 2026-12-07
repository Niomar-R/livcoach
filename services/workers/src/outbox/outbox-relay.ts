import type { OutboxEventRecord, WorkerDatabase } from '@livcoach/database';
import {
  ENTITLEMENT_CHANGED_EVENT,
  FILE_DELETED_EVENT,
  FILE_SCAN_REQUESTED_EVENT,
} from '@livcoach/domain';
import type { Queue } from 'bullmq';
import { FILE_JOB_OPTIONS } from '../files/file-workers.js';
import type { FileJobData } from '../files/file-processors.js';

export const MAIL_QUEUE = 'mail';
/** Eventtypes die een mail opleveren. */
export const MAIL_EVENT_TYPES = new Set([
  'identity.invitation.created',
  'identity.password_reset.requested',
]);

/** Poort naar de entitlement-cache in Redis (sleutel: `entitlementCacheKey`). */
export interface EntitlementCache {
  invalidate(tenantId: string): Promise<void>;
}

/** Queues voor Files: scan na upload en opruimen van verwijderde bestanden. */
export interface FileQueues {
  scan: Queue<FileJobData>;
  purge: Queue<FileJobData>;
}

export interface MailJobData {
  eventId: string;
  tenantId: string | null;
  template: string;
  /** Nog versleuteld (`payload.secret`); de mailworker opent het pas bij het versturen. */
  secret: string;
}

/**
 * Outbox-relay (SAAS_ARCHITECTURE.md §3.3): vergrendelt onverwerkte events (`FOR UPDATE SKIP
 * LOCKED`), zet per event een BullMQ-job met deterministische jobId (= event-id) en markeert het
 * event als verwerkt. Dubbele runs of een herstart leveren geen dubbele job op: dezelfde jobId
 * wordt door BullMQ genegeerd zolang de job bewaard blijft (zie `removeOnComplete`).
 *
 * `files.file.scan_requested` en `files.file.deleted` worden jobs voor de scan- en opruimworker (P2.1).
 *
 * `subscriptions.entitlement.changed` maakt de entitlement-cache van die onderneming ongeldig
 * (SAAS_ARCHITECTURE.md §4.8); idempotent, dus veilig bij herhaalde aflevering. Faalt Redis, dan blijven
 * de events onverwerkt en volgt een nieuwe poging.
 */
export async function relayOutbox(
  db: WorkerDatabase,
  mailQueue: Queue<MailJobData>,
  limit = 50,
  entitlementCache?: EntitlementCache,
  fileQueues?: FileQueues,
): Promise<number> {
  return db.processOutbox(limit, async (events: OutboxEventRecord[]) => {
    for (const event of events) {
      if (
        (event.eventType === FILE_SCAN_REQUESTED_EVENT || event.eventType === FILE_DELETED_EVENT) &&
        event.tenantId &&
        fileQueues
      ) {
        const fileId = (event.payload as { fileId?: unknown }).fileId;
        if (typeof fileId !== 'string') continue;
        const queue =
          event.eventType === FILE_SCAN_REQUESTED_EVENT ? fileQueues.scan : fileQueues.purge;
        // De onderneming komt uit het event (door de API geschreven in dezelfde transactie), nooit uit invoer.
        await queue.add(
          event.eventType === FILE_SCAN_REQUESTED_EVENT ? 'scan' : 'purge',
          { eventId: event.id, tenantId: event.tenantId, fileId },
          { jobId: event.id, ...FILE_JOB_OPTIONS },
        );
        continue;
      }
      if (event.eventType === ENTITLEMENT_CHANGED_EVENT && event.tenantId && entitlementCache) {
        await entitlementCache.invalidate(event.tenantId);
        continue;
      }
      if (!MAIL_EVENT_TYPES.has(event.eventType)) continue;
      const { template, secret } = event.payload as { template?: string; secret?: string };
      if (typeof template !== 'string' || typeof secret !== 'string') continue;
      await mailQueue.add(
        'send',
        { eventId: event.id, tenantId: event.tenantId, template, secret },
        {
          jobId: event.id,
          attempts: 5,
          backoff: { type: 'exponential', delay: 5_000 },
          removeOnComplete: { age: 7 * 24 * 3600 },
          removeOnFail: { age: 30 * 24 * 3600 },
        },
      );
    }
  });
}
