import { describe, expect, it } from 'vitest';
import {
  DELETION_DELAY_SECONDS,
  EXPORT_TTL_SECONDS,
  deletionExecuteAfter,
  exportExpiresAt,
  fullNameMatches,
} from './privacy.js';
import {
  base32Decode,
  base32Encode,
  buildStorageKey,
  detectMimeType,
  EQUIPMENT,
  EXERCISE_CODE_PATTERN,
  EXERCISE_LIMITS,
  EXERCISE_MEDIA_LIMITS,
  FILE_PURPOSE_POLICIES,
  MUSCLE_GROUPS,
  isEquipment,
  isMuscleGroup,
  normalizeExerciseName,
  imageDimensions,
  imageSizeAllowed,
  generateTotpSecret,
  normalizeEmail,
  openSecret,
  parseSecretKey,
  sealSecret,
  totpCode,
  totpStep,
  uuidv7,
  verifyTotp,
} from './index.js';

describe('normalizeEmail', () => {
  it('verwijdert witruimte en zet om naar kleine letters, niets anders', () => {
    expect(normalizeEmail('  Gerr+Tag@Example.COM \n')).toBe('gerr+tag@example.com');
  });
});

describe('uuidv7', () => {
  it('heeft versie 7, variant 10xx en is tijdgeordend', () => {
    const a = uuidv7(1_700_000_000_000);
    const b = uuidv7(1_700_000_000_001);
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(a < b).toBe(true);
    expect(uuidv7()).not.toBe(uuidv7());
  });
});

describe('sealSecret', () => {
  const key = parseSecretKey(Buffer.alloc(32, 7).toString('base64'));
  it('versleutelt en opent met dezelfde context', () => {
    const sealed = sealSecret('geheim', key, 'ctx');
    expect(sealed.startsWith('v1:')).toBe(true);
    expect(sealed).not.toContain('geheim');
    expect(openSecret(sealed, key, 'ctx')).toBe('geheim');
    expect(sealSecret('geheim', key, 'ctx')).not.toBe(sealed);
  });
  it('weigert een andere context, andere sleutel of gewijzigde data', () => {
    const sealed = sealSecret('geheim', key, 'ctx');
    expect(() => openSecret(sealed, key, 'andere')).toThrow();
    expect(() => openSecret(sealed, Buffer.alloc(32, 9), 'ctx')).toThrow();
    expect(() => openSecret(`${sealed.slice(0, -2)}AA`, key, 'ctx')).toThrow();
    expect(() => openSecret('v2:abc', key, 'ctx')).toThrow();
  });
  it('eist een sleutel van 32 bytes', () => {
    expect(() => parseSecretKey('abc')).toThrow(/32 bytes/);
    expect(() => parseSecretKey(undefined)).toThrow(/32 bytes/);
  });
});

describe('TOTP (RFC 6238, SHA-1, testvectoren)', () => {
  const secret = base32Encode(Buffer.from('12345678901234567890'));
  it('base32 roundtrip', () => {
    expect(base32Decode(secret).toString()).toBe('12345678901234567890');
    expect(base32Decode(generateTotpSecret())).toHaveLength(20);
  });
  it.each([
    [59, '287082'],
    [1111111109, '081804'],
    [1111111111, '050471'],
    [1234567890, '005924'],
    [2000000000, '279037'],
  ])('tijd %i geeft code %s', (seconds, code) => {
    expect(totpCode(secret, totpStep(seconds * 1000))).toBe(code);
  });
  it('verifieert binnen het venster en geeft de stap terug; daarbuiten null', () => {
    const now = 1234567890 * 1000;
    const step = totpStep(now);
    expect(verifyTotp(secret, '005924', now)).toBe(step);
    expect(verifyTotp(secret, totpCode(secret, step - 1), now)).toBe(step - 1);
    expect(verifyTotp(secret, totpCode(secret, step + 1), now)).toBe(step + 1);
    expect(verifyTotp(secret, totpCode(secret, step - 2), now)).toBeNull();
    expect(verifyTotp(secret, '12345', now)).toBeNull();
    expect(verifyTotp(secret, 'abcdef', now)).toBeNull();
  });
});

function png(width: number, height: number): Uint8Array {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, width);
  new DataView(b.buffer).setUint32(20, height);
  return b;
}

describe('bestandstypen (magic bytes)', () => {
  it('herkent PNG, JPEG, WebP en PDF aan de inhoud', () => {
    expect(detectMimeType(png(1, 1))).toBe('image/png');
    expect(detectMimeType(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    const webp = new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 ');
    expect(detectMimeType(webp)).toBe('image/webp');
    expect(detectMimeType(new TextEncoder().encode('%PDF-1.7'))).toBe('application/pdf');
  });

  it('kent geen SVG, scripts of leeg: dat is altijd null', () => {
    expect(
      detectMimeType(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>')),
    ).toBeNull();
    expect(detectMimeType(new TextEncoder().encode('MZ\x90\0'))).toBeNull();
    expect(detectMimeType(new Uint8Array())).toBeNull();
  });
});

describe('afmetingen en logo-eisen', () => {
  const limits = FILE_PURPOSE_POLICIES.tenant_logo.image;

  it('leest de afmetingen uit de PNG-kop en weigert een afgekapte kop', () => {
    expect(imageDimensions(png(512, 128), 'image/png')).toEqual({ width: 512, height: 128 });
    expect(imageDimensions(png(512, 128).slice(0, 20), 'image/png')).toBeNull();
  });

  it('past de grenzen van het logo toe: langste zijde 256-4096, kortste minstens 16', () => {
    if (!limits) throw new Error('logo heeft afmetingseisen');
    expect(imageSizeAllowed({ width: 512, height: 128 }, limits)).toBe(true);
    expect(imageSizeAllowed({ width: 255, height: 255 }, limits)).toBe(false);
    expect(imageSizeAllowed({ width: 4097, height: 100 }, limits)).toBe(false);
    expect(imageSizeAllowed({ width: 512, height: 15 }, limits)).toBe(false);
  });

  it('logo laat geen SVG toe', () => {
    expect(FILE_PURPOSE_POLICIES.tenant_logo.allowedMimeTypes).not.toContain('image/svg+xml');
  });
});

describe('buildStorageKey', () => {
  it('begint met de onderneming, bevat geen invoer en is niet te raden', () => {
    const t = '019a0000-0000-7000-8000-000000000001';
    const f = '019a0000-0000-7000-8000-000000000002';
    const a = buildStorageKey(t, f);
    expect(a.startsWith(`tenants/${t}/files/${f}-`)).toBe(true);
    expect(a).not.toBe(buildStorageKey(t, f));
    expect(a).toMatch(/^tenants\/[0-9a-f-]+\/files\/[0-9a-f-]+-[A-Za-z0-9_-]{32}$/u);
  });
});

describe('privacy: termijnen en naambevestiging', () => {
  const t0 = new Date('2030-01-01T00:00:00Z');
  it('een export vervalt na 7 dagen en een verwijdering heeft 7 dagen bedenktijd (tijd is injecteerbaar)', () => {
    expect(EXPORT_TTL_SECONDS).toBe(7 * 86400);
    expect(DELETION_DELAY_SECONDS).toBe(7 * 86400);
    expect(exportExpiresAt(t0).toISOString()).toBe('2030-01-08T00:00:00.000Z');
    expect(deletionExecuteAfter(t0).toISOString()).toBe('2030-01-08T00:00:00.000Z');
    expect(exportExpiresAt(t0, 60).toISOString()).toBe('2030-01-01T00:01:00.000Z');
  });
  it('de volledige naam moet overeenkomen (spaties en hoofdletters genegeerd, geen deelnaam)', () => {
    expect(fullNameMatches('jan  de   Vries', 'Jan', 'de Vries')).toBe(true);
    expect(fullNameMatches('Jan', 'Jan', 'de Vries')).toBe(false);
    expect(fullNameMatches('Jan de Vri', 'Jan', 'de Vries')).toBe(false);
    expect(fullNameMatches('', 'Jan', 'de Vries')).toBe(false);
  });
});

describe('MP4 en oefeningmedia (D-140)', () => {
  const ftyp = (brand: string) =>
    Uint8Array.from([0, 0, 0, 0x20, ...new TextEncoder().encode(`ftyp${brand}`), 0, 0, 0, 0]);

  it('herkent MP4 aan de ftyp-box met een bekend merk', () => {
    expect(detectMimeType(ftyp('isom'))).toBe('video/mp4');
    expect(detectMimeType(ftyp('mp42'))).toBe('video/mp4');
  });

  it('weigert QuickTime, HEIC en een afgekapte kop', () => {
    expect(detectMimeType(ftyp('qt  '))).toBeNull();
    expect(detectMimeType(ftyp('heic'))).toBeNull();
    expect(detectMimeType(Uint8Array.from([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70]))).toBeNull();
  });

  it('het doel exercise_media staat toe: PNG, JPEG, WebP en MP4, niet meer dan 100 MiB', () => {
    const p = FILE_PURPOSE_POLICIES.exercise_media;
    expect(p.ownerModule).toBe('training');
    expect([...p.allowedMimeTypes].sort()).toEqual([
      'image/jpeg',
      'image/png',
      'image/webp',
      'video/mp4',
    ]);
    expect(p.maxBytes).toBe(100 * 1024 * 1024);
    expect(EXERCISE_MEDIA_LIMITS.image.maxBytes).toBe(10 * 1024 * 1024);
    expect(EXERCISE_MEDIA_LIMITS.maxPerExercise).toBe(10);
  });
});

describe('oefeningen: codelijsten en naam (D-139, D-142)', () => {
  it('elke code voldoet aan het formaat dat de database afdwingt, zonder dubbelen', () => {
    for (const list of [MUSCLE_GROUPS, EQUIPMENT]) {
      expect(new Set(list).size).toBe(list.length);
      for (const code of list) expect(EXERCISE_CODE_PATTERN.test(code), code).toBe(true);
    }
  });

  it('kent geldige codes en weigert onbekende of verkeerd gespelde', () => {
    expect(isMuscleGroup('quadriceps')).toBe(true);
    expect(isMuscleGroup('Quadriceps')).toBe(false);
    expect(isMuscleGroup('wings')).toBe(false);
    expect(isMuscleGroup(3)).toBe(false);
    expect(isEquipment('barbell')).toBe(true);
    expect(isEquipment('jetpack')).toBe(false);
  });

  it('normaliseert de naam: trimmen, een spatie, kleine letters', () => {
    expect(normalizeExerciseName('  Bench   Press	')).toBe('bench press');
    expect(normalizeExerciseName('SQUAT')).toBe(normalizeExerciseName('squat'));
    expect(EXERCISE_LIMITS.maxAlternatives).toBe(10);
  });
});
