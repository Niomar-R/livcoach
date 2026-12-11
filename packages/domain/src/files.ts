import { randomBytes } from 'node:crypto';

/**
 * Bestandsregels van de module Files (SECURITY_PRIVACY.md §4, D-132). Eén bron voor API (registratie)
 * en workers (controle na upload): een vaste lijst toegestane typen en een maximale grootte per doel.
 */
export const FILE_STATUSES = [
  'pending_upload',
  'scanning',
  'available',
  'rejected',
  'deleted',
] as const;
export type FileStatus = (typeof FILE_STATUSES)[number];

/** Uitkomst van de controle na upload; alles behalve `clean` zet het bestand op `rejected`. */
export const SCAN_RESULTS = [
  'clean',
  'infected',
  'type_mismatch',
  'size_mismatch',
  'object_missing',
  'dimensions_invalid',
] as const;
export type ScanResult = (typeof SCAN_RESULTS)[number];

export const FILE_PURPOSES = [
  'tenant_logo',
  'document',
  'client_document',
  'privacy_export',
  'exercise_media',
] as const;
export type FilePurpose = (typeof FILE_PURPOSES)[number];

export interface ImageLimits {
  /** Langste zijde in pixels: minimaal (leesbaarheid) en maximaal (bescherming tegen decompressiebommen). */
  minLongestSide: number;
  maxSide: number;
  minShortestSide: number;
}

export interface FilePurposePolicy {
  purpose: FilePurpose;
  /** Module die het bestand bezit (kolom `owner_module`). */
  ownerModule: 'tenants' | 'files' | 'crm' | 'privacy' | 'training';
  /** Toegestane, daadwerkelijk gedetecteerde typen (magic bytes). Verder niets. */
  allowedMimeTypes: readonly string[];
  maxBytes: number;
  /** Strengere grens per gedetecteerd type, als dat lager is dan `maxBytes` (oefeningmedia: afbeelding 10 MiB). */
  maxBytesByMime?: Readonly<Record<string, number>>;
  /** Alleen voor afbeeldingen die als branding worden getoond. */
  image?: ImageLimits;
}

const MIB = 1024 * 1024;

/**
 * Logo (DESIGN_SYSTEM.md §3.3): PNG, JPEG of WebP, maximaal 512 KiB. SVG is bewust uitgesloten: een
 * vectorbestand kan scripts bevatten en saneren is een eigen aanvalsoppervlak (zie DESIGN_SYSTEM.md DS-06).
 */
export const FILE_PURPOSE_POLICIES: Readonly<Record<FilePurpose, FilePurposePolicy>> = {
  tenant_logo: {
    purpose: 'tenant_logo',
    ownerModule: 'tenants',
    allowedMimeTypes: ['image/png', 'image/jpeg', 'image/webp'],
    maxBytes: 512 * 1024,
    image: { minLongestSide: 256, maxSide: 4096, minShortestSide: 16 },
  },
  document: {
    purpose: 'document',
    ownerModule: 'files',
    allowedMimeTypes: ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'],
    maxBytes: 10 * MIB,
  },
  // Klantdocument (CRM, P2.2): zelfde typen en grens als `document`; `owner_ref` is de klant. Alleen bereikbaar
  // via CRM (dossierrecht en zichtbaarheid), nooit via de algemene Files-endpoints.
  client_document: {
    purpose: 'client_document',
    ownerModule: 'crm',
    allowedMimeTypes: ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'],
    maxBytes: 10 * MIB,
  },
  // Export-ZIP van de Privacy-module (P2.5, D-136): door het platform gegenereerd (nooit geüpload door een
  // gebruiker), `owner_ref` is de exportjob. Alleen bereikbaar via de Privacy-endpoints.
  privacy_export: {
    purpose: 'privacy_export',
    ownerModule: 'privacy',
    allowedMimeTypes: ['application/zip'],
    maxBytes: 100 * MIB,
  },
  // Mediabestand bij een oefening (Training, P3.1, D-140): afbeeldingen en korte video's (MP4); `owner_ref` is de
  // oefening. Alleen bereikbaar via de Training-routes, nooit via de algemene Files-endpoints. De grens per
  // type staat in `maxBytesByMime` (afbeelding 10 MiB); `maxBytes` (video 100 MiB) geldt voor de rest.
  exercise_media: {
    purpose: 'exercise_media',
    ownerModule: 'training',
    allowedMimeTypes: ['image/png', 'image/jpeg', 'image/webp', 'video/mp4'],
    maxBytes: 100 * MIB,
    maxBytesByMime: { 'image/png': 10 * MIB, 'image/jpeg': 10 * MIB, 'image/webp': 10 * MIB },
  },
};

/** Maximale grootte voor een bestand van dit doel met dit (gedetecteerde) type: de enige bron voor API en worker. */
export function maxBytesFor(policy: FilePurposePolicy, mimeType: string): number {
  return policy.maxBytesByMime?.[mimeType] ?? policy.maxBytes;
}

/** Grenzen van oefeningmedia per soort (D-140). */
export const EXERCISE_MEDIA_LIMITS = {
  image: {
    mimeTypes: ['image/png', 'image/jpeg', 'image/webp'],
    maxBytes: FILE_PURPOSE_POLICIES.exercise_media.maxBytesByMime?.['image/png'] ?? 10 * MIB,
  },
  video: { mimeTypes: ['video/mp4'], maxBytes: 100 * MIB },
  maxPerExercise: 10,
} as const;

export function isFilePurpose(value: unknown): value is FilePurpose {
  return typeof value === 'string' && (FILE_PURPOSES as readonly string[]).includes(value);
}

/** Absolute bovengrens, ook vastgelegd als CHECK in de database. */
export const FILE_ABSOLUTE_MAX_BYTES = 100 * MIB;

/** Aantal bytes dat een scan minimaal moet kunnen inspecteren voor type en afmetingen. */
export const FILE_SNIFF_BYTES = MIB;

/** Levensduren van ondertekende URL's in seconden (SECURITY_PRIVACY.md §4). */
export const SIGNED_UPLOAD_URL_TTL_SECONDS = 300;
export const SIGNED_DOWNLOAD_URL_TTL_SECONDS = 60;

/** Outbox-events van Files (SAAS_ARCHITECTURE.md §3.2). */
export const FILE_SCAN_REQUESTED_EVENT = 'files.file.scan_requested';
export const FILE_AVAILABLE_EVENT = 'files.file.available';
export const FILE_REJECTED_EVENT = 'files.file.rejected';
export const FILE_DELETED_EVENT = 'files.file.deleted';

/**
 * Opslagsleutel: begint met de onderneming (vangnet, geen toegangscontrole) en bevat 192 bits
 * willekeurigheid, dus niet te raden. Bevat geen bestandsnaam of andere invoer van de gebruiker.
 */
export function buildStorageKey(tenantId: string, fileId: string): string {
  return `tenants/${tenantId}/files/${fileId}-${randomBytes(24).toString('base64url')}`;
}

const startsWith = (bytes: Uint8Array, signature: readonly number[], offset = 0): boolean =>
  bytes.length >= offset + signature.length && signature.every((b, i) => bytes[offset + i] === b);

const ascii = (text: string): number[] => [...text].map((c) => c.charCodeAt(0));

const MP4_BRANDS: ReadonlySet<string> = new Set([
  'isom',
  'iso2',
  'iso4',
  'iso5',
  'iso6',
  'mp41',
  'mp42',
  'avc1',
  'dash',
  'MSNV',
  'M4V ',
]);

/**
 * Bepaalt het werkelijke type uit de eerste bytes (magic bytes), los van extensie of opgegeven type.
 * Kent alleen de typen die ergens in `FILE_PURPOSE_POLICIES` voorkomen; al het andere is `null`.
 */
export function detectMimeType(head: Uint8Array): string | null {
  if (startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith(head, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(head, ascii('RIFF')) && startsWith(head, ascii('WEBP'), 8)) return 'image/webp';
  if (startsWith(head, ascii('%PDF-'))) return 'application/pdf';
  // MP4: een `ftyp`-box op byte 4 met een bekend merk (D-140). QuickTime, HEIC en audio-only merken vallen af.
  if (startsWith(head, ascii('ftyp'), 4) && head.length >= 12) {
    const brand = String.fromCharCode(...head.subarray(8, 12));
    if (MP4_BRANDS.has(brand)) return 'video/mp4';
  }
  return null;
}

export interface ImageSize {
  width: number;
  height: number;
}

const u16be = (b: Uint8Array, o: number): number => ((b[o] ?? 0) << 8) | (b[o + 1] ?? 0);
const u24le = (b: Uint8Array, o: number): number =>
  (b[o] ?? 0) | ((b[o + 1] ?? 0) << 8) | ((b[o + 2] ?? 0) << 16);
const u32be = (b: Uint8Array, o: number): number =>
  (b[o] ?? 0) * 2 ** 24 + ((b[o + 1] ?? 0) << 16) + ((b[o + 2] ?? 0) << 8) + (b[o + 3] ?? 0);

/** Afmetingen uit de header van PNG, JPEG of WebP; `null` als ze niet te lezen zijn (dan weigeren). */
export function imageDimensions(bytes: Uint8Array, mimeType: string): ImageSize | null {
  if (mimeType === 'image/png') {
    // Signatuur (8) + lengte (4) + "IHDR" (4), dan breedte en hoogte als 32 bits.
    if (bytes.length < 24 || !startsWith(bytes, ascii('IHDR'), 12)) return null;
    return { width: u32be(bytes, 16), height: u32be(bytes, 20) };
  }
  if (mimeType === 'image/webp') {
    const kind = String.fromCharCode(...bytes.subarray(12, 16));
    if (kind === 'VP8X' && bytes.length >= 30) {
      return { width: u24le(bytes, 24) + 1, height: u24le(bytes, 27) + 1 };
    }
    if (kind === 'VP8L' && bytes.length >= 25 && bytes[20] === 0x2f) {
      const b = (i: number): number => bytes[i] ?? 0;
      return {
        width: (b(21) | ((b(22) & 0x3f) << 8)) + 1,
        height: ((b(22) >> 6) | (b(23) << 2) | ((b(24) & 0x0f) << 10)) + 1,
      };
    }
    if (kind === 'VP8 ' && bytes.length >= 30 && startsWith(bytes, [0x9d, 0x01, 0x2a], 23)) {
      return {
        width: ((bytes[26] ?? 0) | ((bytes[27] ?? 0) << 8)) & 0x3fff,
        height: ((bytes[28] ?? 0) | ((bytes[29] ?? 0) << 8)) & 0x3fff,
      };
    }
    return null;
  }
  if (mimeType === 'image/jpeg') {
    let offset = 2;
    while (offset + 4 <= bytes.length) {
      if (bytes[offset] !== 0xff) return null;
      const marker = bytes[offset + 1] ?? 0;
      if (marker === 0xff) {
        offset += 1;
        continue;
      }
      // Markers zonder lengte.
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        offset += 2;
        continue;
      }
      const length = u16be(bytes, offset + 2);
      // SOF0..SOF15 behalve DHT (C4), JPG (C8) en DAC (CC).
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        if (offset + 9 > bytes.length) return null;
        return { height: u16be(bytes, offset + 5), width: u16be(bytes, offset + 7) };
      }
      if (length < 2) return null;
      offset += 2 + length;
    }
    return null;
  }
  return null;
}

/** Of de afmetingen aan de eisen van een doel voldoen. */
export function imageSizeAllowed(size: ImageSize, limits: ImageLimits): boolean {
  const longest = Math.max(size.width, size.height);
  const shortest = Math.min(size.width, size.height);
  return (
    longest >= limits.minLongestSide &&
    longest <= limits.maxSide &&
    shortest >= limits.minShortestSide
  );
}
