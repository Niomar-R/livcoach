import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/client.js';

/** Een onverwerkt outbox-event zoals de relay het ziet (alle ondernemingen). */
export interface OutboxEventRecord {
  id: string;
  tenantId: string | null;
  eventType: string;
  version: number;
  payload: Record<string, unknown>;
  createdAt: Date;
}

interface OutboxRow {
  id: string;
  tenant_id: string | null;
  event_type: string;
  version: number;
  payload: Record<string, unknown>;
  created_at: Date;
}

/**
 * Databasetoegang van de relayrol (`livcoach_worker`, D-128): uitsluitend de outbox-relay. De rol
 * heeft geen tabelgrants en alleen EXECUTE op `claim_outbox_events` en `mark_outbox_events_processed`.
 * Tenantwerk van workers blijft via `AppDatabase.withTenant` lopen.
 */
export interface WorkerDatabase {
  /**
   * Outbox-relay: vergrendelt maximaal `limit` onverwerkte events (alle ondernemingen, `FOR UPDATE
   * SKIP LOCKED`), geeft ze aan `handler` en markeert ze als verwerkt, alles in ÉÉN transactie (de
   * vergrendeling geldt tot COMMIT). Faalt `handler`, dan blijven de events onverwerkt.
   * Aflevering is at-least-once; de handler moet idempotent zijn (deterministische job-id).
   * Geeft het aantal verwerkte events terug.
   */
  processOutbox(
    limit: number,
    handler: (events: OutboxEventRecord[]) => Promise<void>,
  ): Promise<number>;
  disconnect(): Promise<void>;
}

export function createWorkerDatabase(
  connectionString: string | undefined = process.env.DATABASE_URL_WORKER,
): WorkerDatabase {
  if (!connectionString) throw new Error('DATABASE_URL_WORKER is not set');
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  return {
    async processOutbox(limit, handler) {
      return prisma.$transaction(
        async (tx) => {
          const rows = await tx.$queryRaw<OutboxRow[]>`SELECT * FROM claim_outbox_events(${limit})`;
          if (rows.length === 0) return 0;
          await handler(
            rows.map((r) => ({
              id: r.id,
              tenantId: r.tenant_id,
              eventType: r.event_type,
              version: r.version,
              payload: r.payload,
              createdAt: r.created_at,
            })),
          );
          const ids = rows.map((r) => r.id);
          await tx.$executeRaw`SELECT mark_outbox_events_processed(${ids}::uuid[])`;
          return rows.length;
        },
        { timeout: 30_000, maxWait: 10_000 },
      );
    },
    disconnect: () => prisma.$disconnect(),
  };
}
