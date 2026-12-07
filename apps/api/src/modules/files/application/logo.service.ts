import { Inject, Injectable } from '@nestjs/common';
import type { PlatformDatabase } from '@livcoach/database';
import {
  FILE_DELETED_EVENT,
  FILE_PURPOSE_POLICIES,
  FILE_SCAN_REQUESTED_EVENT,
  buildStorageKey,
  uuidv7,
} from '@livcoach/domain';
import { ConflictApiException, NotFoundApiException } from '../../../common/api-exception.js';
import { logoPath } from '../../../common/branding.js';
import type { AppConfig } from '../../../config/app-config.js';
import { APP_CONFIG, PLATFORM_DATABASE } from '../../../infrastructure/tokens.js';
import { AuditService } from '../../audit/public/audit.service.js';
import { BrandingService } from '../../tenants/application/branding.service.js';
import { OBJECT_STORAGE, type ObjectStoragePort } from '../infrastructure/object-storage.js';
import {
  type FileStatusView,
  type UploadRegistered,
  sanitizeFilename,
  toView,
  validateUploadRequest,
} from './file.service.js';

/**
 * Logo van een onderneming, door de Control Plane (D-116). Dit pad gebruikt uitsluitend de
 * platformdatabase (D-061): de rol `livcoach_platform` mag in `file_assets` alleen rijen met doel
 * `tenant_logo` lezen, aanmaken en van status wijzigen (policy en kolomgrants in de migratie), en
 * heeft niets op `file_access_grants`. Outbox-events lopen via de SECURITY DEFINER-functie
 * `emit_logo_file_event`. De koppeling met `tenant_branding.logo_file_id` is een identifier die
 * Tenants zelf opslaat (Tenants kent Files niet). Een architectuurtest bewaakt dat hier geen
 * `APP_DATABASE` in komt.
 */
@Injectable()
export class LogoService {
  constructor(
    @Inject(PLATFORM_DATABASE) private readonly db: PlatformDatabase,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStoragePort,
    private readonly audit: AuditService,
    private readonly branding: BrandingService,
  ) {}

  async registerUpload(
    tenantId: string,
    adminId: string,
    input: { filename: string; contentType: string; sizeBytes: number },
  ): Promise<UploadRegistered> {
    const mimeType = validateUploadRequest('tenant_logo', input.contentType, input.sizeBytes);
    const policy = FILE_PURPOSE_POLICIES.tenant_logo;
    const id = uuidv7();
    const storageKey = buildStorageKey(tenantId, id);
    await this.db.transaction(async (tx) => {
      const tenant = await tx.tenant.findUnique({
        where: { id: tenantId },
        select: { status: true },
      });
      if (!tenant || tenant.status === 'closed') throw new NotFoundApiException();
      await tx.fileAsset.create({
        data: {
          id,
          tenantId,
          purpose: 'tenant_logo',
          ownerModule: policy.ownerModule,
          ownerRef: tenantId,
          storageKey,
          mimeType,
          sizeBytes: input.sizeBytes,
          originalName: sanitizeFilename(input.filename),
          uploadedByType: 'platform_admin',
          uploadedBy: adminId,
        },
        select: { id: true },
      });
      await this.audit.log(tx, tenantId, {
        actor: { type: 'platform_admin', id: adminId },
        action: 'files.file.registered',
        target: { type: 'file', id },
        metadata: { purpose: 'tenant_logo', mimeType, sizeBytes: input.sizeBytes },
      });
    });
    const signed = await this.storage.presignUpload({
      key: storageKey,
      mimeType,
      sizeBytes: input.sizeBytes,
      expiresInSeconds: this.config.storage.uploadUrlTtlSeconds,
    });
    return { fileId: id, upload: { ...signed, expiresAt: signed.expiresAt.toISOString() } };
  }

  /** Meldt de upload als klaar: bestaat het object met de afgesproken grootte, dan volgt de scan. */
  async completeUpload(tenantId: string, adminId: string, fileId: string): Promise<FileStatusView> {
    const file = await this.find(tenantId, fileId);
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
    return this.db.transaction(async (tx) => {
      const moved = await tx.fileAsset.updateMany({
        where: { id: fileId, tenantId, purpose: 'tenant_logo', status: 'pending_upload' },
        data: { status: 'scanning' },
      });
      if (moved.count === 1) {
        await tx.$executeRaw`SELECT emit_logo_file_event(${tenantId}::uuid, ${fileId}::uuid, ${FILE_SCAN_REQUESTED_EVENT})`;
        await this.audit.log(tx, tenantId, {
          actor: { type: 'platform_admin', id: adminId },
          action: 'files.file.upload_confirmed',
          target: { type: 'file', id: fileId },
        });
      }
      const fresh = await tx.fileAsset.findFirst({
        where: { id: fileId, tenantId, purpose: 'tenant_logo' },
      });
      if (!fresh) throw new NotFoundApiException();
      return toView(fresh);
    });
  }

  /** Status van een logo-upload (voor het wachten op de scan). */
  async uploadStatus(tenantId: string, fileId: string): Promise<FileStatusView> {
    return toView(await this.find(tenantId, fileId));
  }

  /** Maakt een beschikbaar logobestand het logo van de onderneming; het vorige bestand wordt opgeruimd. */
  async setLogo(
    tenantId: string,
    adminId: string,
    fileId: string,
  ): Promise<{ fileId: string; url: string }> {
    const file = await this.find(tenantId, fileId);
    if (file.status !== 'available') {
      throw new ConflictApiException(
        'file_not_available',
        'Dit logo is nog niet beschikbaar (de controle is niet klaar of mislukt).',
      );
    }
    const { previousFileId } = await this.branding.setLogoFileId(tenantId, fileId, adminId);
    if (previousFileId) await this.retire(tenantId, adminId, previousFileId);
    return { fileId, url: logoPath(tenantId, fileId) as string };
  }

  async removeLogo(tenantId: string, adminId: string): Promise<void> {
    const { previousFileId } = await this.branding.setLogoFileId(tenantId, null, adminId);
    if (previousFileId) await this.retire(tenantId, adminId, previousFileId);
  }

  private async find(tenantId: string, fileId: string) {
    const file = await this.db.transaction((tx) =>
      tx.fileAsset.findFirst({ where: { id: fileId, tenantId, purpose: 'tenant_logo' } }),
    );
    if (!file) throw new NotFoundApiException();
    return file;
  }

  /**
   * Het ontkoppelde bestand wordt verwijderd (status `deleted`, de worker ruimt het object op). Een
   * fout hier laat hooguit een ongebruikt object achter; het logo zelf is al ontkoppeld.
   */
  private retire(tenantId: string, adminId: string, fileId: string): Promise<void> {
    return this.db.transaction(async (tx) => {
      const moved = await tx.fileAsset.updateMany({
        where: {
          id: fileId,
          tenantId,
          purpose: 'tenant_logo',
          status: { in: ['available', 'rejected'] },
        },
        data: { status: 'deleted', deletedAt: new Date() },
      });
      if (moved.count !== 1) return;
      await tx.$executeRaw`SELECT emit_logo_file_event(${tenantId}::uuid, ${fileId}::uuid, ${FILE_DELETED_EVENT})`;
      await this.audit.log(tx, tenantId, {
        actor: { type: 'platform_admin', id: adminId },
        action: 'files.file.deleted',
        target: { type: 'file', id: fileId },
      });
    });
  }
}
