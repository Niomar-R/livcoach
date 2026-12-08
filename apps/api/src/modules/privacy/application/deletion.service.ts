import { Inject, Injectable } from '@nestjs/common';
import type { AppDatabase } from '@livcoach/database';
import { deletionExecuteAfter, fullNameMatches, uuidv7 } from '@livcoach/domain';
import {
  ConflictApiException,
  NotFoundApiException,
  UnprocessableApiException,
} from '../../../common/api-exception.js';
import { type Page, type PageQueryDto, paginate } from '../../../common/pagination.js';
import type { AppConfig } from '../../../config/app-config.js';
import {
  type IdempotencyContext,
  IdempotencyService,
  type IdempotentResult,
} from '../../../infrastructure/idempotency.js';
import { APP_CONFIG, APP_DATABASE } from '../../../infrastructure/tokens.js';
import { AuditService } from '../../audit/public/audit.service.js';
import { ClientDirectory } from '../../crm/public/client-directory.js';
import type { DeletionJobView } from './privacy-views.js';

type Row = {
  id: string;
  clientId: string | null;
  status: string;
  requestedAt: Date;
  executeAfter: Date;
  cancelledAt: Date | null;
  cancelReason: string | null;
  attempts: number;
  executedAt: Date | null;
  completedAt: Date | null;
};

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

function toView(row: Row, clientName: string | null): DeletionJobView {
  return {
    id: row.id,
    clientId: row.clientId,
    clientName,
    status: row.status,
    requestedAt: row.requestedAt.toISOString(),
    executeAfter: row.executeAfter.toISOString(),
    cancelledAt: iso(row.cancelledAt),
    cancelReason: row.cancelReason,
    attempts: row.attempts,
    executedAt: iso(row.executedAt),
    completedAt: iso(row.completedAt),
  };
}

function isUniqueViolation(error: unknown): boolean {
  const e = error as { code?: string; message?: string };
  return e.code === 'P2002' || /unique|duplicate key/iu.test(e.message ?? '');
}

/**
 * Verwijderverzoek (SECURITY_PRIVACY.md §8, D-136). Plannen mag alleen voor een gearchiveerde klant (409 anders) en
 * met de volledige naam ter bevestiging (422 bij een afwijking); daarna geldt een bedenktijd (standaard 7 dagen) waarin
 * annuleren kan. Uitvoeren doet uitsluitend de worker (`WorkerDatabase.runNextDeletionJob`): er is bewust geen
 * API-pad dat gegevens wist.
 */
@Injectable()
export class DeletionService {
  constructor(
    @Inject(APP_DATABASE) private readonly db: AppDatabase,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly idempotency: IdempotencyService,
    private readonly audit: AuditService,
    private readonly clients: ClientDirectory,
  ) {}

  request(
    tenantId: string,
    actorId: string,
    clientId: string,
    confirmName: string,
    idem: IdempotencyContext | undefined,
    now: Date = new Date(),
  ): Promise<IdempotentResult<DeletionJobView>> {
    return this.idempotency
      .runInTenant(this.db, tenantId, actorId, idem, async (tx) => {
        const client = await this.clients.require(tx, tenantId, clientId);
        if (!client.archivedAt) {
          throw new ConflictApiException(
            'client_not_archived',
            'Archiveer de klant eerst voordat u de gegevens laat verwijderen.',
          );
        }
        if (!fullNameMatches(confirmName, client.firstName, client.lastName)) {
          throw new UnprocessableApiException(
            'confirmation_mismatch',
            'De ingevoerde naam komt niet overeen met de volledige naam van de klant.',
          );
        }
        const executeAfter = deletionExecuteAfter(now, this.config.privacy.deletionDelaySeconds);
        const row = await tx.dataDeletionJob.create({
          data: {
            id: uuidv7(),
            tenantId,
            clientId,
            requestedBy: actorId,
            requestedAt: now,
            executeAfter,
          },
        });
        await this.audit.log(tx, tenantId, {
          actor: { type: 'user', id: actorId },
          action: 'privacy.deletion.requested',
          target: { type: 'client', id: clientId },
          metadata: { deletionId: row.id, executeAfter: executeAfter.toISOString() },
        });
        return toView(row, `${client.firstName} ${client.lastName}`);
      })
      .catch((error: unknown) => {
        if (isUniqueViolation(error)) {
          throw new ConflictApiException(
            'deletion_already_scheduled',
            'Voor deze klant is al een verwijdering gepland.',
          );
        }
        throw error;
      });
  }

  list(
    tenantId: string,
    query: PageQueryDto & { clientId?: string },
  ): Promise<Page<DeletionJobView>> {
    return this.db.withTenant(tenantId, async (tx) => {
      if (query.clientId) await this.clients.require(tx, tenantId, query.clientId);
      const where = { tenantId, ...(query.clientId ? { clientId: query.clientId } : {}) };
      const page = await paginate(
        query,
        (args) => tx.dataDeletionJob.findMany({ ...args, where, orderBy: { id: 'desc' } }),
        () => tx.dataDeletionJob.count({ where }),
      );
      const ids = [
        ...new Set(page.items.map((r) => r.clientId).filter((x): x is string => x !== null)),
      ];
      const names = ids.length
        ? await this.clients.names(tx, tenantId, ids)
        : new Map<string, string>();
      return {
        ...page,
        items: page.items.map((r) =>
          toView(r, r.clientId ? (names.get(r.clientId) ?? null) : null),
        ),
      };
    });
  }

  get(tenantId: string, deletionId: string): Promise<DeletionJobView> {
    return this.db.withTenant(tenantId, async (tx) => {
      const row = await tx.dataDeletionJob.findFirst({ where: { id: deletionId, tenantId } });
      if (!row) throw new NotFoundApiException();
      const names = row.clientId
        ? await this.clients.names(tx, tenantId, [row.clientId])
        : new Map<string, string>();
      return toView(row, row.clientId ? (names.get(row.clientId) ?? null) : null);
    });
  }

  /** Annuleert een geplande verwijdering in de bedenktijd; daarna (uitvoering gestart) 409. */
  cancel(
    tenantId: string,
    actorId: string,
    deletionId: string,
    idem: IdempotencyContext | undefined,
  ): Promise<IdempotentResult<DeletionJobView>> {
    return this.idempotency.runInTenant(this.db, tenantId, actorId, idem, async (tx) => {
      const row = await tx.dataDeletionJob.findFirst({ where: { id: deletionId, tenantId } });
      if (!row) throw new NotFoundApiException();
      const moved = await tx.dataDeletionJob.updateMany({
        where: { id: deletionId, tenantId, status: 'scheduled' },
        data: {
          status: 'cancelled',
          cancelledAt: new Date(),
          cancelledBy: actorId,
          cancelReason: 'requested',
        },
      });
      if (moved.count !== 1) {
        throw new ConflictApiException(
          'deletion_not_cancellable',
          'Deze verwijdering kan niet meer worden geannuleerd.',
        );
      }
      await this.audit.log(tx, tenantId, {
        actor: { type: 'user', id: actorId },
        action: 'privacy.deletion.cancelled',
        target: row.clientId ? { type: 'client', id: row.clientId } : { type: 'deletion_job' },
        metadata: { deletionId },
      });
      const fresh = await tx.dataDeletionJob.findFirst({ where: { id: deletionId, tenantId } });
      if (!fresh) throw new NotFoundApiException();
      const names = fresh.clientId
        ? await this.clients.names(tx, tenantId, [fresh.clientId])
        : new Map<string, string>();
      return toView(fresh, fresh.clientId ? (names.get(fresh.clientId) ?? null) : null);
    });
  }
}
