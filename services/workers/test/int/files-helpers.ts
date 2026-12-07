import { crc32 } from 'node:zlib';
import {
  CreateBucketCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import type { AppDatabase } from '@livcoach/database';
import { buildStorageKey, uuidv7 } from '@livcoach/domain';

/** Dezelfde lokale ontwikkelwaarden als docker-compose; in CI komen ze uit dezelfde dienst. */
export const s3Env = {
  S3_ENDPOINT: process.env.S3_ENDPOINT ?? 'http://127.0.0.1:8333',
  S3_REGION: 'us-east-1',
  S3_ACCESS_KEY: process.env.S3_ACCESS_KEY ?? 'livcoach_dev',
  S3_SECRET_KEY: process.env.S3_SECRET_KEY ?? 'livcoach_dev_secret',
  S3_BUCKET: process.env.S3_BUCKET ?? 'livcoach-test',
};

export function testS3(): S3Client {
  return new S3Client({
    endpoint: s3Env.S3_ENDPOINT,
    region: s3Env.S3_REGION,
    forcePathStyle: true,
    credentials: { accessKeyId: s3Env.S3_ACCESS_KEY, secretAccessKey: s3Env.S3_SECRET_KEY },
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
}

export async function ensureBucket(s3: S3Client): Promise<void> {
  try {
    await s3.send(new HeadBucketCommand({ Bucket: s3Env.S3_BUCKET }));
  } catch {
    await s3.send(new CreateBucketCommand({ Bucket: s3Env.S3_BUCKET }));
  }
}

/** Het standaard EICAR-testbestand: onschadelijk, door elke virusscanner als virus herkend. */
export const EICAR = Buffer.from(
  'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*',
  'latin1',
);

/** Geldige PNG-header en -structuur met de gevraagde afmetingen (zonder beeldgegevens). */
export function pngBytes(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bitdiepte
  ihdr[9] = 2; // truecolor
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

export const pdfBytes = (): Buffer =>
  Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');

export interface SeededFile {
  id: string;
  key: string;
}

/**
 * Legt een `file_assets`-rij vast (status `scanning`, zoals na het bevestigen van de upload) en zet de
 * bytes in de opslag. `declared` bepaalt de geregistreerde grootte en het type.
 */
export async function seedFile(
  app: AppDatabase,
  s3: S3Client,
  input: {
    tenantId: string;
    purpose: 'tenant_logo' | 'document';
    mimeType: string;
    content: Buffer | null;
    declaredSize?: number;
    status?: 'pending_upload' | 'scanning';
  },
): Promise<SeededFile> {
  const id = uuidv7();
  const key = buildStorageKey(input.tenantId, id);
  if (input.content) {
    await s3.send(
      new PutObjectCommand({
        Bucket: s3Env.S3_BUCKET,
        Key: key,
        Body: input.content,
        ContentType: input.mimeType,
      }),
    );
  }
  await app.withTenant(input.tenantId, (tx) =>
    tx.fileAsset.create({
      data: {
        id,
        tenantId: input.tenantId,
        purpose: input.purpose,
        ownerModule: input.purpose === 'tenant_logo' ? 'tenants' : 'files',
        ownerRef: input.purpose === 'tenant_logo' ? input.tenantId : null,
        storageKey: key,
        mimeType: input.mimeType,
        sizeBytes: input.declaredSize ?? input.content?.length ?? 1,
        status: input.status ?? 'scanning',
        uploadedByType: 'platform_admin',
        uploadedBy: uuidv7(),
      },
    }),
  );
  return { id, key };
}
