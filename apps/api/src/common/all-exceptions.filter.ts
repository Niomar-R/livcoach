import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { RateLimitedException } from './api-exception.js';

interface HttpRequestLike {
  originalUrl?: string;
  url: string;
}

interface HttpResponseLike {
  status(code: number): { json(body: unknown): void };
  setHeader(name: string, value: string): void;
}

export interface ErrorResponseBody {
  statusCode: number;
  error: string;
  /** Stabiele machinecode, alleen aanwezig bij fouten die er een hebben. */
  code?: string;
  message: string;
  details?: unknown;
  path: string;
  timestamp: string;
}

/** Zet elke fout om naar één gestructureerd foutformaat. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<HttpRequestLike>();
    const response = http.getResponse<HttpResponseLike>();

    const statusCode =
      exception instanceof HttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;

    let message = 'Interne serverfout';
    let details: unknown;
    let code: string | undefined;

    if (exception instanceof HttpException) {
      const payload = exception.getResponse();
      if (typeof payload === 'string') {
        message = payload;
      } else if (typeof payload === 'object' && payload !== null) {
        const body = payload as { message?: unknown; code?: unknown; details?: unknown };
        if (typeof body.code === 'string') code = body.code;
        if (body.details !== undefined) details = body.details;
        if (Array.isArray(body.message)) {
          message = 'Validatie mislukt';
          details = body.message;
        } else if (typeof body.message === 'string') {
          message = body.message;
        }
      }
    } else {
      this.logger.error(
        exception instanceof Error ? (exception.stack ?? exception.message) : exception,
      );
    }

    const body: ErrorResponseBody = {
      statusCode,
      error: HttpStatus[statusCode] ?? 'ERROR',
      ...(code === undefined ? {} : { code }),
      message,
      ...(details === undefined ? {} : { details }),
      path: request.originalUrl ?? request.url,
      timestamp: new Date().toISOString(),
    };

    if (exception instanceof RateLimitedException) {
      response.setHeader('Retry-After', String(exception.retryAfterSeconds));
    }
    response.status(statusCode).json(body);
  }
}
