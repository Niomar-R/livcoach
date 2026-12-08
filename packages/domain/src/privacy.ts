/**
 * Regels van de module Privacy (P2.5, D-136; SECURITY_PRIVACY.md §7, §8 en §14). Eén bron voor de API, de workers en
 * de tests.
 */
export const EXPORT_JOB_STATUSES = ['queued', 'generating', 'ready', 'failed', 'expired'] as const;
export type ExportJobStatus = (typeof EXPORT_JOB_STATUSES)[number];

export const DELETION_JOB_STATUSES = [
  'scheduled',
  'cancelled',
  'purging',
  'completed',
  'failed',
] as const;
export type DeletionJobStatus = (typeof DELETION_JOB_STATUSES)[number];

/** Een export blijft 7 dagen beschikbaar en wordt daarna met het object gewist. */
export const EXPORT_TTL_SECONDS = 7 * 24 * 3600;
/** Bedenktijd tussen het plannen en het uitvoeren van een verwijdering: 7 dagen, daarin kan worden geannuleerd. */
export const DELETION_DELAY_SECONDS = 7 * 24 * 3600;
/** Maximaal aantal uitvoeringspogingen van een verwijdering (zie `privacy_fail_deletion_job`). */
export const DELETION_MAX_ATTEMPTS = 5;

/** Neutrale aanduiding die in de auditlog in de plaats komt van het id van een gewiste klant. */
export const ERASED_SUBJECT_ID = '00000000-0000-0000-0000-000000000000';

/** Tijdstip waarop een export vervalt, vanaf `now` (injecteerbaar voor tests). */
export function exportExpiresAt(now: Date, ttlSeconds: number = EXPORT_TTL_SECONDS): Date {
  return new Date(now.getTime() + ttlSeconds * 1000);
}

/** Tijdstip waarop een verwijdering mag worden uitgevoerd, vanaf `now`. */
export function deletionExecuteAfter(
  now: Date,
  delaySeconds: number = DELETION_DELAY_SECONDS,
): Date {
  return new Date(now.getTime() + delaySeconds * 1000);
}

/**
 * Normaliseert een naam voor de bevestiging bij het wissen: Unicode NFC, spaties samengevoegd, hoofdletterongevoelig.
 * De volledige naam is `voornaam achternaam`.
 */
export function normalizeFullName(value: string): string {
  return value.normalize('NFC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('nl-NL');
}

export function fullNameMatches(
  confirmation: string,
  firstName: string,
  lastName: string,
): boolean {
  return normalizeFullName(confirmation) === normalizeFullName(`${firstName} ${lastName}`);
}
