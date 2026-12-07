import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { PlatformDatabase } from '@livcoach/database';
import {
  BadRequestApiException,
  ForbiddenApiException,
  UnauthenticatedException,
} from '../../../common/api-exception.js';
import { type AppConfig, originAllowed } from '../../../config/app-config.js';
import { APP_CONFIG, PLATFORM_DATABASE } from '../../../infrastructure/tokens.js';
import { AuditService } from '../../audit/public/audit.service.js';
import { expireCookie, parseCookieHeader, serializeCookie } from '../infrastructure/cookies.js';
import { TokenService } from '../infrastructure/tokens.js';

export type WebActor = 'user' | 'platform_admin';

export const CSRF_HEADER = 'x-csrf-token';
export const AUTH_MODE_HEADER = 'x-auth-mode';

interface WebRequest {
  method?: string;
  ip?: string;
  headers: Record<string, string | string[] | undefined>;
}

interface WebResponse {
  append(name: string, value: string): unknown;
}

interface ActorCookies {
  access: string;
  refresh: string;
  csrf: string;
  /** Het verversingstoken wordt alleen naar de authenticatie-endpoints gestuurd (`__Host-` eist `/`). */
  refreshPath: string;
  refreshIdleTtlSeconds: number;
}

export interface WebTokens {
  accessToken: string;
  refreshToken: string;
  /** Levensduur van het toegangstoken in seconden. */
  expiresIn: number;
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Webmodus voor authenticatie (IDENTITY_ACCESS.md §14): tokens in cookies in plaats van in de response,
 * met CSRF-bescherming. Tokenuitgifte en sessies blijven in Identity en Platform-identity; deze service
 * doet alleen het transport: cookies zetten en lezen, de Origin controleren en het CSRF-token uitgeven
 * en controleren.
 *
 * - Toegangstoken: HttpOnly, `__Host-` (Path=/); gaat alleen mee naar de eigen oorsprong.
 * - Verversingstoken: HttpOnly, `__Secure-` met een beperkt pad (alleen de auth-endpoints).
 * - CSRF-token: leesbaar voor JavaScript (dubbele verzending). Het is gebonden aan de sessie:
 *   `nonce.HMAC(csrfSecret, actor|sessieId|nonce)`; een gestolen of verlopen sessie geeft dus geen
 *   bruikbaar token voor een andere sessie, en een aanvaller kan geen geldig paar zelf maken.
 * - Alle cookies zijn `SameSite=Strict`, host-only en `Secure` (alleen lokaal over http uit te zetten).
 */
@Injectable()
export class WebAuthService {
  private readonly logger = new Logger(WebAuthService.name);

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(PLATFORM_DATABASE) private readonly platformDb: PlatformDatabase,
    private readonly tokens: TokenService,
    private readonly audit: AuditService,
  ) {}

  private cookies(actor: WebActor): ActorCookies {
    const secure = this.config.web.cookieSecure;
    // `__Host-` en `__Secure-` vereisen Secure; lokaal over http vallen de prefixen dus weg.
    const host = secure ? '__Host-' : '';
    const sec = secure ? '__Secure-' : '';
    return actor === 'user'
      ? {
          access: `${host}lc_at`,
          refresh: `${sec}lc_rt`,
          csrf: `${host}lc_csrf`,
          refreshPath: '/api/v1/auth',
          refreshIdleTtlSeconds: this.config.auth.tenantRefreshIdleTtlSeconds,
        }
      : {
          access: `${host}lc_pat`,
          refresh: `${sec}lc_prt`,
          csrf: `${host}lc_pcsrf`,
          refreshPath: '/api/v1/platform/auth',
          refreshIdleTtlSeconds: this.config.auth.platformRefreshIdleTtlSeconds,
        };
  }

  /** Cookiemodus staat aan met `X-Auth-Mode: cookie`. Een andere waarde is een fout, geen stille terugval. */
  isCookieMode(request: WebRequest): boolean {
    const value = request.headers[AUTH_MODE_HEADER];
    if (value === undefined) return false;
    if (value === 'cookie') return true;
    throw new BadRequestApiException('invalid_auth_mode', 'Onbekende waarde voor X-Auth-Mode.');
  }

  readAccessToken(request: WebRequest, actor: WebActor): string | null {
    return parseCookieHeader(request.headers.cookie)[this.cookies(actor).access] ?? null;
  }

  readRefreshToken(request: WebRequest, actor: WebActor): string | null {
    return parseCookieHeader(request.headers.cookie)[this.cookies(actor).refresh] ?? null;
  }

  /** Zet de drie cookies na inloggen of verversen. */
  setSession(response: WebResponse, actor: WebActor, sessionId: string, tokens: WebTokens): void {
    const names = this.cookies(actor);
    const secure = this.config.web.cookieSecure;
    const refreshMax = names.refreshIdleTtlSeconds;
    response.append(
      'Set-Cookie',
      serializeCookie(names.access, tokens.accessToken, {
        maxAgeSeconds: tokens.expiresIn,
        path: '/',
        httpOnly: true,
        secure,
      }),
    );
    response.append(
      'Set-Cookie',
      serializeCookie(names.refresh, tokens.refreshToken, {
        maxAgeSeconds: refreshMax,
        path: names.refreshPath,
        httpOnly: true,
        secure,
      }),
    );
    response.append(
      'Set-Cookie',
      serializeCookie(names.csrf, this.issueCsrfToken(actor, sessionId), {
        maxAgeSeconds: refreshMax,
        path: '/',
        httpOnly: false,
        secure,
      }),
    );
  }

  clearSession(response: WebResponse, actor: WebActor): void {
    const names = this.cookies(actor);
    const secure = this.config.web.cookieSecure;
    response.append(
      'Set-Cookie',
      expireCookie(names.access, { path: '/', httpOnly: true, secure }),
    );
    response.append(
      'Set-Cookie',
      expireCookie(names.refresh, { path: names.refreshPath, httpOnly: true, secure }),
    );
    response.append('Set-Cookie', expireCookie(names.csrf, { path: '/', httpOnly: false, secure }));
  }

  issueCsrfToken(actor: WebActor, sessionId: string): string {
    const nonce = randomBytes(16).toString('base64url');
    return `${nonce}.${this.mac(actor, sessionId, nonce)}`;
  }

  private mac(actor: WebActor, sessionId: string, nonce: string): string {
    return createHmac('sha256', this.config.web.csrfSecret)
      .update(`csrf.v1|${actor}|${sessionId}|${nonce}`)
      .digest('base64url');
  }

  private static equal(a: string, b: string): boolean {
    const x = Buffer.from(a);
    const y = Buffer.from(b);
    return x.length === y.length && timingSafeEqual(x, y);
  }

  /**
   * Origin-controle voor wijzigende verzoeken en voor inloggen in cookiemodus. Een browser stuurt bij elk
   * niet-GET-verzoek een `Origin`; ontbreekt die, dan telt de oorsprong van `Referer`; ontbreken beide (of
   * is de Origin `null`), dan wordt het verzoek geweigerd.
   */
  assertAllowedOrigin(request: WebRequest): void {
    const header = request.headers.origin;
    let origin = typeof header === 'string' ? header : undefined;
    if (origin === undefined) {
      const referer = request.headers.referer;
      if (typeof referer === 'string') {
        try {
          origin = new URL(referer).origin;
        } catch {
          origin = undefined;
        }
      }
    }
    if (!originAllowed(origin, this.config.web.allowedOrigins)) {
      throw new ForbiddenApiException(
        'csrf_origin',
        'Dit verzoek komt niet van een toegestane oorsprong.',
      );
    }
  }

  /**
   * CSRF-controle: Origin toegestaan, het `X-CSRF-Token` is gelijk aan het CSRF-cookie (dubbele
   * verzending) én de handtekening hoort bij deze sessie.
   */
  assertCsrf(request: WebRequest, actor: WebActor, sessionId: string): void {
    this.assertAllowedOrigin(request);
    const header = request.headers[CSRF_HEADER];
    const sent = typeof header === 'string' ? header : '';
    const cookie = parseCookieHeader(request.headers.cookie)[this.cookies(actor).csrf] ?? '';
    const [nonce, signature, ...rest] = sent.split('.');
    const valid =
      sent !== '' &&
      rest.length === 0 &&
      !!nonce &&
      !!signature &&
      WebAuthService.equal(sent, cookie) &&
      WebAuthService.equal(signature, this.mac(actor, sessionId, nonce));
    if (!valid) {
      throw new ForbiddenApiException('csrf_token', 'Het CSRF-token ontbreekt of is ongeldig.');
    }
  }

  /** Alleen wijzigende methodes vragen om CSRF-controle. */
  requiresCsrf(request: WebRequest): boolean {
    return !SAFE_METHODS.has((request.method ?? 'GET').toUpperCase());
  }

  /** Sessie-id uit een verversingscookie, voor de CSRF-controle op refresh en logout. */
  sessionIdFromRefreshToken(actor: WebActor, refreshToken: string): string | null {
    const parsed =
      actor === 'user'
        ? this.tokens.parseTenantRefreshToken(refreshToken)
        : this.tokens.parsePlatformRefreshToken(refreshToken);
    return parsed?.sessionId ?? null;
  }

  /**
   * Verversen in cookiemodus: Origin en CSRF-token (gebonden aan de sessie uit het verversingscookie)
   * worden eerst gecontroleerd; bij een geweigerde verversing worden de cookies gewist, zodat de
   * browser niet blijft proberen met een ingetrokken sessie. Een CSRF-fout wist niets: dat verzoek is
   * niet van de gebruiker zelf.
   */
  async refreshViaCookies(
    request: WebRequest,
    response: WebResponse,
    actor: WebActor,
    refresh: (refreshToken: string) => Promise<WebTokens>,
  ): Promise<{ expiresIn: number }> {
    this.assertAllowedOrigin(request);
    const token = this.readRefreshToken(request, actor);
    const sessionId = token ? this.sessionIdFromRefreshToken(actor, token) : null;
    if (!token || !sessionId) {
      this.clearSession(response, actor);
      throw new UnauthenticatedException();
    }
    this.assertCsrf(request, actor, sessionId);
    let pair: WebTokens;
    try {
      pair = await refresh(token);
    } catch (error) {
      if (error instanceof UnauthenticatedException) this.clearSession(response, actor);
      throw error;
    }
    this.setSession(response, actor, sessionId, pair);
    return { expiresIn: pair.expiresIn };
  }

  /** Uitloggen in cookiemodus: trekt de sessie in (als er een verversingscookie is) en wist de cookies. */
  async logoutViaCookies(
    request: WebRequest,
    response: WebResponse,
    actor: WebActor,
    logout: (refreshToken: string) => Promise<void>,
  ): Promise<void> {
    this.assertAllowedOrigin(request);
    const token = this.readRefreshToken(request, actor);
    const sessionId = token ? this.sessionIdFromRefreshToken(actor, token) : null;
    if (token && sessionId) {
      this.assertCsrf(request, actor, sessionId);
      await logout(token);
    }
    this.clearSession(response, actor);
  }

  /** Legt een geweigerd verzoek vast (best effort; breekt het verzoek niet). */
  async recordRejection(
    actor: WebActor,
    tenantId: string | null,
    subject: string,
    ip: string | null,
    code: string,
  ): Promise<void> {
    const entry = {
      eventType: 'csrf_rejected',
      actor: { type: actor, id: subject },
      ip,
      metadata: { code },
    };
    try {
      if (actor === 'user' && tenantId) {
        await this.audit.securityEventDetached(tenantId, entry);
      } else if (actor === 'platform_admin') {
        await this.platformDb.transaction((tx) => this.audit.securityEvent(tx, null, entry));
      }
    } catch {
      this.logger.warn(`csrf rejection (${code}) could not be recorded`);
    }
  }
}
