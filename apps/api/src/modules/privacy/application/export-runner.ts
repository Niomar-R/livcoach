import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import type { AppDatabase } from '@livcoach/database';
import { exportExpiresAt } from '@livcoach/domain';
import type { AppConfig } from '../../../config/app-config.js';
import { APP_CONFIG, APP_DATABASE } from '../../../infrastructure/tokens.js';
import { AuditService } from '../../audit/public/audit.service.js';
import { CrmPrivacyService } from '../../crm/application/crm-privacy.service.js';
import { FileService } from '../../files/application/file.service.js';
import { SchedulingPrivacyService } from '../../scheduling/application/scheduling-privacy.service.js';
import { buildSummaryHtml } from './summary-html.js';
import { ZipTooLargeError, createZip, type ZipEntry } from './zip.js';

const SYSTEM = { type: 'system' } as const;
const MAX_DOCUMENT_BYTES = 100 * 1024 * 1024;

async function readAll(
  stream: AsyncIterable<Buffer | Uint8Array | string>,
  limit: number,
): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of stream) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk);
    total += buf.length;
    if (total > limit) throw new ZipTooLargeError();
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

/** Bestandsnaam binnen de ZIP: geen pad, geen stuurtekens, begrensde lengte. */
export function zipSafeName(name: string | null, fallback: string): string {
  const base = (name ?? '').split(/[\\/]/u).pop() ?? '';
  const clean = base
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f:*?"<>|]/gu, '_')
    .trim()
    .slice(0, 120);
  return clean === '' || clean === '.' || clean === '..' ? fallback : clean;
}

/**
 * Genereert een export op de achtergrond in het API-proces. De claim (`queued` -> `generating`) is een
 * vergelijk-en-zet in de database, dus een tweede aanroep voor dezelfde job doet niets. Elke fout zet de job op
 * `failed` met een foutcode (nooit gegevens). Het eindresultaat (`ready`) wordt ook met vergelijk-en-zet
 * vastgelegd: is de job intussen vervallen (klant gewist), dan wordt het zojuist geschreven object opgeruimd.
 */
@Injectable()
export class ExportRunner implements OnApplicationShutdown {
  private readonly logger = new Logger(ExportRunner.name);
  private readonly inflight = new Set<Promise<void>>();

  constructor(
    @Inject(APP_DATABASE) private readonly db: AppDatabase,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly audit: AuditService,
    private readonly crm: CrmPrivacyService,
    private readonly scheduling: SchedulingPrivacyService,
    private readonly files: FileService,
  ) {}

  /** Start de generatie zonder erop te wachten. */
  start(tenantId: string, jobId: string): void {
    const p = this.run(tenantId, jobId)
      .catch(() => this.logger.warn('export-generatie onverwacht mislukt'))
      .finally(() => this.inflight.delete(p));
    this.inflight.add(p);
  }

  /** Wacht tot alle lopende generaties klaar zijn (afsluiten en tests). */
  async idle(): Promise<void> {
    while (this.inflight.size > 0) await Promise.allSettled([...this.inflight]);
  }

  async onApplicationShutdown(): Promise<void> {
    await this.idle();
  }

  async run(tenantId: string, jobId: string, now: () => Date = () => new Date()): Promise<void> {
    const claimed = await this.db.withTenant(tenantId, async (tx) => {
      const moved = await tx.dataExportJob.updateMany({
        where: { id: jobId, tenantId, status: 'queued' },
        data: { status: 'generating', startedAt: now() },
      });
      if (moved.count !== 1) return null;
      return tx.dataExportJob.findFirst({ where: { id: jobId, tenantId } });
    });
    if (!claimed?.clientId) return;
    const clientId = claimed.clientId;
    let stored: { id: string; storageKey: string } | null = null;
    try {
      const built = await this.build(tenantId, clientId, now());
      const object = await this.files.putGeneratedObject(tenantId, {
        mimeType: 'application/zip',
        bytes: built,
      });
      stored = object;
      const ready = await this.db.withTenant(tenantId, async (tx) => {
        const current = await tx.dataExportJob.findFirst({ where: { id: jobId, tenantId } });
        if (current?.status !== 'generating') return false;
        await this.files.recordGeneratedInTx(
          tx,
          tenantId,
          { type: 'user', id: claimed.requestedBy },
          {
            ...object,
            purpose: 'privacy_export',
            ownerRef: jobId,
            filename: 'gegevensexport.zip',
            mimeType: 'application/zip',
          },
        );
        const readyAt = now();
        const moved = await tx.dataExportJob.updateMany({
          where: { id: jobId, tenantId, status: 'generating' },
          data: {
            status: 'ready',
            fileId: object.id,
            readyAt,
            expiresAt: exportExpiresAt(readyAt, this.config.privacy.exportTtlSeconds),
          },
        });
        if (moved.count !== 1) return false;
        await this.audit.log(tx, tenantId, {
          actor: SYSTEM,
          action: 'privacy.export.ready',
          target: { type: 'export_job', id: jobId },
          metadata: { sizeBytes: object.sizeBytes },
        });
        return true;
      });
      if (!ready) await this.files.discardObject(object.storageKey);
    } catch (error) {
      if (stored) await this.files.discardObject(stored.storageKey);
      const code = error instanceof ZipTooLargeError ? 'export_too_large' : 'export_failed';
      await this.db
        .withTenant(tenantId, async (tx) => {
          const moved = await tx.dataExportJob.updateMany({
            where: { id: jobId, tenantId, status: 'generating' },
            data: { status: 'failed', errorCode: code },
          });
          if (moved.count === 1) {
            await this.audit.log(tx, tenantId, {
              actor: SYSTEM,
              action: 'privacy.export.failed',
              target: { type: 'export_job', id: jobId },
              metadata: { error: code },
            });
          }
        })
        .catch(() => this.logger.warn('export-mislukking kon niet worden vastgelegd'));
    }
  }

  /** Stelt de ZIP samen uit de exportpoorten van CRM en Scheduling plus de documenten van de klant. */
  private async build(tenantId: string, clientId: string, at: Date): Promise<Buffer> {
    const crm = await this.crm.exportClient(tenantId, clientId);
    const sched = await this.scheduling.exportClient(tenantId, clientId);
    const entries: ZipEntry[] = [];
    const documentPaths: { title: string; path: string | null; fileId: string; id: string }[] = [];
    let used = 0;
    let n = 0;
    for (const doc of crm.data.documents) {
      const fileId = String(doc.fileId);
      const title = String(doc.title ?? 'document');
      n += 1;
      const file = await this.files.readOwned(tenantId, fileId, {
        purpose: 'client_document',
        ownerRef: clientId,
      });
      if (!file) {
        documentPaths.push({ title, path: null, fileId, id: String(doc.id) });
        continue;
      }
      const data = await readAll(file.body, MAX_DOCUMENT_BYTES - used);
      used += data.length;
      const path = `documenten/${String(n).padStart(3, '0')}-${zipSafeName(file.originalName, 'document')}`;
      entries.push({ name: path, data, method: 'store' });
      documentPaths.push({ title, path, fileId, id: String(doc.id) });
    }
    const exportedAt = at.toISOString();
    const documents = documentPaths.map((d) => ({
      id: d.id,
      title: d.title,
      fileId: d.fileId,
      path: d.path,
    }));
    const json = {
      schemaVersion: 1,
      exportedAt,
      clientId,
      crm: {
        ...crm.data,
        documents: crm.data.documents.map((d, i) => ({ ...d, path: documents[i]?.path ?? null })),
      },
      scheduling: { appointments: sched.appointments },
    };
    const html = buildSummaryHtml({
      exportedAt,
      sections: { ...crm.data, appointments: sched.appointments },
      documentPaths: documents.map((d) => ({ title: d.title, path: d.path })),
    });
    return createZip(
      [
        { name: 'data.json', data: Buffer.from(JSON.stringify(json, null, 2), 'utf8') },
        { name: 'samenvatting.html', data: Buffer.from(html, 'utf8') },
        ...entries,
      ],
      at,
    );
  }
}
