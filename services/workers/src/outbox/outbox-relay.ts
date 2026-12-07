import type { OutboxEventRecord, WorkerDatabase } from '@livcoach/database';
import type { Queue } from 'bullmq';

export const MAIL_QUEUE = 'mail';
/** Eventtypes die een mail opleveren. */
export const MAIL_EVENT_TYPES = new Set([
  'identity.invitation.created',
  'identity.password_reset.requested',
]);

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
 */
export async function relayOutbox(
  db: WorkerDatabase,
  mailQueue: Queue<MailJobData>,
  limit = 50,
): Promise<number> {
  return db.processOutbox(limit, async (events: OutboxEventRecord[]) => {
    for (const event of events) {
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
