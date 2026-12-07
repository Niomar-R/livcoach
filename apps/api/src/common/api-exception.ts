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

/** 403: geen recht of module uitgeschakeld (SAAS_ARCHITECTURE.md §4.4). */
export class ForbiddenApiException extends ApiException {
  constructor(code: string, message: string) {
    super(HttpStatus.FORBIDDEN, code, message);
  }
}

/** 409: de aanvraag botst met de huidige toestand (of met een eerder gebruikte Idempotency-Key). */
export class ConflictApiException extends ApiException {
  constructor(code: string, message: string) {
    super(HttpStatus.CONFLICT, code, message);
  }
}

/** 400: ongeldige aanvraag die geen DTO-validatiefout is (bijvoorbeeld een kapotte cursor of header). */
export class BadRequestApiException extends ApiException {
  constructor(code: string, message: string) {
    super(HttpStatus.BAD_REQUEST, code, message);
  }
}

/** 422: inhoudelijk ongeldige invoer die de DTO-validatie niet kan zien (bijvoorbeeld een onbekend plan). */
export class UnprocessableApiException extends ApiException {
  constructor(code: string, message: string) {
    super(HttpStatus.UNPROCESSABLE_ENTITY, code, message);
  }
}
