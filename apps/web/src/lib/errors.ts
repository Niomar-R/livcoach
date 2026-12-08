import { ApiError } from '@livcoach/api-client';

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 0) return 'De server is niet bereikbaar. Probeer het opnieuw.';
    return error.message;
  }
  return 'Er ging iets mis. Probeer het opnieuw.';
}

export function isApiError(error: unknown, status?: number): error is ApiError {
  return error instanceof ApiError && (status === undefined || error.status === status);
}

/** Validatiefouten van de API: `details` is een lijst met teksten. */
export function errorDetails(error: unknown): string[] {
  if (!(error instanceof ApiError) || !Array.isArray(error.details)) return [];
  return error.details.filter((item): item is string => typeof item === 'string');
}

/** Code van een API-fout, bijvoorbeeld `appointment_overlap`. */
export function errorCode(error: unknown): string | null {
  return error instanceof ApiError ? error.code : null;
}
