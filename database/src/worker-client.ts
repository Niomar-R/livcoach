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

/** Uitkomst van één uitgevoerde verwijderjob (zie `privacy_execute_deletion_job`). */
export interface DeletionRunOutcome {
  jobId: string;
  tenantId: string;
  /** `executed`: gewist (status `purging`); `aborted`: klant niet meer gearchiveerd, niets gewist (job geannuleerd). */
  outcome: 'executed' | 'aborted';
  /** Aantallen per tabel, zonder persoonsgegevens. */
  counts: Record<string, unknown>;
  /** Bestanden die nog uit de opslag moeten (de opruimjob doet dat). */
  fileIds: string[];
}

/**
 * Databasetoegang van de workerrol (`livcoach_worker`, D-128): de outbox-relay en het verwijderproces van
 * Privacy. De rol heeft geen tabelgrants en alleen EXECUTE op `claim_outbox_events`,
 * `mark_outbox_events_processed`, `crm_erase_client`, `scheduling_erase_client` en de `privacy_*`-functies van het
 * verwijderproces (P2.5). Overig tenantwerk van workers loopt via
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
  /**
   * Verwijderproces van Privacy (P2.5, D-136): claimt de volgende verwijderjob die aan de beurt is (`FOR UPDATE
   * SKIP LOCKED`) en voert die in ÉÉN transactie uit (afspraken, dossier, auditlog pseudonimiseren, verwijderlijst,
   * status `purging`). Faalt de uitvoering, dan wordt alles teruggerold en de job op `failed` gezet (met herkansing,
   * zie `privacy_fail_deletion_job`); de fout wordt daarna opnieuw gegooid. Geeft `null` als er niets te doen is.
   * Gelijktijdige aanroepen voeren een job nooit twee keer uit.
   */
  runNextDeletionJob(): Promise<DeletionRunOutcome | null>;
  /** Rondt verwijderingen af waarvan de bestanden uit de opslag zijn; geeft het aantal afgeronde jobs terug. */
  finalizeDeletionJobs(): Promise<number>;
  /** Laat verlopen exports vervallen (bestand gemarkeerd als verwijderd); geeft het aantal vervallen exports terug. */
  expireExportJobs(): Promise<number>;
  disconnect(): Promise<void>;
}

/** Foutcode zonder persoonsgegevens voor `privacy_fail_deletion_job`: de SQLSTATE of de fouttype. */
export function errorCodeOf(error: unknown): string {
  const e = error as { code?: unknown; meta?: { code?: unknown }; name?: unknown };
  const raw = [e?.meta?.code, e?.code, e?.name].find((v) => typeof v === 'string') as
    string | undefined;
  const clean = (raw ?? 'unknown')
    .toLowerCase()
    .replace(/[^a-z0-9_]/gu, '_')
    .slice(0, 64);
  return clean || 'unknown';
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
    async runNextDeletionJob() {
      let claimed: { id: string; tenantId: string } | null = null;
      try {
        return await prisma.$transaction(
          async (tx) => {
            const rows = await tx.$queryRaw<
              { job_id: string; job_tenant_id: string }[]
            >`SELECT * FROM privacy_claim_deletion_job()`;
            const row = rows[0];
            if (!row) return null;
            claimed = { id: row.job_id, tenantId: row.job_tenant_id };
            await tx.$executeRaw`SELECT set_config('app.tenant_id', ${row.job_tenant_id}, true)`;
            const out = await tx.$queryRaw<
              {
                r: {
                  outcome: 'executed' | 'aborted';
                  counts?: Record<string, unknown>;
                  file_ids?: string[];
                };
              }[]
            >`SELECT privacy_execute_deletion_job(${row.job_id}::uuid) AS r`;
            const r = out[0]?.r;
            return {
              jobId: row.job_id,
              tenantId: row.job_tenant_id,
              outcome: r?.outcome ?? 'aborted',
              counts: r?.counts ?? {},
              fileIds: r?.file_ids ?? [],
            } satisfies DeletionRunOutcome;
          },
          { timeout: 60_000, maxWait: 10_000 },
        );
      } catch (error) {
        const failed = claimed as { id: string; tenantId: string } | null;
        if (failed) {
          // De uitvoering is teruggerold; leg de mislukking vast (alleen een foutcode) in een eigen transactie.
          await prisma.$transaction(async (tx) => {
            await tx.$executeRaw`SELECT set_config('app.tenant_id', ${failed.tenantId}, true)`;
            await tx.$executeRaw`SELECT privacy_fail_deletion_job(${failed.id}::uuid, ${errorCodeOf(error)})`;
          });
        }
        throw error;
      }
    },
    async finalizeDeletionJobs() {
      return prisma.$transaction(
        async (tx) => {
          const rows = await tx.$queryRaw<
            { n: number }[]
          >`SELECT privacy_finalize_deletion_jobs() AS n`;
          return rows[0]?.n ?? 0;
        },
        { timeout: 30_000, maxWait: 10_000 },
      );
    },
    async expireExportJobs() {
      return prisma.$transaction(
        async (tx) => {
          const rows = await tx.$queryRaw<{ n: number }[]>`SELECT privacy_expire_exports() AS n`;
          return rows[0]?.n ?? 0;
        },
        { timeout: 30_000, maxWait: 10_000 },
      );
    },
    disconnect: () => prisma.$disconnect(),
  };
}
