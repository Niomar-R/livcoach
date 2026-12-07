import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const VERSION = 'v1';
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** Leest een AES-256-sleutel uit base64 (32 bytes). */
export function parseSecretKey(base64: string | undefined, name = 'secret key'): Buffer {
  const key = Buffer.from(base64 ?? '', 'base64');
  if (key.length !== 32) throw new Error(`${name} must be 32 bytes, base64-encoded`);
  return key;
}

/**
 * Versleutelt een geheim met AES-256-GCM. Uitvoer: `v1:<base64url(iv | tag | ciphertext)>`.
 * `context` wordt als additionele geauthenticeerde data meegegeven: een versleutelde waarde is
 * alleen te openen met dezelfde context (voorkomt dat een waarde van de ene plek op een andere
 * wordt geplakt).
 */
export function sealSecret(plaintext: string, key: Buffer, context: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(context, 'utf8'));
  const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return `${VERSION}:${Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url')}`;
}

/** Opent een waarde van `sealSecret`. Gooit bij een verkeerde sleutel, context of gewijzigde data. */
export function openSecret(sealed: string, key: Buffer, context: string): string {
  const [version, encoded] = sealed.split(':');
  if (version !== VERSION || !encoded) throw new Error('unsupported sealed secret format');
  const raw = Buffer.from(encoded, 'base64url');
  if (raw.length < IV_BYTES + TAG_BYTES) throw new Error('sealed secret too short');
  const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, IV_BYTES));
  decipher.setAAD(Buffer.from(context, 'utf8'));
  decipher.setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
  return Buffer.concat([
    decipher.update(raw.subarray(IV_BYTES + TAG_BYTES)),
    decipher.final(),
  ]).toString('utf8');
}
