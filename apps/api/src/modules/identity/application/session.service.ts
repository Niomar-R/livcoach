import { Inject, Injectable } from '@nestjs/common';
import type { AppDatabase, TenantTransaction } from '@livcoach/database';
import { uuidv7 } from '@livcoach/domain';
import { UnauthenticatedException } from '../../../common/api-exception.js';
import type { AppConfig } from '../../../config/app-config.js';
import { APP_CONFIG, APP_DATABASE } from '../../../infrastructure/tokens.js';
import { AuditService } from '../../audit/public/audit.service.js';
import {
  constantTimeEqual,
  hashSecret,
  newSecret,
  TokenService,
} from '../infrastructure/tokens.js';
import type { AuthContext, SessionValidator } from '../public/auth-context.js';

export interface ClientInfo {
  ip: string | null;
  userAgent: string | null;
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
  /** Levensduur van het toegangstoken in seconden. */
  expiresIn: number;
}

export type SessionRevokeReason =
  | 'logout'
  | 'user_revoked'
  | 'password_changed'
  | 'password_reset'
  | 'user_deactivated'
  | 'refresh_token_reuse'
  | 'admin_revoked'
  | 'tenant_blocked'
  | 'platform_blocked';

const DEVICE_MAX = 200;

/** Sessies van tenantgebruikers: aanmaken, verversen met rotatie, intrekken, valideren (D-066). */
@Injectable()
export class SessionService implements SessionValidator {
  constructor(
    @Inject(APP_DATABASE) private readonly db: AppDatabase,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly tokens: TokenService,
    private readonly audit: AuditService,
  ) {}

  /** Laag 1 en 2: sessie niet ingetrokken en niet verlopen, account en onderneming actief. */
  async isSessionActive(auth: AuthContext): Promise<boolean> {
    if (!auth.tenantId) return false;
    return this.db.withTenant(auth.tenantId, async (tx) => {
      const tenant = await tx.tenant.findUnique({
        where: { id: auth.tenantId as string },
        select: { status: true },
      });
      if (tenant?.status !== 'active') return false;
      const now = new Date();
      const session = await tx.userSession.findFirst({
        where: {
          id: auth.sessionId,
          userId: auth.subject,
          revokedAt: null,
          expiresAt: { gt: now },
          absoluteExpiresAt: { gt: now },
        },
        select: { user: { select: { status: true } } },
      });
      return session?.user.status === 'active';
    });
  }

  /** Maakt een sessie aan in de lopende transactie en geeft het verversingstoken terug. */
  async createSession(
    tx: TenantTransaction,
    tenantId: string,
    userId: string,
    client: ClientInfo,
  ): Promise<{ sessionId: string; refreshToken: string }> {
    const sessionId = uuidv7();
    const secret = newSecret();
    const now = Date.now();
    const absolute = new Date(now + this.config.auth.tenantRefreshAbsoluteTtlSeconds * 1000);
    const idle = new Date(now + this.config.auth.tenantRefreshIdleTtlSeconds * 1000);
    await tx.userSession.create({
      data: {
        id: sessionId,
        tenantId,
        userId,
        refreshTokenHash: hashSecret(secret),
        device: client.userAgent?.slice(0, DEVICE_MAX) ?? null,
        ip: client.ip,
        expiresAt: idle < absolute ? idle : absolute,
        absoluteExpiresAt: absolute,
      },
    });
    return {
      sessionId,
      refreshToken: this.tokens.formatTenantRefreshToken(tenantId, sessionId, secret),
    };
  }

  async tokenPair(
    tenantId: string,
    userId: string,
    sessionId: string,
    refreshToken: string,
  ): Promise<TokenPair> {
    const access = await this.tokens.signAccessToken({
      actor: 'user',
      subject: userId,
      tenantId,
      sessionId,
    });
    return {
      accessToken: access.token,
      refreshToken,
      tokenType: 'Bearer',
      expiresIn: access.expiresIn,
    };
  }

  /**
   * Verversen met rotatie. Bij elk gebruik wordt het verversingstoken vervangen. Een token dat niet
   * (meer) het huidige is, geldt als hergebruik (diefstal): de hele sessie wordt ingetrokken en er
   * komt een `security_events`-rij (IDENTITY_ACCESS.md §5). Elke andere fout is één neutrale 401.
   */
  async refresh(rawToken: string, client: ClientInfo): Promise<TokenPair> {
    const parsed = this.tokens.parseTenantRefreshToken(rawToken);
    if (!parsed) throw new UnauthenticatedException();
    const { tenantId, sessionId, secret } = parsed;

    type Outcome =
      | { kind: 'ok'; userId: string; refreshToken: string }
      | { kind: 'reuse' }
      | { kind: 'invalid' };

    const outcome = await this.db.withTenant(tenantId, async (tx): Promise<Outcome> => {
      const now = new Date();
      const session = await tx.userSession.findUnique({
        where: { tenantId_id: { tenantId, id: sessionId } },
        select: {
          userId: true,
          refreshTokenHash: true,
          revokedAt: true,
          expiresAt: true,
          absoluteExpiresAt: true,
          user: { select: { status: true } },
          tenant: { select: { status: true } },
        },
      });
      if (!session || session.revokedAt) return { kind: 'invalid' };

      const presented = hashSecret(secret);
      if (!constantTimeEqual(presented, session.refreshTokenHash)) {
        return this.revokeForReuse(tx, tenantId, sessionId, session.userId, client).then(
          () => ({ kind: 'reuse' }) as const,
        );
      }
      if (session.expiresAt <= now || session.absoluteExpiresAt <= now) return { kind: 'invalid' };
      if (session.user.status !== 'active' || session.tenant.status !== 'active') {
        return { kind: 'invalid' };
      }

      const nextSecret = newSecret();
      const idle = new Date(now.getTime() + this.config.auth.tenantRefreshIdleTtlSeconds * 1000);
      // Compare-and-swap: een gelijktijdige tweede verversing met hetzelfde token verliest.
      const rotated = await tx.userSession.updateMany({
        where: {
          tenantId,
          id: sessionId,
          refreshTokenHash: session.refreshTokenHash,
          revokedAt: null,
        },
        data: {
          refreshTokenHash: hashSecret(nextSecret),
          previousRefreshTokenHash: session.refreshTokenHash,
          rotatedAt: now,
          rotationCount: { increment: 1 },
          lastUsedAt: now,
          expiresAt: idle < session.absoluteExpiresAt ? idle : session.absoluteExpiresAt,
          ip: client.ip,
        },
      });
      if (rotated.count !== 1) {
        return this.revokeForReuse(tx, tenantId, sessionId, session.userId, client).then(
          () => ({ kind: 'reuse' }) as const,
        );
      }
      return {
        kind: 'ok',
        userId: session.userId,
        refreshToken: this.tokens.formatTenantRefreshToken(tenantId, sessionId, nextSecret),
      };
    });

    if (outcome.kind !== 'ok') throw new UnauthenticatedException();
    return this.tokenPair(tenantId, outcome.userId, sessionId, outcome.refreshToken);
  }

  private async revokeForReuse(
    tx: TenantTransaction,
    tenantId: string,
    sessionId: string,
    userId: string,
    client: ClientInfo,
  ): Promise<void> {
    await tx.userSession.updateMany({
      where: { tenantId, id: sessionId, revokedAt: null },
      data: {
        revokedAt: new Date(),
        revokedReason: 'refresh_token_reuse' satisfies SessionRevokeReason,
      },
    });
    await this.audit.securityEvent(tx, tenantId, {
      eventType: 'refresh_token_reuse',
      actor: { type: 'user', id: userId },
      ip: client.ip,
      metadata: { sessionId },
    });
  }

  /** Trekt alle open sessies van een account in (wachtwoordwijziging, -herstel, deactiveren). */
  async revokeAllForUser(
    tx: TenantTransaction,
    tenantId: string,
    userId: string,
    reason: SessionRevokeReason,
  ): Promise<number> {
    const result = await tx.userSession.updateMany({
      where: { tenantId, userId, revokedAt: null },
      data: { revokedAt: new Date(), revokedReason: reason },
    });
    return result.count;
  }
}
