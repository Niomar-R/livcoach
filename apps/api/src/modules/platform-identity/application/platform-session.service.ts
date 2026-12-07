import { Inject, Injectable } from '@nestjs/common';
import type { PlatformDatabase, PlatformTransaction } from '@livcoach/database';
import { uuidv7 } from '@livcoach/domain';
import { UnauthenticatedException } from '../../../common/api-exception.js';
import type { AppConfig } from '../../../config/app-config.js';
import { APP_CONFIG, PLATFORM_DATABASE } from '../../../infrastructure/tokens.js';
import { AuditService } from '../../audit/public/audit.service.js';
import type { ClientInfo, TokenPair } from '../../identity/application/session.service.js';
import {
  constantTimeEqual,
  hashSecret,
  newSecret,
  TokenService,
} from '../../identity/infrastructure/tokens.js';
import type { AuthContext, SessionValidator } from '../../identity/public/auth-context.js';

/**
 * Sessies van platformbeheerders in `platform_admin_sessions`: zelfde ontwerp als tenantsessies
 * (rotatie, hergebruikdetectie) met kortere levensduren (IDENTITY_ACCESS.md §8). Draait op de
 * platformrol; platformrijen in audit en beveiligingsgebeurtenissen hebben geen `tenant_id`.
 */
@Injectable()
export class PlatformSessionService implements SessionValidator {
  constructor(
    @Inject(PLATFORM_DATABASE) private readonly db: PlatformDatabase,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly tokens: TokenService,
    private readonly audit: AuditService,
  ) {}

  async isSessionActive(auth: AuthContext): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const now = new Date();
      const session = await tx.platformAdminSession.findFirst({
        where: {
          id: auth.sessionId,
          platformAdminId: auth.subject,
          revokedAt: null,
          expiresAt: { gt: now },
          absoluteExpiresAt: { gt: now },
        },
        select: { platformAdmin: { select: { status: true } } },
      });
      return session?.platformAdmin.status === 'active';
    });
  }

  async createSession(
    tx: PlatformTransaction,
    adminId: string,
    client: ClientInfo,
  ): Promise<{ sessionId: string; refreshToken: string }> {
    const sessionId = uuidv7();
    const secret = newSecret();
    const now = Date.now();
    const absolute = new Date(now + this.config.auth.platformRefreshAbsoluteTtlSeconds * 1000);
    const idle = new Date(now + this.config.auth.platformRefreshIdleTtlSeconds * 1000);
    await tx.platformAdminSession.create({
      data: {
        id: sessionId,
        platformAdminId: adminId,
        refreshTokenHash: hashSecret(secret),
        device: client.userAgent?.slice(0, 200) ?? null,
        ip: client.ip,
        expiresAt: idle < absolute ? idle : absolute,
        absoluteExpiresAt: absolute,
      },
    });
    return { sessionId, refreshToken: this.tokens.formatPlatformRefreshToken(sessionId, secret) };
  }

  async tokenPair(adminId: string, sessionId: string, refreshToken: string): Promise<TokenPair> {
    const access = await this.tokens.signAccessToken({
      actor: 'platform_admin',
      subject: adminId,
      tenantId: null,
      sessionId,
    });
    return {
      accessToken: access.token,
      refreshToken,
      tokenType: 'Bearer',
      expiresIn: access.expiresIn,
    };
  }

  async refresh(rawToken: string, client: ClientInfo): Promise<TokenPair> {
    const parsed = this.tokens.parsePlatformRefreshToken(rawToken);
    if (!parsed) throw new UnauthenticatedException();
    const { sessionId, secret } = parsed;

    type Outcome = { kind: 'ok'; adminId: string; refreshToken: string } | { kind: 'fail' };
    const outcome = await this.db.transaction(async (tx): Promise<Outcome> => {
      const now = new Date();
      const session = await tx.platformAdminSession.findUnique({
        where: { id: sessionId },
        select: {
          platformAdminId: true,
          refreshTokenHash: true,
          revokedAt: true,
          expiresAt: true,
          absoluteExpiresAt: true,
          platformAdmin: { select: { status: true } },
        },
      });
      if (!session || session.revokedAt) return { kind: 'fail' };

      const reuse = async (): Promise<Outcome> => {
        await tx.platformAdminSession.updateMany({
          where: { id: sessionId, revokedAt: null },
          data: { revokedAt: now, revokedReason: 'refresh_token_reuse' },
        });
        await this.audit.securityEvent(tx, null, {
          eventType: 'refresh_token_reuse',
          actor: { type: 'platform_admin', id: session.platformAdminId },
          ip: client.ip,
          metadata: { sessionId },
        });
        return { kind: 'fail' };
      };

      if (!constantTimeEqual(hashSecret(secret), session.refreshTokenHash)) return reuse();
      if (session.expiresAt <= now || session.absoluteExpiresAt <= now) return { kind: 'fail' };
      if (session.platformAdmin.status !== 'active') return { kind: 'fail' };

      const nextSecret = newSecret();
      const idle = new Date(now.getTime() + this.config.auth.platformRefreshIdleTtlSeconds * 1000);
      const rotated = await tx.platformAdminSession.updateMany({
        where: { id: sessionId, refreshTokenHash: session.refreshTokenHash, revokedAt: null },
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
      if (rotated.count !== 1) return reuse();
      return {
        kind: 'ok',
        adminId: session.platformAdminId,
        refreshToken: this.tokens.formatPlatformRefreshToken(sessionId, nextSecret),
      };
    });
    if (outcome.kind !== 'ok') throw new UnauthenticatedException();
    return this.tokenPair(outcome.adminId, sessionId, outcome.refreshToken);
  }

  async logout(rawToken: string, client: ClientInfo): Promise<void> {
    const parsed = this.tokens.parsePlatformRefreshToken(rawToken);
    if (!parsed) return;
    await this.db.transaction(async (tx) => {
      const session = await tx.platformAdminSession.findUnique({
        where: { id: parsed.sessionId },
        select: { platformAdminId: true, refreshTokenHash: true, revokedAt: true },
      });
      if (!session || session.revokedAt) return;
      if (!constantTimeEqual(hashSecret(parsed.secret), session.refreshTokenHash)) return;
      await tx.platformAdminSession.updateMany({
        where: { id: parsed.sessionId, revokedAt: null },
        data: { revokedAt: new Date(), revokedReason: 'logout' },
      });
      await this.audit.log(tx, null, {
        actor: { type: 'platform_admin', id: session.platformAdminId },
        action: 'platform.auth.logout',
        target: { type: 'session', id: parsed.sessionId },
        ip: client.ip,
      });
    });
  }
}
