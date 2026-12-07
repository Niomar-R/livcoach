import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UnauthenticatedException } from '../../../common/api-exception.js';
import { SessionService } from '../application/session.service.js';
import {
  ACTOR_KEY,
  type AuthenticatedRequest,
  IS_PUBLIC_KEY,
  PLATFORM_SESSION_VALIDATOR,
  type SessionValidator,
} from '../public/auth-context.js';
import { WebAuthService } from '../application/web-auth.service.js';
import { TokenService } from '../infrastructure/tokens.js';

interface BearerRequest extends AuthenticatedRequest {
  method?: string;
  ip?: string;
  headers: Record<string, string | string[] | undefined>;
}

/**
 * Globale guard, laag 1 en 2 van IDENTITY_ACCESS.md §7.1: is de sessie geldig en niet ingetrokken,
 * en is de onderneming actief? Elk endpoint is beschermd tenzij het `@Public()` is. De tenant komt
 * uit het ondertekende token en wordt daarna tegen de database gecontroleerd; clientinvoer telt niet.
 *
 * Het toegangstoken komt uit de `Authorization: Bearer`-header (mobiel, API-clients) of, als die
 * ontbreekt, uit het HttpOnly-cookie van het actortype (web). Alleen bij cookies vragen wijzigende
 * verzoeken om CSRF-controle: een bearer-header kan een andere site niet zelf meesturen.
 * Laag 3 t/m 5 (module, recht, object) volgen in AuthorizationGuard.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
    private readonly sessions: SessionService,
    private readonly web: WebAuthService,
    @Inject(PLATFORM_SESSION_VALIDATOR) private readonly platformSessions: SessionValidator,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) return true;
    const actor =
      this.reflector.getAllAndOverride<'platform_admin' | undefined>(ACTOR_KEY, targets) ?? 'user';

    const request = context.switchToHttp().getRequest<BearerRequest>();
    const header = request.headers.authorization;
    let accessToken: string | null;
    let viaCookie = false;
    if (header === undefined) {
      accessToken = this.web.readAccessToken(request, actor);
      viaCookie = true;
    } else {
      const match = typeof header === 'string' ? /^Bearer ([^\s]+)$/u.exec(header) : null;
      accessToken = match?.[1] ?? null;
    }
    if (!accessToken) throw new UnauthenticatedException();

    const claims = await this.tokens.verifyAccessToken(accessToken, actor);
    if (!claims) throw new UnauthenticatedException();

    const auth = {
      actor: claims.actor,
      subject: claims.subject,
      tenantId: claims.tenantId,
      sessionId: claims.sessionId,
    };
    const validator = actor === 'user' ? this.sessions : this.platformSessions;
    if (!(await validator.isSessionActive(auth))) throw new UnauthenticatedException();

    if (viaCookie && this.web.requiresCsrf(request)) {
      try {
        this.web.assertCsrf(request, actor, auth.sessionId);
      } catch (error) {
        await this.web.recordRejection(
          actor,
          auth.tenantId,
          auth.subject,
          request.ip ?? null,
          (error as { code?: string }).code ?? 'csrf',
        );
        throw error;
      }
    }

    request.auth = auth;
    return true;
  }
}
