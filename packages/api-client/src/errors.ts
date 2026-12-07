/** Fout uit de API in het vaste foutformaat (SAAS_ARCHITECTURE.md §4.4) of een netwerkfout (`status` 0). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  get isSessionExpired(): boolean {
    return this.status === 401;
  }
}
