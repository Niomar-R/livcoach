import { describe, expect, it } from 'vitest';
import {
  base32Decode,
  base32Encode,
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
