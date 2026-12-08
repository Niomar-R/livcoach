import { Inject, Injectable } from '@nestjs/common';
import type { AppDatabase, TenantTransaction } from '@livcoach/database';
import { uuidv7 } from '@livcoach/domain';
import { ConflictApiException, NotFoundApiException } from '../../../common/api-exception.js';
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
import { FileService } from '../../files/application/file.service.js';
import type { ExportJobView } from './privacy-views.js';
import { ExportRunner } from './export-runner.js';

type JobRow = {
  id: string;
  clientId: string | null;
  status: string;
  fileId: string | null;
  requestedAt: Date;
  startedAt: Date | null;
  readyAt: Date | null;
  expiresAt: Date | null;
  expiredAt: Date | null;
  errorCode: string | null;
};

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

export function toExportView(row: JobRow, sizeBytes: number | null): ExportJobView {
  return {
    id: row.id,
    clientId: row.clientId,
    status: row.status,
    requestedAt: row.requestedAt.toISOString(),
    startedAt: iso(row.startedAt),
    readyAt: iso(row.readyAt),
    expiresAt: iso(row.expiresAt),
    expiredAt: iso(row.expiredAt),
    sizeBytes,
    errorCode: row.errorCode,
  };
}

function isUniqueViolation(error: unknown): boolean {
  const e = error as { code?: string; message?: string };
  return e.code === 'P2002' || /unique|duplicate key/iu.test(e.message ?? '');
}

/**
 * Inzageverzoek (SECURITY_PRIVACY.md §7, D-136): maakt een export van alle gegevens van één klant. Een verzoek is een
 * `data_export_jobs`-rij (status `queued`); de generatie draait daarna in het API-proces (`ExportRunner`), omdat ze de
 * exportpoorten van CRM en Scheduling nodig heeft. De ZIP (`data.json`, `samenvatting.html`, documenten) staat als
 * privé-bestand in de opslag; downloaden kan alleen via een kortlevende ondertekende URL na autorisatie. Na de
 * levensduur (standaard 7 dagen) laat de worker de export vervallen en wist het bestand.
 */
@Injectable()
export class ExportService {
  constructor(
    @Inject(APP_DATABASE) private readonly db: AppDatabase,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly idempotency: IdempotencyService,
    private readonly audit: AuditService,
    private readonly clients: ClientDirectory,
    private readonly files: FileService,
    private readonly runner: ExportRunner,
  ) {}

  /** Vraagt een export aan; 404 voor een klant van een andere onderneming, 409 als er al een export loopt. */
  async request(
    tenantId: string,
    actorId: string,
    clientId: string,
    idem: IdempotencyContext | undefined,
  ): Promise<IdempotentResult<ExportJobView>> {
    const result = await this.idempotency
      .runInTenant(this.db, tenantId, actorId, idem, async (tx) => {
        await this.clients.require(tx, tenantId, clientId);
        const row = await tx.dataExportJob.create({
          data: { id: uuidv7(), tenantId, clientId, requestedBy: actorId },
        });
        await this.audit.log(tx, tenantId, {
          actor: { type: 'user', id: actorId },
          action: 'privacy.export.requested',
          target: { type: 'client', id: clientId },
          metadata: { exportId: row.id },
        });
        return toExportView(row, null);
      })
      .catch((error: unknown) => {
        if (isUniqueViolation(error)) {
          throw new ConflictApiException(
            'export_in_progress',
            'Er loopt al een export voor deze klant.',
          );
        }
        throw error;
      });
    if (!result.replayed) this.runner.start(tenantId, result.value.id);
    return result;
  }

  list(
    tenantId: string,
    query: PageQueryDto & { clientId?: string },
  ): Promise<Page<ExportJobView>> {
    return this.db.withTenant(tenantId, async (tx) => {
      if (query.clientId) await this.clients.require(tx, tenantId, query.clientId);
      const where = { tenantId, ...(query.clientId ? { clientId: query.clientId } : {}) };
      const page = await paginate(
        query,
        (args) => tx.dataExportJob.findMany({ ...args, where, orderBy: { id: 'desc' } }),
        () => tx.dataExportJob.count({ where }),
      );
      const sizes = await this.sizes(
        tx,
        tenantId,
        page.items.map((r) => r.fileId),
      );
      return {
        ...page,
        items: page.items.map((r) =>
          toExportView(r, r.fileId ? (sizes.get(r.fileId) ?? null) : null),
        ),
      };
    });
  }

  get(tenantId: string, exportId: string): Promise<ExportJobView> {
    return this.db.withTenant(tenantId, async (tx) => {
      const row = await tx.dataExportJob.findFirst({ where: { id: exportId, tenantId } });
      if (!row) throw new NotFoundApiException();
      const sizes = await this.sizes(tx, tenantId, [row.fileId]);
      return toExportView(row, row.fileId ? (sizes.get(row.fileId) ?? null) : null);
    });
  }

  /** Ondertekende GET (kortlevend) voor een klare, niet-verlopen export; elke uitgifte komt in de auditlog. */
  async downloadUrl(
    tenantId: string,
    actorId: string,
    exportId: string,
    ip: string | null,
    now: Date = new Date(),
  ): Promise<{ url: string; expiresAt: string }> {
    const job = await this.db.withTenant(tenantId, (tx) =>
      tx.dataExportJob.findFirst({ where: { id: exportId, tenantId } }),
    );
    if (!job) throw new NotFoundApiException();
    if (job.status !== 'ready' || !job.fileId || !job.expiresAt || job.expiresAt <= now) {
      throw new ConflictApiException(
        'export_not_available',
        'Deze export is niet (meer) beschikbaar.',
      );
    }
    const signed = await this.files.ownedDownloadUrl(tenantId, job.fileId, {
      purpose: 'privacy_export',
      ownerRef: job.id,
    });
    await this.db.withTenant(tenantId, (tx) =>
      this.audit.log(tx, tenantId, {
        actor: { type: 'user', id: actorId },
        action: 'privacy.export.download_url_issued',
        target: { type: 'export_job', id: job.id },
        ip,
      }),
    );
    return signed;
  }

  private async sizes(
    tx: TenantTransaction,
    tenantId: string,
    fileIds: (string | null)[],
  ): Promise<Map<string, number>> {
    const ids = fileIds.filter((x): x is string => x !== null);
    if (ids.length === 0) return new Map();
    const rows = await tx.fileAsset.findMany({
      where: { tenantId, id: { in: ids } },
      select: { id: true, sizeBytes: true },
    });
    return new Map(rows.map((r) => [r.id, r.sizeBytes]));
  }
}
