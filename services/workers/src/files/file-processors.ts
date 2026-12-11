import { createHash } from 'node:crypto';
import type { AppDatabase, TenantTransaction } from '@livcoach/database';
import {
  FILE_AVAILABLE_EVENT,
  FILE_PURPOSE_POLICIES,
  maxBytesFor,
  FILE_REJECTED_EVENT,
  FILE_SNIFF_BYTES,
  type FilePurpose,
  type ScanResult,
  detectMimeType,
  imageDimensions,
  imageSizeAllowed,
} from '@livcoach/domain';
import type { Job } from 'bullmq';
import type { ObjectStoragePort } from './storage.port.js';
import type { VirusScannerPort } from './scanner.port.js';

export const FILE_SCAN_QUEUE = 'file-scan';
export const FILE_PURGE_QUEUE = 'file-purge';

/** Jobpayload: alleen identifiers. De onderneming komt uit het event (geschreven door de API), niet van een client. */
export interface FileJobData {
  eventId: string;
  tenantId: string;
  fileId: string;
}

export interface FileProcessorDeps {
  db: AppDatabase;
  storage: ObjectStoragePort;
  scanner: VirusScannerPort;
  log?: (message: string) => void;
}

interface Decision {
  result: ScanResult;
  detail: string | null;
  checksum: string | null;
}

/** Schrijft een auditregel namens het systeem (de worker heeft de AuditService van de API niet). */
async function audit(
  tx: TenantTransaction,
  tenantId: string,
  action: string,
  fileId: string,
  metadata: Record<string, unknown>,
): Promise<void> {
  await tx.auditLog.create({
    data: {
      tenantId,
      actorType: 'system',
      action,
      targetType: 'file',
      targetId: fileId,
      metadata: metadata as object,
    },
  });
}

/** Alleen tekens die in een handtekeningnaam passen; geen vrije tekst in de database. */
const cleanSignature = (name: string): string =>
  name.replace(/[^A-Za-z0-9._\-/ ]/gu, '_').slice(0, 200);

/**
 * Scan na upload (D-132): leest het object één keer, berekent SHA-256, bepaalt het werkelijke type
 * uit de eerste bytes, controleert grootte en (voor logo's) afmetingen en stuurt de inhoud naar
 * ClamAV. Pas bij een schone uitkomst wordt het bestand `available`. Is de scanner onbereikbaar, dan
 * gooit dit: het bestand blijft `scanning` (dus onbereikbaar voor gebruikers) en BullMQ probeert het
 * opnieuw. Er is geen pad waarop een onbeoordeeld bestand beschikbaar wordt.
 */
export function createScanProcessor(deps: FileProcessorDeps) {
  const { db, storage, scanner } = deps;

  async function decide(
    storageKey: string,
    declaredMime: string,
    declaredSize: number,
    purpose: FilePurpose,
  ): Promise<Decision> {
    const policy = FILE_PURPOSE_POLICIES[purpose];
    const object = await storage.read(storageKey);
    if (!object) return { result: 'object_missing', detail: null, checksum: null };
    // Grootte vooraf: een afwijkend object wordt niet eens naar de scanner gestuurd.
    if (object.sizeBytes !== declaredSize || object.sizeBytes > maxBytesFor(policy, declaredMime)) {
      object.body.destroy();
      return {
        result: 'size_mismatch',
        detail: `${object.sizeBytes.toString()} bytes, verwacht ${declaredSize.toString()}`,
        checksum: null,
      };
    }
    const body = object.body as AsyncIterable<Buffer>;
    const hash = createHash('sha256');
    const head: Buffer[] = [];
    let headBytes = 0;
    let total = 0;
    async function* tee(): AsyncGenerator<Uint8Array> {
      for await (const chunk of body) {
        total += chunk.length;
        hash.update(chunk);
        if (headBytes < FILE_SNIFF_BYTES) {
          head.push(chunk);
          headBytes += chunk.length;
        }
        yield chunk;
      }
    }
    // Geen vroege exit bij een ander type: de scanner krijgt altijd de volledige inhoud.
    const verdict = await scanner.scan(tee());
    const checksum = hash.digest('hex');
    if (!verdict.clean) {
      return { result: 'infected', detail: cleanSignature(verdict.signature), checksum };
    }
    if (total !== declaredSize) {
      return { result: 'size_mismatch', detail: `${total.toString()} bytes gelezen`, checksum };
    }
    const bytes = Buffer.concat(head).subarray(0, FILE_SNIFF_BYTES);
    const detected = detectMimeType(bytes);
    if (!detected || detected !== declaredMime || !policy.allowedMimeTypes.includes(detected)) {
      return { result: 'type_mismatch', detail: detected ?? 'onbekend', checksum };
    }
    if (policy.image) {
      const size = imageDimensions(bytes, detected);
      if (!size || !imageSizeAllowed(size, policy.image)) {
        return {
          result: 'dimensions_invalid',
          detail: size ? `${size.width.toString()}x${size.height.toString()}` : 'onleesbaar',
          checksum,
        };
      }
    }
    return { result: 'clean', detail: null, checksum };
  }

  return async function processScan(job: Job<FileJobData>): Promise<void> {
    const { tenantId, fileId } = job.data;
    const file = await db.withTenant(tenantId, (tx) =>
      tx.fileAsset.findFirst({ where: { id: fileId, tenantId } }),
    );
    if (!file) return; // onbekend bestand (of andere onderneming): niets te doen
    if (file.status === 'rejected' && !file.purgedAt) {
      await purgeObject(deps, tenantId, file.id, file.storageKey); // eerdere poging brak halverwege af
      return;
    }
    if (file.status !== 'scanning') return; // al afgehandeld: idempotent

    const decision = await decide(
      file.storageKey,
      file.mimeType,
      file.sizeBytes,
      file.purpose as FilePurpose,
    );

    const outcome = await db.withTenant(tenantId, async (tx) => {
      const clean = decision.result === 'clean';
      const moved = await tx.fileAsset.updateMany({
        where: { id: fileId, tenantId, status: 'scanning' },
        data: clean
          ? {
              status: 'available',
              scanResult: 'clean',
              checksum: decision.checksum,
              scannedAt: new Date(),
            }
          : {
              status: 'rejected',
              scanResult: decision.result,
              scanDetail: decision.detail,
              checksum: decision.checksum,
              scannedAt: new Date(),
            },
      });
      if (moved.count !== 1) return null;
      await tx.outboxEvent.create({
        data: {
          tenantId,
          eventType: clean ? FILE_AVAILABLE_EVENT : FILE_REJECTED_EVENT,
          payload: { fileId, purpose: file.purpose },
        },
      });
      await audit(
        tx,
        tenantId,
        clean ? 'files.file.available' : 'files.file.rejected',
        fileId,
        clean ? {} : { result: decision.result },
      );
      return clean ? 'available' : 'rejected';
    });
    deps.log?.(`bestand ${fileId}: ${outcome ?? 'onveranderd'} (${decision.result})`);
    // Quarantaine: een afgekeurd object wordt direct uit de opslag verwijderd.
    if (outcome === 'rejected') await purgeObject(deps, tenantId, fileId, file.storageKey);
  };
}

/** Verwijdert het object en legt vast dat het weg is (`purged_at`); idempotent. */
async function purgeObject(
  deps: FileProcessorDeps,
  tenantId: string,
  fileId: string,
  storageKey: string,
): Promise<void> {
  await deps.storage.delete(storageKey);
  await deps.db.withTenant(tenantId, async (tx) => {
    const moved = await tx.fileAsset.updateMany({
      where: { id: fileId, tenantId, purgedAt: null, status: { in: ['deleted', 'rejected'] } },
      data: { purgedAt: new Date() },
    });
    if (moved.count === 1) await audit(tx, tenantId, 'files.file.purged', fileId, {});
  });
}

/** Ruimt het object op van een bestand dat de API als verwijderd heeft gemarkeerd. */
export function createPurgeProcessor(deps: FileProcessorDeps) {
  return async function processPurge(job: Job<FileJobData>): Promise<void> {
    const { tenantId, fileId } = job.data;
    const file = await deps.db.withTenant(tenantId, (tx) =>
      tx.fileAsset.findFirst({ where: { id: fileId, tenantId } }),
    );
    // Alleen wat echt als verwijderd is gemarkeerd; nooit een beschikbaar bestand.
    if (file?.status !== 'deleted' || file.purgedAt) return;
    await purgeObject(deps, tenantId, fileId, file.storageKey);
  };
}
