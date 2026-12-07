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

/** Voorgestelde kleur uit een 422 `color_contrast_insufficient`. */
export function contrastSuggestion(error: unknown): string | null {
  if (!(error instanceof ApiError) || error.code !== 'color_contrast_insufficient') return null;
  const details = error.details;
  if (typeof details === 'object' && details !== null && 'suggestion' in details) {
    const value = (details as { suggestion: unknown }).suggestion;
    return typeof value === 'string' ? value : null;
  }
  return null;
}
