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

/** Uitkomst van het fysiek wissen van één klant (zie `crm_erase_client`). */
export interface CrmEraseOutcome {
  /** Aantal gewiste rijen per tabel (alle numerieke velden). */
  deleted: Record<string, number>;
  /** Bestanden die als verwijderd zijn gemarkeerd; de opruimjob verwijdert de objecten via het outbox-event. */
  fileIds: string[];
}

/** Uitkomst van het fysiek wissen van de afspraken van één klant (zie `scheduling_erase_client`). */
export interface SchedulingEraseOutcome {
  appointments: number;
}

/**
 * Databasetoegang van de workerrol (`livcoach_worker`, D-128): de outbox-relay en het verwijderproces van
 * Privacy. De rol heeft geen tabelgrants en alleen EXECUTE op `claim_outbox_events`,
 * `mark_outbox_events_processed`, `crm_erase_client` en `scheduling_erase_client`. Overig tenantwerk van workers loopt via
 * `AppDatabase.withTenant`.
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
  /**
   * Wist alle CRM-gegevens van één klant fysiek en onomkeerbaar (D-124). Alleen aan te roepen door het
   * verwijderproces van Privacy (P2.5), nooit vanuit een API-request: de API-rol mag de functie niet
   * uitvoeren. De tenantcontext wordt hier transactielokaal gezet; de functie begrenst alles tot die tenant.
   */
  eraseCrmClient(tenantId: string, clientId: string): Promise<CrmEraseOutcome>;
  /**
   * Wist alle afspraken van één klant (module Scheduling, D-124). Zelfde regels als `eraseCrmClient`. VOLGORDE:
   * eerst dit, daarna `eraseCrmClient`; afspraken verwijzen naar het dossier, dus de omgekeerde volgorde faalt dicht.
   */
  eraseSchedulingClient(tenantId: string, clientId: string): Promise<SchedulingEraseOutcome>;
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
    async eraseCrmClient(tenantId, clientId) {
      return prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
          const rows = await tx.$queryRaw<
            { r: Record<string, number | string[]> }[]
          >`SELECT crm_erase_client(${clientId}::uuid) AS r`;
          const { file_ids: fileIds = [], ...counts } = rows[0]?.r ?? {};
          return {
            deleted: counts as Record<string, number>,
            fileIds: fileIds as string[],
          };
        },
        { timeout: 30_000, maxWait: 10_000 },
      );
    },
    async eraseSchedulingClient(tenantId, clientId) {
      return prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
          const rows = await tx.$queryRaw<
            { r: { appointments: number } }[]
          >`SELECT scheduling_erase_client(${clientId}::uuid) AS r`;
          return { appointments: rows[0]?.r.appointments ?? 0 };
        },
        { timeout: 30_000, maxWait: 10_000 },
      );
    },
    disconnect: () => prisma.$disconnect(),
  };
}
