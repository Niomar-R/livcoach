/** Normaliseren: witruimte verwijderen en kleine letters. Niets anders (IDENTITY_ACCESS.md §2). */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}
