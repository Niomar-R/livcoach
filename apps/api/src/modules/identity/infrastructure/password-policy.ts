import { readFileSync } from 'node:fs';
import { normalizeEmail } from '@livcoach/domain';
import { COMMON_BASES, COMMON_PASSWORDS } from './common-passwords.js';

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

export type PasswordViolation = 'too_short' | 'too_long' | 'too_common' | 'contains_email';

function loadExtraList(path: string | undefined): readonly string[] {
  if (!path) return [];
  return readFileSync(path, 'utf8')
    .split('\n')
    .map((line) => line.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Wachtwoordeisen (IDENTITY_ACCESS.md §4): minimale lengte en een controle tegen een lokale lijst
 * van gelekte wachtwoorden. Geen verplichte tekensoorten, geen verplichte wisselperiode.
 * `COMMON_PASSWORD_FILE` wijst optioneel naar een extra lijst (één wachtwoord per regel).
 */
export class PasswordPolicy {
  private readonly common: ReadonlySet<string>;

  constructor(extraListPath: string | undefined = process.env.COMMON_PASSWORD_FILE) {
    this.common = new Set([...COMMON_PASSWORDS, ...loadExtraList(extraListPath)]);
  }

  check(password: string, email?: string): PasswordViolation[] {
    const violations: PasswordViolation[] = [];
    // Lengte in tekens (code points), niet in UTF-16-eenheden.
    const length = [...password].length;
    if (length < PASSWORD_MIN_LENGTH) violations.push('too_short');
    if (length > PASSWORD_MAX_LENGTH) violations.push('too_long');

    const lower = password.toLowerCase();
    const base = lower.replace(/[0-9!@#$%^&*()_+=.,?;:'"\\/~`|<>{}[\]-]+$/u, '');
    const trivial = new Set(lower).size < 4;
    if (this.common.has(lower) || COMMON_BASES.has(base) || trivial) violations.push('too_common');

    if (email) {
      const normalized = normalizeEmail(email);
      const local = normalized.split('@')[0] ?? '';
      if (lower === normalized || (local.length >= 6 && lower.includes(local))) {
        violations.push('contains_email');
      }
    }
    return violations;
  }
}
