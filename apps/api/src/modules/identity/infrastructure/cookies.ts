/**
 * Minimale cookiehulp: alleen wat de webmodus nodig heeft. Geen `Domain`-attribuut (host-only), altijd
 * `SameSite=Strict`, altijd `Path`. Waarden zijn tokens met een beperkt alfabet, dus zonder codering.
 */
export interface CookieOptions {
  maxAgeSeconds: number;
  path: string;
  httpOnly: boolean;
  secure: boolean;
}

const SAFE_VALUE = /^[A-Za-z0-9._~-]*$/u;
const SAFE_NAME = /^[A-Za-z0-9_-]+$/u;

export function serializeCookie(name: string, value: string, options: CookieOptions): string {
  if (!SAFE_NAME.test(name)) throw new Error('Ongeldige cookienaam');
  if (!SAFE_VALUE.test(value)) throw new Error('Ongeldige cookiewaarde');
  const parts = [
    `${name}=${value}`,
    `Max-Age=${Math.max(0, Math.floor(options.maxAgeSeconds))}`,
    `Path=${options.path}`,
    'SameSite=Strict',
  ];
  if (options.httpOnly) parts.push('HttpOnly');
  if (options.secure) parts.push('Secure');
  return parts.join('; ');
}

/** Verwijdert een cookie: zelfde naam en pad, direct verlopen. */
export function expireCookie(
  name: string,
  options: Pick<CookieOptions, 'path' | 'httpOnly' | 'secure'>,
): string {
  return serializeCookie(name, '', { ...options, maxAgeSeconds: 0 });
}

/** Leest de `Cookie`-header. Bij dubbele namen telt de eerste (de browser stuurt het specifiekste pad eerst). */
export function parseCookieHeader(header: string | string[] | undefined): Record<string, string> {
  const raw = Array.isArray(header) ? header.join('; ') : header;
  const out: Record<string, string> = {};
  if (!raw) return out;
  for (const part of raw.split(';')) {
    const pair = part.trim();
    const index = pair.indexOf('=');
    if (index < 1) continue;
    const name = pair.slice(0, index);
    const value = pair.slice(index + 1);
    if (!Object.hasOwn(out, name) && SAFE_VALUE.test(value)) out[name] = value;
  }
  return out;
}
