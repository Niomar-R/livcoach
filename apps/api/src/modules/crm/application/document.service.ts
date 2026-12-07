import { Inject, Injectable } from '@nestjs/common';
import type { AppDatabase } from '@livcoach/database';
import { NotFoundApiException } from '../../../common/api-exception.js';
import { APP_DATABASE } from '../../../infrastructure/tokens.js';
import { AuditService } from '../../audit/public/audit.service.js';
import { FileService, type FileStatusView } from '../../files/application/file.service.js';
import { iso, isoOrNull, requireClient } from './support.js';

export interface DocumentView {
  id: string;
  title: string;
  visibleToClient: boolean;
  archivedAt: string | null;
  createdAt: string;
  file: {
    id: string;
    status: string;
    mimeType: string;
    sizeBytes: number;
    originalName: string | null;
  };
}

export interface DocumentViewer {
  id: string;
  /** Klant die zijn eigen documenten opvraagt: alleen zichtbare, niet-gearchiveerde documenten. */
  self: boolean;
}

const PURPOSE = 'client_document' as const;

const toView = (
  d: {
    id: string;
    title: string;
    visibleToClient: boolean;
    archivedAt: Date | null;
    createdAt: Date;
    fileId: string;
  },
  f: FileStatusView,
): DocumentView => ({
  id: d.id,
  title: d.title,
  visibleToClient: d.visibleToClient,
  archivedAt: isoOrNull(d.archivedAt),
  createdAt: iso(d.createdAt),
  file: {
    id: d.fileId,
    status: f.status,
    mimeType: f.mimeType,
    sizeBytes: f.sizeBytes,
    originalName: f.originalName,
  },
});

/**
 * Klantdocumenten (CL-05, CL-08). Het bestand zelf is een `file_assets`-rij met doel `client_document` (virusscan
 * verplicht, pas beschikbaar na een schone scan). Toegang loopt uitsluitend via deze service: een trainer met
 * `crm.documents.*` ziet alle documenten van een dossier in de eigen onderneming; een klant alleen documenten
 * van het eigen dossier die de trainer voor hem zichtbaar heeft gemaakt. Elke andere combinatie is 404.
 */
@Injectable()
export class DocumentService {
  constructor(
    @Inject(APP_DATABASE) private readonly db: AppDatabase,
    private readonly files: FileService,
    private readonly audit: AuditService,
  ) {}

  list(
    tenantId: string,
    viewer: DocumentViewer,
    clientId: string,
    includeArchived = false,
  ): Promise<DocumentView[]> {
    return this.db.withTenant(tenantId, async (tx) => {
      await requireClient(tx, tenantId, clientId);
      const rows = await tx.clientDocument.findMany({
        where: {
          tenantId,
          clientId,
          ...(viewer.self
            ? { visibleToClient: true, archivedAt: null }
            : includeArchived
              ? {}
              : { archivedAt: null }),
        },
        orderBy: { id: 'desc' },
        take: 200,
      });
      const out: DocumentView[] = [];
      for (const d of rows) {
        const status = await this.files.ownedStatus(tx, tenantId, d.fileId, {
          purpose: PURPOSE,
          ownerRef: clientId,
        });
        // De klant ziet pas een document als het beschikbaar is (schone scan).
        if (viewer.self && status.status !== 'available') continue;
        out.push(toView(d, status));
      }
      return out;
    });
  }

  async create(
    tenantId: string,
    actorId: string,
    clientId: string,
    input: {
      title: string;
      filename: string;
      contentType: string;
      sizeBytes: number;
      visibleToClient?: boolean | undefined;
    },
  ) {
    const registered = await this.db.withTenant(tenantId, async (tx) => {
      await requireClient(tx, tenantId, clientId, { writable: true });
      const file = await this.files.registerUploadInTx(
        tx,
        tenantId,
        { type: 'user', id: actorId },
        {
          purpose: PURPOSE,
          filename: input.filename,
          contentType: input.contentType,
          sizeBytes: input.sizeBytes,
          ownerRef: clientId,
        },
      );
      const doc = await tx.clientDocument.create({
        data: {
          tenantId,
          clientId,
          fileId: file.id,
          title: input.title.trim(),
          visibleToClient: input.visibleToClient ?? false,
          createdBy: actorId,
        },
      });
      await this.audit.log(tx, tenantId, {
        actor: { type: 'user', id: actorId },
        action: 'crm.document.created',
        target: { type: 'client', id: clientId },
        metadata: { documentId: doc.id, fileId: file.id, visibleToClient: doc.visibleToClient },
      });
      return { documentId: doc.id, file };
    });
    const signed = await this.files.presignUpload(registered.file);
    return {
      documentId: registered.documentId,
      fileId: registered.file.id,
      upload: { ...signed, expiresAt: signed.expiresAt.toISOString() },
    };
  }

  async complete(
    tenantId: string,
    actorId: string,
    clientId: string,
    documentId: string,
  ): Promise<FileStatusView> {
    const doc = await this.db.withTenant(tenantId, async (tx) => {
      await requireClient(tx, tenantId, clientId, { writable: true });
      return tx.clientDocument.findFirst({ where: { id: documentId, tenantId, clientId } });
    });
    if (!doc) throw new NotFoundApiException();
    return this.files.confirmUpload(tenantId, { type: 'user', id: actorId }, doc.fileId, {
      purpose: PURPOSE,
      uploaderOnly: false,
    });
  }

  update(
    tenantId: string,
    actorId: string,
    clientId: string,
    documentId: string,
    input: {
      title?: string | undefined;
      visibleToClient?: boolean | undefined;
      archived?: boolean | undefined;
    },
  ): Promise<DocumentView> {
    return this.db.withTenant(tenantId, async (tx) => {
      await requireClient(tx, tenantId, clientId, { writable: true });
      const existing = await tx.clientDocument.findFirst({
        where: { id: documentId, tenantId, clientId },
      });
      if (!existing) throw new NotFoundApiException();
      const doc = await tx.clientDocument.update({
        where: { tenantId_id: { tenantId, id: documentId } },
        data: {
          ...(input.title !== undefined ? { title: input.title.trim() } : {}),
          ...(input.visibleToClient !== undefined
            ? { visibleToClient: input.visibleToClient }
            : {}),
          ...(input.archived !== undefined
            ? { archivedAt: input.archived ? (existing.archivedAt ?? new Date()) : null }
            : {}),
        },
      });
      await this.audit.log(tx, tenantId, {
        actor: { type: 'user', id: actorId },
        action: 'crm.document.updated',
        target: { type: 'client', id: clientId },
        metadata: { documentId, visibleToClient: input.visibleToClient, archived: input.archived },
      });
      const status = await this.files.ownedStatus(tx, tenantId, doc.fileId, {
        purpose: PURPOSE,
        ownerRef: clientId,
      });
      return toView(doc, status);
    });
  }

  /** Download-URL na controle van het dossier en (voor de klant) de zichtbaarheid; het inzien wordt vastgelegd. */
  async downloadUrl(
    tenantId: string,
    viewer: DocumentViewer,
    clientId: string,
    documentId: string,
    ip: string | null,
  ): Promise<{ url: string; expiresAt: string }> {
    const doc = await this.db.withTenant(tenantId, async (tx) => {
      await requireClient(tx, tenantId, clientId);
      const found = await tx.clientDocument.findFirst({
        where: {
          id: documentId,
          tenantId,
          clientId,
          ...(viewer.self ? { visibleToClient: true, archivedAt: null } : {}),
        },
      });
      if (!found) {
        await this.audit.securityEvent(tx, tenantId, {
          eventType: 'file_access_denied',
          actor: { type: 'user', id: viewer.id },
          ip,
          metadata: { documentId, clientId },
        });
      }
      return found;
    });
    if (!doc) throw new NotFoundApiException();
    const signed = await this.files.ownedDownloadUrl(tenantId, doc.fileId, {
      purpose: PURPOSE,
      ownerRef: clientId,
    });
    await this.db.withTenant(tenantId, (tx) =>
      this.audit.log(tx, tenantId, {
        actor: { type: 'user', id: viewer.id },
        action: 'crm.document.viewed',
        target: { type: 'client', id: clientId },
        ip,
        metadata: { documentId, fileId: doc.fileId, self: viewer.self },
      }),
    );
    return signed;
  }
}
