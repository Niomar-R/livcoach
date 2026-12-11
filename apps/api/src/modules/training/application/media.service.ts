import { Inject, Injectable } from '@nestjs/common';
import type { AppDatabase, TenantTransaction } from '@livcoach/database';
import { EXERCISE_LIMITS, EXERCISE_MEDIA_LIMITS, uuidv7 } from '@livcoach/domain';
import { NotFoundApiException } from '../../../common/api-exception.js';
import {
  type IdempotencyContext,
  IdempotencyService,
  type IdempotentResult,
} from '../../../infrastructure/idempotency.js';
import { APP_DATABASE } from '../../../infrastructure/tokens.js';
import { AuditService } from '../../audit/public/audit.service.js';
import { FileService, type FileStatusView } from '../../files/application/file.service.js';
import {
  MediaLimitReachedException,
  requireExercise,
  translateDbError,
  validationFailed,
} from './support.js';

const PURPOSE = 'exercise_media' as const;

export interface MediaView {
  id: string;
  kind: 'image' | 'video';
  caption: string | null;
  position: number;
  contentType: string;
  sizeBytes: number;
  /** Status van het bestand: `pending_upload`, `scanning`, `available` of `rejected`. */
  status: string;
  /** Alleen bij `rejected`: de scanuitkomst, nooit de naam van een virus. */
  rejectionReason?: string;
}

export interface MediaUpload {
  media: MediaView;
  upload: { url: string; method: 'PUT'; headers: Record<string, string>; expiresAt: string };
}

const toView = (
  m: { id: string; kind: string; caption: string | null; position: number },
  f: FileStatusView,
): MediaView => ({
  id: m.id,
  kind: m.kind as 'image' | 'video',
  caption: m.caption,
  position: m.position,
  contentType: f.mimeType,
  sizeBytes: f.sizeBytes,
  status: f.status,
  ...(f.status === 'rejected' && f.scanResult ? { rejectionReason: f.scanResult } : {}),
});

function cleanCaption(value: string | null | undefined): string | null | undefined {
  if (value === undefined || value === null) return value;
  const trimmed = value.trim();
  if (trimmed.length > EXERCISE_LIMITS.mediaCaptionMaxLength) {
    throw validationFailed(
      `Een onderschrift is hoogstens ${EXERCISE_LIMITS.mediaCaptionMaxLength.toString()} tekens.`,
    );
  }
  return trimmed === '' ? null : trimmed;
}

/**
 * Media bij oefeningen (D-140): een mediabestand is een `file_assets`-rij met doel `exercise_media`, eigenaarmodule
 * `training` en `owner_ref` = de oefening. Alle bestandslogica (type, grootte, scan, ondertekende URL) blijft bij
 * Files; Training legt alleen de koppeling (`exercise_media`) vast, in dezelfde transactie. Het bestand is niet
 * bereikbaar via de algemene Files-endpoints.
 */
@Injectable()
export class MediaService {
  constructor(
    @Inject(APP_DATABASE) private readonly db: AppDatabase,
    private readonly audit: AuditService,
    private readonly files: FileService,
    private readonly idempotency: IdempotencyService,
  ) {}

  /** Weergave van alle media van een oefening, in volgorde (positie, daarna id). */
  async viewsOf(tx: TenantTransaction, tenantId: string, exerciseId: string): Promise<MediaView[]> {
    const rows = await tx.exerciseMedia.findMany({
      where: { exerciseId },
      orderBy: [{ position: 'asc' }, { id: 'asc' }],
    });
    const out: MediaView[] = [];
    for (const m of rows) {
      const status = await this.files.ownedStatus(tx, tenantId, m.fileId, {
        purpose: PURPOSE,
        ownerRef: exerciseId,
      });
      out.push(toView(m, status));
    }
    return out;
  }

  /** Registreert het bestand en de mediaregel in één transactie en geeft de upload-URL terug. */
  async register(
    tenantId: string,
    actorId: string,
    exerciseId: string,
    input: {
      filename: string;
      contentType: string;
      sizeBytes: number;
      caption?: string | undefined;
    },
    idem: IdempotencyContext | undefined,
  ): Promise<IdempotentResult<MediaUpload>> {
    const caption = cleanCaption(input.caption) ?? null;
    const result = await this.idempotency
      .runInTenant(this.db, tenantId, actorId, idem, async (tx) => {
        await requireExercise(tx, tenantId, exerciseId, { writable: true, lock: true });
        const existing = await tx.exerciseMedia.findMany({
          where: { exerciseId },
          select: { position: true },
        });
        if (existing.length >= EXERCISE_MEDIA_LIMITS.maxPerExercise) {
          throw new MediaLimitReachedException();
        }
        // Type en grootte worden door Files gecontroleerd (422 `file_type_not_allowed`, `file_too_large`).
        const file = await this.files.registerUploadInTx(
          tx,
          tenantId,
          { type: 'user', id: actorId },
          {
            purpose: PURPOSE,
            filename: input.filename,
            contentType: input.contentType,
            sizeBytes: input.sizeBytes,
            ownerRef: exerciseId,
          },
        );
        const kind = file.mimeType === 'video/mp4' ? 'video' : 'image';
        const position = existing.reduce((max, m) => Math.max(max, m.position + 1), 0);
        const media = await tx.exerciseMedia.create({
          data: {
            id: uuidv7(),
            tenantId,
            exerciseId,
            fileId: file.id,
            kind,
            position,
            caption,
            createdBy: actorId,
          },
        });
        await this.audit.log(tx, tenantId, {
          actor: { type: 'user', id: actorId },
          action: 'training.exercise_media.added',
          target: { type: 'exercise', id: exerciseId },
          metadata: { mediaId: media.id, fileId: file.id, kind },
        });
        // Alleen de mediaregel gaat in het idempotentieantwoord; de ondertekende URL (kort geldig) nooit.
        return {
          fileId: file.id,
          media: toView(media, {
            id: file.id,
            status: 'pending_upload',
            purpose: PURPOSE,
            mimeType: file.mimeType,
            sizeBytes: file.sizeBytes,
            originalName: null,
            scanResult: null,
            createdAt: media.createdAt.toISOString(),
          }),
        };
      })
      .catch((error: unknown) => {
        throw translateDbError(error);
      });
    // Na de commit ondertekenen, ook bij een herhaling (verse URL), zoals CRM bij klantdocumenten.
    const signed = await this.files.presignPendingUpload(tenantId, result.value.fileId, {
      purpose: PURPOSE,
      ownerRef: exerciseId,
    });
    return {
      replayed: result.replayed,
      value: {
        media: result.value.media,
        upload: { ...signed, expiresAt: signed.expiresAt.toISOString() },
      },
    };
  }

  /** De client meldt dat de upload klaar is; de worker scant. Idempotent (Files geeft de huidige status). */
  async complete(
    tenantId: string,
    actorId: string,
    exerciseId: string,
    mediaId: string,
  ): Promise<MediaView> {
    const media = await this.db.withTenant(tenantId, async (tx) => {
      await requireExercise(tx, tenantId, exerciseId, { writable: true });
      return tx.exerciseMedia.findFirst({ where: { id: mediaId, exerciseId, tenantId } });
    });
    if (!media) throw new NotFoundApiException();
    const status = await this.files.confirmUpload(
      tenantId,
      { type: 'user', id: actorId },
      media.fileId,
      {
        purpose: PURPOSE,
        uploaderOnly: false,
      },
    );
    return toView(media, status);
  }

  update(
    tenantId: string,
    exerciseId: string,
    mediaId: string,
    input: { caption?: string | null | undefined; position?: number | undefined },
  ): Promise<MediaView> {
    const caption = cleanCaption(input.caption);
    const position = input.position as number | null | undefined;
    if (
      position === null ||
      (position !== undefined &&
        (!Number.isInteger(position) ||
          position < 0 ||
          position >= EXERCISE_MEDIA_LIMITS.maxPerExercise))
    ) {
      throw validationFailed(
        `De positie is een geheel getal van 0 tot ${(EXERCISE_MEDIA_LIMITS.maxPerExercise - 1).toString()}.`,
      );
    }
    if (caption === undefined && position === undefined) {
      throw validationFailed('Er is niets om te wijzigen.');
    }
    return this.db
      .withTenant(tenantId, async (tx) => {
        await requireExercise(tx, tenantId, exerciseId, { writable: true, lock: true });
        const existing = await tx.exerciseMedia.findFirst({
          where: { id: mediaId, exerciseId, tenantId },
        });
        if (!existing) throw new NotFoundApiException();
        const media = await tx.exerciseMedia.update({
          where: { tenantId_id: { tenantId, id: mediaId } },
          data: {
            ...(caption === undefined ? {} : { caption }),
            ...(position === undefined ? {} : { position }),
          },
        });
        const status = await this.files.ownedStatus(tx, tenantId, media.fileId, {
          purpose: PURPOSE,
          ownerRef: exerciseId,
        });
        return toView(media, status);
      })
      .catch((error: unknown) => {
        throw translateDbError(error);
      });
  }

  /** Verwijdert de mediaregel en markeert het bestand als verwijderd; Files ruimt het object op (outbox). */
  remove(tenantId: string, actorId: string, exerciseId: string, mediaId: string): Promise<void> {
    return this.db
      .withTenant(tenantId, async (tx) => {
        await requireExercise(tx, tenantId, exerciseId, { writable: true, lock: true });
        const media = await tx.exerciseMedia.findFirst({
          where: { id: mediaId, exerciseId, tenantId },
        });
        if (!media) throw new NotFoundApiException();
        await tx.exerciseMedia.delete({ where: { tenantId_id: { tenantId, id: mediaId } } });
        await this.files.markDeleted(tx, tenantId, media.fileId, { type: 'user', id: actorId });
        await this.audit.log(tx, tenantId, {
          actor: { type: 'user', id: actorId },
          action: 'training.exercise_media.removed',
          target: { type: 'exercise', id: exerciseId },
          metadata: { mediaId, fileId: media.fileId },
        });
      })
      .catch((error: unknown) => {
        throw translateDbError(error);
      });
  }

  /**
   * Ondertekende download-URL van minuten, alleen voor een `available` bestand (409 `file_not_available` anders).
   * Elke uitgifte wordt vastgelegd; de URL zelf nooit (SECURITY_PRIVACY.md §6).
   */
  async downloadUrl(
    tenantId: string,
    actorId: string,
    exerciseId: string,
    mediaId: string,
  ): Promise<{ url: string; expiresAt: string }> {
    const media = await this.db.withTenant(tenantId, async (tx) => {
      await requireExercise(tx, tenantId, exerciseId);
      return tx.exerciseMedia.findFirst({ where: { id: mediaId, exerciseId, tenantId } });
    });
    if (!media) throw new NotFoundApiException();
    const signed = await this.files.ownedDownloadUrl(tenantId, media.fileId, {
      purpose: PURPOSE,
      ownerRef: exerciseId,
    });
    await this.db.withTenant(tenantId, (tx) =>
      this.audit.log(tx, tenantId, {
        actor: { type: 'user', id: actorId },
        action: 'training.exercise_media.downloaded',
        target: { type: 'exercise', id: exerciseId },
        metadata: { mediaId, fileId: media.fileId },
      }),
    );
    return signed;
  }
}
