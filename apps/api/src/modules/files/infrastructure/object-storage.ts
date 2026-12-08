import type { Readable } from 'node:stream';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Inject, Injectable } from '@nestjs/common';
import type { AppConfig } from '../../../config/app-config.js';
import { APP_CONFIG } from '../../../infrastructure/tokens.js';

/**
 * Poort naar de privé-objectopslag (regel 8: externe integratie achter een adapter). De API gebruikt
 * alleen ondertekende URL's en lees-/kopbewerkingen; verwijderen doet de worker.
 */
export const OBJECT_STORAGE = Symbol('OBJECT_STORAGE');

export interface SignedUpload {
  url: string;
  method: 'PUT';
  /** Headers die de client exact zo moet meesturen: ze zitten in de handtekening. */
  headers: Record<string, string>;
  expiresAt: Date;
}

export interface ObjectHead {
  sizeBytes: number;
  contentType: string | null;
}

export interface ObjectStoragePort {
  /** Ondertekende PUT voor precies dit type en deze grootte; elke afwijking breekt de handtekening. */
  presignUpload(input: {
    key: string;
    mimeType: string;
    sizeBytes: number;
    expiresInSeconds: number;
  }): Promise<SignedUpload>;
  /** Ondertekende GET; `filename` zet `Content-Disposition: attachment` in de handtekening. */
  presignDownload(input: {
    key: string;
    mimeType: string;
    filename: string;
    expiresInSeconds: number;
  }): Promise<{ url: string; expiresAt: Date }>;
  /** Kopgegevens van een object, of `null` als het niet bestaat. */
  head(key: string): Promise<ObjectHead | null>;
  /** Inhoud als stroom (voor de logolevering via de API en de export van klantdocumenten). */
  read(key: string): Promise<Readable>;
  /** Schrijft een door het platform zelf gemaakt object (de export-ZIP van Privacy); nooit invoer van een gebruiker. */
  put(input: { key: string; body: Buffer; mimeType: string }): Promise<void>;
  /** Verwijdert een object; idempotent. Alleen voor het opruimen van een mislukte export. */
  delete(key: string): Promise<void>;
}

/** Oorsprong van een absolute publieke basis (`https://host/prefix` geeft `https://host`), anders `undefined`. */
export function publicOrigin(publicBase: string | undefined): string | undefined {
  if (!publicBase || !/^https?:\/\//iu.test(publicBase)) return undefined;
  return new URL(publicBase).origin;
}

/** Vervangt de oorsprong van een ondertekende URL door het publieke voorvoegsel (pad en query blijven). */
export function toPublicUrl(
  signed: string,
  endpoint: string,
  publicBase: string | undefined,
): string {
  if (!publicBase) return signed;
  const url = new URL(signed);
  const base = new URL(endpoint);
  // Het pad van het endpoint (bijvoorbeeld een voorvoegsel achter een gateway) hoort bij de oorsprong.
  const path = url.pathname.startsWith(base.pathname.replace(/\/$/u, ''))
    ? url.pathname.slice(base.pathname.replace(/\/$/u, '').length)
    : url.pathname;
  return `${publicBase}${path}${url.search}`;
}

const isNotFound = (error: unknown): boolean => {
  const e = error as { name?: string; $metadata?: { httpStatusCode?: number } };
  return e.name === 'NotFound' || e.name === 'NoSuchKey' || e.$metadata?.httpStatusCode === 404;
};

@Injectable()
export class S3ObjectStorage implements ObjectStoragePort {
  private readonly client: S3Client;
  /** Ondertekent voor de host waarmee de browser de opslag bereikt (zie `publicOrigin`). */
  private readonly signer: S3Client;
  private readonly signerEndpoint: string;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {
    const { storage } = config;
    const make = (endpoint: string): S3Client =>
      new S3Client({
        endpoint,
        region: storage.region,
        forcePathStyle: storage.forcePathStyle,
        credentials: { accessKeyId: storage.accessKey, secretAccessKey: storage.secretKey },
        // Geen automatische CRC-checksum in de URL: de client kent die niet vooraf.
        requestChecksumCalculation: 'WHEN_REQUIRED',
        responseChecksumValidation: 'WHEN_REQUIRED',
      });
    this.client = make(storage.endpoint);
    // De handtekening bevat de host. Achter een proxy of ingress (`S3_PUBLIC_BASE`) ziet de opslag de
    // publieke host via `X-Forwarded-Host`; daarom ondertekenen we voor de publieke oorsprong. Het
    // pad-voorvoegsel van de publieke basis hoort niet in de handtekening: de proxy haalt het weg.
    this.signerEndpoint = publicOrigin(storage.publicBase) ?? storage.endpoint;
    this.signer =
      this.signerEndpoint === storage.endpoint ? this.client : make(this.signerEndpoint);
  }

  async presignUpload(input: {
    key: string;
    mimeType: string;
    sizeBytes: number;
    expiresInSeconds: number;
  }): Promise<SignedUpload> {
    const { storage } = this.config;
    const url = await getSignedUrl(
      this.signer,
      new PutObjectCommand({
        Bucket: storage.bucket,
        Key: input.key,
        ContentType: input.mimeType,
        ContentLength: input.sizeBytes,
      }),
      {
        expiresIn: input.expiresInSeconds,
        // Type en lengte zitten in de handtekening: een andere grootte of type wordt door de opslag geweigerd.
        signableHeaders: new Set(['content-type', 'content-length']),
      },
    );
    return {
      url: toPublicUrl(url, this.signerEndpoint, storage.publicBase),
      method: 'PUT',
      headers: { 'Content-Type': input.mimeType, 'Content-Length': String(input.sizeBytes) },
      expiresAt: new Date(Date.now() + input.expiresInSeconds * 1000),
    };
  }

  async presignDownload(input: {
    key: string;
    mimeType: string;
    filename: string;
    expiresInSeconds: number;
  }): Promise<{ url: string; expiresAt: Date }> {
    const { storage } = this.config;
    const url = await getSignedUrl(
      this.signer,
      new GetObjectCommand({
        Bucket: storage.bucket,
        Key: input.key,
        ResponseContentType: input.mimeType,
        ResponseContentDisposition: contentDisposition(input.filename),
      }),
      { expiresIn: input.expiresInSeconds },
    );
    return {
      url: toPublicUrl(url, this.signerEndpoint, storage.publicBase),
      expiresAt: new Date(Date.now() + input.expiresInSeconds * 1000),
    };
  }

  async head(key: string): Promise<ObjectHead | null> {
    try {
      const out = await this.client.send(
        new HeadObjectCommand({ Bucket: this.config.storage.bucket, Key: key }),
      );
      return { sizeBytes: out.ContentLength ?? 0, contentType: out.ContentType ?? null };
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
  }

  async read(key: string): Promise<Readable> {
    const out = await this.client.send(
      new GetObjectCommand({ Bucket: this.config.storage.bucket, Key: key }),
    );
    return out.Body as Readable;
  }

  async put(input: { key: string; body: Buffer; mimeType: string }): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.config.storage.bucket,
        Key: input.key,
        Body: input.body,
        ContentType: input.mimeType,
        ContentLength: input.body.length,
      }),
    );
  }

  async delete(key: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({ Bucket: this.config.storage.bucket, Key: key }),
    );
  }
}

/** `attachment` met een veilige bestandsnaam (alleen ASCII in de gewone parameter, UTF-8 in `filename*`). */
export function contentDisposition(filename: string): string {
  // eslint-disable-next-line no-control-regex
  const clean = filename.replace(/[\u0000-\u001f\u007f"\\/;]/gu, '_').trim() || 'bestand';
  const ascii = clean.replace(/[^\x20-\x7e]/gu, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(clean)}`;
}
