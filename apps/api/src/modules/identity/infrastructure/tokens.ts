import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { SignJWT, jwtVerify } from 'jose';
import type { AppConfig } from '../../../config/app-config.js';
import { APP_CONFIG } from '../../../infrastructure/tokens.js';

export type ActorKind = 'user' | 'platform_admin';

/** Wat een geverifieerd toegangstoken bevat. Geen rollen of rechten (IDENTITY_ACCESS.md §5). */
export interface AccessClaims {
  actor: ActorKind;
  /** `user_id` of `platform_admin_id`. */
  subject: string;
  /** Aanwezig voor tenantgebruikers, `null` voor platformbeheerders. */
  tenantId: string | null;
  sessionId: string;
}

const ISSUER = 'livcoach';
const AUDIENCE: Record<ActorKind, string> = {
  user: 'livcoach-tenant',
  platform_admin: 'livcoach-platform',
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SECRET = /^[A-Za-z0-9_-]{43}$/;

export interface ParsedRefreshToken {
  tenantId: string | null;
  sessionId: string;
  secret: string;
}

export function hashSecret(secret: string): string {
  return createHash('sha256').update(secret).digest('hex');
}

export function constantTimeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** 256 bits willekeur, base64url (43 tekens). Het token zelf is het geheim; alleen de hash wordt bewaard. */
export function newSecret(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * Tokenformaten:
 * - toegangstoken: JWT (HS256), `sub`, `tid`, `sid`, `act`; aparte sleutel en `aud` per actortype.
 * - verversingstoken tenant: `t1.<tenantId>.<sessionId>.<secret>`; platform: `p1.<sessionId>.<secret>`.
 *   De tenant staat in het token zodat de validatie binnen RLS van die onderneming kan lopen; het
 *   token is pas geldig als de hash van `secret` met de sessie overeenkomt.
 * - herstel-token: `<tenantId>.<secret>`. Uitnodigingstoken: alleen `<secret>`.
 */
@Injectable()
export class TokenService {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  async signAccessToken(claims: AccessClaims): Promise<{ token: string; expiresIn: number }> {
    const platform = claims.actor === 'platform_admin';
    const ttl = platform
      ? this.config.auth.platformAccessTtlSeconds
      : this.config.auth.tenantAccessTtlSeconds;
    const token = await new SignJWT({
      ...(claims.tenantId ? { tid: claims.tenantId } : {}),
      sid: claims.sessionId,
      act: claims.actor,
    })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(claims.subject)
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE[claims.actor])
      .setIssuedAt()
      .setExpirationTime(`${ttl}s`)
      .sign(platform ? this.config.auth.platformAccessSecret : this.config.auth.tenantAccessSecret);
    return { token, expiresIn: ttl };
  }

  /** Geeft de claims, of `null` bij elke fout (verlopen, verkeerde sleutel, verkeerd actortype). */
  async verifyAccessToken(token: string, actor: ActorKind): Promise<AccessClaims | null> {
    try {
      const { payload } = await jwtVerify(
        token,
        actor === 'platform_admin'
          ? this.config.auth.platformAccessSecret
          : this.config.auth.tenantAccessSecret,
        { algorithms: ['HS256'], issuer: ISSUER, audience: AUDIENCE[actor], clockTolerance: 5 },
      );
      const { sub, sid, tid, act } = payload as Record<string, unknown>;
      if (act !== actor || typeof sub !== 'string' || typeof sid !== 'string') return null;
      if (!UUID.test(sub) || !UUID.test(sid)) return null;
      if (actor === 'user' && (typeof tid !== 'string' || !UUID.test(tid))) return null;
      return {
        actor,
        subject: sub,
        sessionId: sid,
        tenantId: actor === 'user' ? (tid as string) : null,
      };
    } catch {
      return null;
    }
  }

  formatTenantRefreshToken(tenantId: string, sessionId: string, secret: string): string {
    return `t1.${tenantId}.${sessionId}.${secret}`;
  }

  formatPlatformRefreshToken(sessionId: string, secret: string): string {
    return `p1.${sessionId}.${secret}`;
  }

  parseTenantRefreshToken(token: string): (ParsedRefreshToken & { tenantId: string }) | null {
    const [kind, tenantId, sessionId, secret, ...rest] = token.split('.');
    if (kind !== 't1' || rest.length > 0) return null;
    if (!tenantId || !sessionId || !secret) return null;
    if (!UUID.test(tenantId) || !UUID.test(sessionId) || !SECRET.test(secret)) return null;
    return { tenantId, sessionId, secret };
  }

  parsePlatformRefreshToken(token: string): ParsedRefreshToken | null {
    const [kind, sessionId, secret, ...rest] = token.split('.');
    if (kind !== 'p1' || rest.length > 0 || !sessionId || !secret) return null;
    if (!UUID.test(sessionId) || !SECRET.test(secret)) return null;
    return { tenantId: null, sessionId, secret };
  }

  formatResetToken(tenantId: string, secret: string): string {
    return `${tenantId}.${secret}`;
  }

  parseResetToken(token: string): { tenantId: string; secret: string } | null {
    const [tenantId, secret, ...rest] = token.split('.');
    if (rest.length > 0 || !tenantId || !secret) return null;
    if (!UUID.test(tenantId) || !SECRET.test(secret)) return null;
    return { tenantId, secret };
  }

  isInvitationToken(token: string): boolean {
    return SECRET.test(token);
  }
}
