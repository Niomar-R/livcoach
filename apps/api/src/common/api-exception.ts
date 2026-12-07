import { HttpException, HttpStatus } from '@nestjs/common';

/** Fout met een stabiele, Engelstalige machinecode (SAAS_ARCHITECTURE.md §4.4). */
export class ApiException extends HttpException {
  constructor(
    status: HttpStatus,
    readonly code: string,
    message: string,
    details?: unknown,
  ) {
    super({ code, message, ...(details === undefined ? {} : { details }) }, status);
  }
}

export class UnauthenticatedException extends ApiException {
  constructor(message = 'Niet ingelogd of sessie verlopen.') {
    super(HttpStatus.UNAUTHORIZED, 'unauthenticated', message);
  }
}

/** Eén neutrale melding voor onbekend account, fout wachtwoord, geblokkeerd en verkeerde onderneming. */
export class InvalidCredentialsException extends ApiException {
  constructor() {
    super(HttpStatus.UNAUTHORIZED, 'invalid_credentials', 'De inloggegevens zijn onjuist.');
  }
}

export class NotFoundApiException extends ApiException {
  constructor(message = 'Niet gevonden.') {
    super(HttpStatus.NOT_FOUND, 'not_found', message);
  }
}

export class RateLimitedException extends ApiException {
  constructor(readonly retryAfterSeconds: number) {
    super(
      HttpStatus.TOO_MANY_REQUESTS,
      'rate_limited',
      'Te veel pogingen. Probeer het later opnieuw.',
    );
  }
}
