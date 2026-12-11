import { Inject, Injectable } from '@nestjs/common';
import type { AppDatabase, TenantTransaction } from '@livcoach/database';
import {
  FILE_PURPOSE_POLICIES,
  maxBytesFor,
  FILE_SCAN_REQUESTED_EVENT,
  FILE_DELETED_EVENT,
  type FilePurpose,
  buildStorageKey,
  uuidv7,
} from '@livcoach/domain';
import {
  ApiException,
  ConflictApiException,
  NotFoundApiException,
  UnprocessableApiException,
} from '../../../common/api-exception.js';
import type { AppConfig } from '../../../config/app-config.js';
import { APP_CONFIG, APP_DATABASE } from '../../../infrastructure/tokens.js';
import { OutboxWriter } from '../../../infrastructure/outbox-writer.js';
import { PERMISSIONS } from '../../access-control/public/permissions.js';
import { PermissionService } from '../../access-control/application/permission.service.js';
import { AuditService } from '../../audit/public/audit.service.js';
import { IdentityService } from '../../identity/application/identity.service.js';
import { HttpStatus } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Readable } from 'node:stream';
import { OBJECT_STORAGE, type ObjectStoragePort } from '../infrastructure/object-storage.js';

export interface FileActor {
  type: 'user' | 'platform_admin';
  id: string;
}

export interface FileStatusView {
  id: string;
  status: string;
  purpose: string;
  mimeType: string;
  sizeBytes: number;
  originalName: string | null;
  scanResult: string | null;
  createdAt: string;
}

export interface UploadRegistered {
  fileId: string;
  upload: { url: string; method: 'PUT'; headers: Record<string, string>; expiresAt: string };
}

export const toView = (f: {
  id: string;
  status: string;
  purpose: string;
  mimeType: string;
  sizeBytes: number;
  originalName: string | null;
  scanResult: string | null;
  createdAt: Date;
}): FileStatusView => ({
  id: f.id,
  status: f.status,
  purpose: f.purpose,
  mimeType: f.mimeType,
  sizeBytes: f.sizeBytes,
  originalName: f.originalName,
  scanResult: f.scanResult,
  createdAt: f.createdAt.toISOString(),
});

/** Weergavenaam: geen pad, geen stuurtekens, begrensde lengte. Nooit gebruikt voor de opslagsleutel. */
export function sanitizeFilename(name: string): string {
  const base = name.split(/[\\/]/u).pop() ?? '';
  const clean = base
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/gu, '')
    .trim()
    .slice(0, 255);
  return clean === '' || clean === '.' || clean === '..' ? 'bestand' : clean;
}

/** Controleert type en grootte tegen het beleid van het doel; geeft het genormaliseerde type terug. */
export function validateUploadRequest(
  purpose: FilePurpose,
  contentType: string,
  sizeBytes: number,
): string {
  const policy = FILE_PURPOSE_POLICIES[purpose];
  const mimeType = contentType.toLowerCase();
  if (!policy.allowedMimeTypes.includes(mimeType)) {
    throw new UnprocessableApiException(
      'file_type_not_allowed',
      `Dit bestandstype is niet toegestaan. Toegestaan: ${policy.allowedMimeTypes.join(', ')}.`,
    );
  }
  const maxBytes = maxBytesFor(policy, mimeType);
  if (sizeBytes > maxBytes) {
    throw new UnprocessableApiException(
      'file_too_large',
      `Het bestand is te groot (maximaal ${maxBytes.toString()} bytes).`,
    );
  }
  return mimeType;
}

class FileNotAvailableException extends ApiException {
  constructor(status: string) {
    super(HttpStatus.CONFLICT, 'file_not_available', 'Dit bestand is nog niet beschikbaar.', {
      status,
    });
  }
}

/**
 * Module Files (P2.1): registreren van een upload, bevestigen, status en downloaden. Elk bestand
 * hoort bij een onderneming (RLS op `file_assets`); een id van een andere onderneming bestaat voor
 * de aanroeper niet (404). Een bestand wordt pas beschikbaar na een schone scan door de worker
 * (D-132); de database dwingt dat af. Downloaden gebeurt uitsluitend via een kortlevende
 * ondertekende URL nadat het recht per bestand is gecontroleerd.
 */
@Injectable()
export class FileService {
  constructor(
    @Inject(APP_DATABASE) private readonly db: AppDatabase,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStoragePort,
    private readonly outbox: OutboxWriter,
    private readonly audit: AuditService,
    private readonly permissions: PermissionService,
    private readonly identity: IdentityService,
  ) {}

  /**
   * Legt een upload vast (`pending_upload`) en geeft een ondertekende upload-URL. Type en grootte
   * worden hier tegen de vaste lijst van het doel gehouden en zitten in de handtekening. De echte
   * inhoud wordt na de upload door de worker gecontroleerd.
   */
  async registerUpload(
    tenantId: string,
    actor: FileActor,
    input: {
      purpose: FilePurpose;
      filename: string;
      contentType: string;
      sizeBytes: number;
      ownerRef?: string;
    },
  ): Promise<UploadRegistered> {
    const registered = await this.db.withTenant(tenantId, (tx) =>
      this.registerUploadInTx(tx, tenantId, actor, input),
    );
    const signed = await this.presignUpload(registered);
    return {
      fileId: registered.id,
      upload: { ...signed, expiresAt: signed.expiresAt.toISOString() },
    };
  }

  /**
   * Het database-deel van `registerUpload`, in een lopende tenanttransactie: zo kan een andere module (CRM) het
   * bestand en haar eigen koppelingsrij in één transactie vastleggen. Valideert type en grootte tegen het doel.
   */
  async registerUploadInTx(
    tx: TenantTransaction,
    tenantId: string,
    actor: FileActor,
    input: {
      purpose: FilePurpose;
      filename: string;
      contentType: string;
      sizeBytes: number;
      ownerRef?: string;
    },
  ): Promise<{ id: string; storageKey: string; mimeType: string; sizeBytes: number }> {
    const policy = FILE_PURPOSE_POLICIES[input.purpose];
    const mimeType = validateUploadRequest(input.purpose, input.contentType, input.sizeBytes);
    const id = uuidv7();
    const storageKey = buildStorageKey(tenantId, id);
    await tx.fileAsset.create({
      data: {
        id,
        tenantId,
        purpose: input.purpose,
        ownerModule: policy.ownerModule,
        ownerRef: input.ownerRef ?? null,
        storageKey,
        mimeType,
        sizeBytes: input.sizeBytes,
        originalName: sanitizeFilename(input.filename),
        uploadedByType: actor.type,
        uploadedBy: actor.id,
      },
    });
    await this.audit.log(tx, tenantId, {
      actor,
      action: 'files.file.registered',
      target: { type: 'file', id },
      metadata: { purpose: input.purpose, mimeType, sizeBytes: input.sizeBytes },
    });
    return { id, storageKey, mimeType, sizeBytes: input.sizeBytes };
  }

  /** Ondertekende upload-URL voor een geregistreerd bestand (na het committen van `registerUploadInTx`). */
  presignUpload(file: { storageKey: string; mimeType: string; sizeBytes: number }) {
    return this.storage.presignUpload({
      key: file.storageKey,
      mimeType: file.mimeType,
      sizeBytes: file.sizeBytes,
      expiresInSeconds: this.config.storage.uploadUrlTtlSeconds,
    });
  }

  /**
   * Ondertekende upload-URL voor een bestand van een andere module dat nog `pending_upload` is (ook bij een
   * herhaalde, idempotente registratie: telkens een verse URL, nooit een bewaarde). De AANROEPER heeft het recht
   * al gecontroleerd; hier alleen doel, eigenaar en status.
   */
  async presignPendingUpload(
    tenantId: string,
    fileId: string,
    expected: { purpose: FilePurpose; ownerRef: string },
  ) {
    const file = await this.db.withTenant(tenantId, (tx) =>
      tx.fileAsset.findFirst({ where: { id: fileId, tenantId } }),
    );
    if (!file || file.purpose !== expected.purpose || file.ownerRef !== expected.ownerRef) {
      throw new NotFoundApiException();
    }
    if (file.status !== 'pending_upload') throw new FileNotAvailableException(file.status);
    return this.presignUpload(file);
  }

  /**
   * Ondertekende download-URL voor een bestand van een andere module (CRM: klantdocument). De AANROEPER heeft
   * het recht en het object al gecontroleerd (dossierrecht, zichtbaarheid voor de klant); hier alleen de
   * harde voorwaarden: het bestand hoort bij dit doel en deze eigenaar, en is `available` (schone scan).
   * Het algemene `downloadUrl` weigert dit doel, zodat er geen omweg langs de dossierregels bestaat.
   */
  async ownedDownloadUrl(
    tenantId: string,
    fileId: string,
    expected: { purpose: FilePurpose; ownerRef: string },
  ): Promise<{ url: string; expiresAt: string }> {
    const file = await this.db.withTenant(tenantId, (tx) =>
      tx.fileAsset.findFirst({ where: { id: fileId, tenantId } }),
    );
    if (
      !file ||
      file.purpose !== expected.purpose ||
      file.ownerRef !== expected.ownerRef ||
      file.status === 'deleted'
    ) {
      throw new NotFoundApiException();
    }
    if (file.status !== 'available') throw new FileNotAvailableException(file.status);
    const signed = await this.storage.presignDownload({
      key: file.storageKey,
      mimeType: file.mimeType,
      filename: file.originalName ?? 'bestand',
      expiresInSeconds: this.config.storage.downloadUrlTtlSeconds,
    });
    return { url: signed.url, expiresAt: signed.expiresAt.toISOString() };
  }

  /**
   * Leest de inhoud van een beschikbaar bestand van een andere module (Privacy-export van klantdocumenten). De
   * AANROEPER heeft het recht al gecontroleerd; hier alleen de harde voorwaarden: doel en eigenaar kloppen en het
   * bestand is `available` (schone scan). Geeft `null` voor een bestand dat niet (meer) leesbaar is
   * (niet beschikbaar of object weg), zodat de export dat kan vermelden in plaats van te falen.
   */
  async readOwned(
    tenantId: string,
    fileId: string,
    expected: { purpose: FilePurpose; ownerRef: string },
  ): Promise<{ originalName: string | null; mimeType: string; body: Readable } | null> {
    const file = await this.db.withTenant(tenantId, (tx) =>
      tx.fileAsset.findFirst({ where: { id: fileId, tenantId } }),
    );
    if (
      !file ||
      file.purpose !== expected.purpose ||
      file.ownerRef !== expected.ownerRef ||
      file.status !== 'available'
    ) {
      return null;
    }
    try {
      return {
        originalName: file.originalName,
        mimeType: file.mimeType,
        body: await this.storage.read(file.storageKey),
      };
    } catch {
      return null;
    }
  }

  /**
   * Schrijft een door het platform zelf gemaakt bestand (de export-ZIP van Privacy) naar de opslag. Stap 1 van 2:
   * daarna legt `recordGeneratedInTx` de metadata vast; mislukt dat, dan ruimt `discardObject` het object op.
   * Dit is nooit een upload van een gebruiker: de inhoud is samengesteld uit gegevens en reeds gescande bestanden.
   */
  async putGeneratedObject(
    tenantId: string,
    input: { mimeType: string; bytes: Buffer },
  ): Promise<{ id: string; storageKey: string; sizeBytes: number; checksum: string }> {
    const id = uuidv7();
    const storageKey = buildStorageKey(tenantId, id);
    await this.storage.put({ key: storageKey, body: input.bytes, mimeType: input.mimeType });
    return {
      id,
      storageKey,
      sizeBytes: input.bytes.length,
      checksum: createHash('sha256').update(input.bytes).digest('hex'),
    };
  }

  /**
   * Stap 2: de metadata van een platformbestand, direct `available` (schoon, `scan_detail = platform_generated`):
   * de inhoud is door het platform gemaakt en wordt niet gescand. Alleen voor doelen die dit toestaan.
   */
  async recordGeneratedInTx(
    tx: TenantTransaction,
    tenantId: string,
    actor: FileActor,
    input: {
      id: string;
      storageKey: string;
      purpose: FilePurpose;
      ownerRef: string;
      filename: string;
      mimeType: string;
      sizeBytes: number;
      checksum: string;
    },
  ): Promise<void> {
    const policy = FILE_PURPOSE_POLICIES[input.purpose];
    if (input.purpose !== 'privacy_export' || input.sizeBytes > policy.maxBytes) {
      throw new UnprocessableApiException(
        'file_not_allowed',
        'Dit bestand mag niet worden vastgelegd.',
      );
    }
    await tx.fileAsset.create({
      data: {
        id: input.id,
        tenantId,
        purpose: input.purpose,
        ownerModule: policy.ownerModule,
        ownerRef: input.ownerRef,
        storageKey: input.storageKey,
        mimeType: input.mimeType,
        sizeBytes: input.sizeBytes,
        checksum: input.checksum,
        status: 'available',
        scanResult: 'clean',
        scanDetail: 'platform_generated',
        scannedAt: new Date(),
        originalName: sanitizeFilename(input.filename),
        uploadedByType: actor.type,
        uploadedBy: actor.id,
      },
    });
    await this.audit.log(tx, tenantId, {
      actor,
      action: 'files.file.generated',
      target: { type: 'file', id: input.id },
      metadata: { purpose: input.purpose, sizeBytes: input.sizeBytes },
    });
  }

  /** Ruimt een object op dat nooit is vastgelegd (mislukte export). Best effort; de fout wordt niet gegooid. */
  async discardObject(storageKey: string): Promise<void> {
    await this.storage.delete(storageKey).catch(() => undefined);
  }

  /** Status van een bestand van een andere module (zelfde voorwaarden als `ownedDownloadUrl`). */
  async ownedStatus(
    tx: TenantTransaction,
    tenantId: string,
    fileId: string,
    expected: { purpose: FilePurpose; ownerRef: string },
  ): Promise<FileStatusView> {
    const file = await tx.fileAsset.findFirst({ where: { id: fileId, tenantId } });
    if (!file || file.purpose !== expected.purpose || file.ownerRef !== expected.ownerRef) {
      throw new NotFoundApiException();
    }
    return toView(file);
  }

  /**
   * De client meldt dat de upload klaar is. We controleren dat het object bestaat en de
   * afgesproken grootte heeft, zetten de status op `scanning` en vragen via de outbox om een scan.
   * Idempotent: een bestand dat al verder is, geeft zijn huidige status terug.
   */
  async confirmUpload(
    tenantId: string,
    actor: FileActor,
    fileId: string,
    scope: { purpose?: FilePurpose; uploaderOnly: boolean },
  ): Promise<FileStatusView> {
    const file = await this.db.withTenant(tenantId, (tx) =>
      tx.fileAsset.findFirst({ where: { id: fileId, tenantId } }),
    );
    if (!file || !this.inScope(file, actor, scope)) throw new NotFoundApiException();
    if (file.status !== 'pending_upload') return toView(file);

    const head = await this.storage.head(file.storageKey);
    if (!head) {
      throw new ConflictApiException(
        'upload_missing',
        'Er is nog geen bestand ontvangen voor deze upload.',
      );
    }
    if (head.sizeBytes !== file.sizeBytes) {
      throw new ConflictApiException(
        'upload_size_mismatch',
        'De grootte van het geüploade bestand komt niet overeen met de registratie.',
      );
    }
    return this.db.withTenant(tenantId, async (tx) => {
      const moved = await tx.fileAsset.updateMany({
        where: { id: fileId, tenantId, status: 'pending_upload' },
        data: { status: 'scanning' },
      });
      if (moved.count === 1) {
        await this.outbox.add(tx, {
          tenantId,
          eventType: FILE_SCAN_REQUESTED_EVENT,
          payload: { fileId },
        });
        await this.audit.log(tx, tenantId, {
          actor,
          action: 'files.file.upload_confirmed',
          target: { type: 'file', id: fileId },
        });
      }
      const fresh = await tx.fileAsset.findFirst({ where: { id: fileId, tenantId } });
      if (!fresh) throw new NotFoundApiException();
      return toView(fresh);
    });
  }

  /** Status van een bestand voor wie het mag zien (uploader, of recht op het bestand). */
  async status(tenantId: string, userId: string, fileId: string): Promise<FileStatusView> {
    const perms = await this.permissions.permissionsOf(tenantId, userId);
    return this.db.withTenant(tenantId, async (tx) => {
      const file = await tx.fileAsset.findFirst({ where: { id: fileId, tenantId } });
      if (!file || file.purpose !== 'document') throw new NotFoundApiException();
      if (!(await this.mayRead(tx, tenantId, userId, perms, file)))
        throw new NotFoundApiException();
      return toView(file);
    });
  }

  /** Kortlevende ondertekende download-URL, na controle van het recht op dit bestand. */
  async downloadUrl(
    tenantId: string,
    userId: string,
    fileId: string,
    ip: string | null,
  ): Promise<{ url: string; expiresAt: string }> {
    const perms = await this.permissions.permissionsOf(tenantId, userId);
    const file = await this.db.withTenant(tenantId, async (tx) => {
      const found = await tx.fileAsset.findFirst({ where: { id: fileId, tenantId } });
      // Het logo heeft een eigen, publieke levering; hier alleen documenten.
      if (!found || found.purpose !== 'document' || found.status === 'deleted') return null;
      if (!(await this.mayRead(tx, tenantId, userId, perms, found))) {
        await this.audit.securityEvent(tx, tenantId, {
          eventType: 'file_access_denied',
          actor: { type: 'user', id: userId },
          ip,
          metadata: { fileId },
        });
        return null;
      }
      return found;
    });
    if (!file) throw new NotFoundApiException();
    if (file.status !== 'available') throw new FileNotAvailableException(file.status);
    const signed = await this.storage.presignDownload({
      key: file.storageKey,
      mimeType: file.mimeType,
      filename: file.originalName ?? 'bestand',
      expiresInSeconds: this.config.storage.downloadUrlTtlSeconds,
    });
    // Inzien wordt vastgelegd (SECURITY_PRIVACY.md §6); de URL zelf nooit.
    await this.db.withTenant(tenantId, (tx) =>
      this.audit.log(tx, tenantId, {
        actor: { type: 'user', id: userId },
        action: 'files.file.download_url_issued',
        target: { type: 'file', id: fileId },
        ip,
      }),
    );
    return { url: signed.url, expiresAt: signed.expiresAt.toISOString() };
  }

  /** Markeert een bestand als verwijderd en vraagt de worker het object op te ruimen. */
  async markDeleted(
    tx: TenantTransaction,
    tenantId: string,
    fileId: string,
    actor: FileActor,
  ): Promise<void> {
    const moved = await tx.fileAsset.updateMany({
      where: { id: fileId, tenantId, status: { in: ['available', 'rejected'] } },
      data: { status: 'deleted', deletedAt: new Date() },
    });
    if (moved.count !== 1) return;
    await this.outbox.add(tx, { tenantId, eventType: FILE_DELETED_EVENT, payload: { fileId } });
    await this.audit.log(tx, tenantId, {
      actor,
      action: 'files.file.deleted',
      target: { type: 'file', id: fileId },
    });
  }

  private inScope(
    file: { purpose: string; uploadedByType: string; uploadedBy: string },
    actor: FileActor,
    scope: { purpose?: FilePurpose; uploaderOnly: boolean },
  ): boolean {
    if (scope.purpose && file.purpose !== scope.purpose) return false;
    // Zonder doel: alleen gewone documenten. Logo's en klantdocumenten hebben een eigen route met eigen regels.
    if (!scope.purpose && file.purpose !== 'document') return false;
    if (
      scope.uploaderOnly &&
      (file.uploadedByType !== actor.type || file.uploadedBy !== actor.id)
    ) {
      return false;
    }
    return true;
  }

  /**
   * Beleid voor het doel `document`: `files.files.read_all` ziet elk bestand van de onderneming;
   * `files.files.read` ziet eigen uploads en bestanden met een geldige verlening (op de gebruiker of
   * op een van zijn rollen). Zonder een van beide rechten: nooit.
   */
  private async mayRead(
    tx: TenantTransaction,
    tenantId: string,
    userId: string,
    perms: ReadonlySet<string>,
    file: { id: string; uploadedByType: string; uploadedBy: string },
  ): Promise<boolean> {
    if (perms.has(PERMISSIONS.filesFilesReadAll)) return true;
    if (!perms.has(PERMISSIONS.filesFilesRead)) return false;
    if (file.uploadedByType === 'user' && file.uploadedBy === userId) return true;
    const roleIds = await this.identity.roleIdsOf(tx, tenantId, userId);
    const now = new Date();
    const grant = await tx.fileAccessGrant.findFirst({
      where: {
        tenantId,
        fileId: file.id,
        OR: [{ userId }, ...(roleIds.length > 0 ? [{ roleId: { in: roleIds } }] : [])],
        AND: [{ OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] }],
      },
      select: { id: true },
    });
    return grant !== null;
  }
}
