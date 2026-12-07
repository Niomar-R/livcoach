import { Inject, Injectable } from '@nestjs/common';
import type { AppDatabase } from '@livcoach/database';
import { normalizeEmail } from '@livcoach/domain';
import { HttpStatus } from '@nestjs/common';
import {
  ApiException,
  InvalidCredentialsException,
  NotFoundApiException,
} from '../../../common/api-exception.js';
import { type BrandingDto, brandingForDisplay, logoPath } from '../../../common/branding.js';
import type { AppConfig } from '../../../config/app-config.js';
import { RateLimiter } from '../../../infrastructure/rate-limiter.js';
import { APP_CONFIG, APP_DATABASE } from '../../../infrastructure/tokens.js';
import { AuditService } from '../../audit/public/audit.service.js';
import { PasswordHasher } from '../infrastructure/password-hasher.js';
import { PasswordPolicy } from '../infrastructure/password-policy.js';
import { constantTimeEqual, hashSecret, TokenService } from '../infrastructure/tokens.js';
import type { AuthContext } from '../public/auth-context.js';
import { enforceRateLimit } from './rate-limit.helper.js';
import { type ClientInfo, SessionService, type TokenPair } from './session.service.js';

export interface LoginResult extends TokenPair {
  user: { id: string; email: string; tenantId: string };
}

export interface SessionSummary {
  id: string;
  device: string | null;
  ip: string | null;
  createdAt: Date;
  lastUsedAt: Date;
  expiresAt: Date;
  current: boolean;
}

export class WeakPasswordException extends ApiException {
  constructor(violations: string[]) {
    super(
      HttpStatus.UNPROCESSABLE_ENTITY,
      'weak_password',
      'Het wachtwoord voldoet niet aan de eisen.',
      {
        violations,
      },
    );
  }
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(APP_DATABASE) private readonly db: AppDatabase,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly hasher: PasswordHasher,
    private readonly policy: PasswordPolicy,
    private readonly tokens: TokenService,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
    private readonly limiter: RateLimiter,
  ) {}

  /** Opzoeken van een onderneming vóór het inloggen. Alleen actieve ondernemingen; anders 404. */
  async lookupTenant(
    key: { slug: string } | { loginCode: string },
    client: ClientInfo,
  ): Promise<{
    tenantId: string;
    name: string;
    primaryColor: string | null;
    branding: BrandingDto | null;
    logoUrl: string | null;
  }> {
    await enforceRateLimit(
      this.limiter,
      this.audit,
      'tenant-lookup-ip',
      client.ip ?? 'unknown',
      this.config.rateLimits.lookupIp,
      {},
    );
    const tenant = await this.db.lookupTenant(key);
    if (tenant?.status !== 'active') throw new NotFoundApiException();
    return {
      tenantId: tenant.id,
      name: tenant.name,
      primaryColor: tenant.primaryColor,
      branding: brandingForDisplay(tenant.primaryColor),
      logoUrl: logoPath(tenant.id, tenant.logoFileId),
    };
  }

  async login(
    input: { tenantId: string; email: string; password: string },
    client: ClientInfo,
  ): Promise<LoginResult> {
    const { tenantId, password } = input;
    const email = normalizeEmail(input.email);
    const limits = this.config.rateLimits;
    const ctx = { tenantId, ip: client.ip };
    await enforceRateLimit(
      this.limiter,
      this.audit,
      'login-ip',
      client.ip ?? 'unknown',
      limits.loginIp,
      ctx,
    );
    await enforceRateLimit(
      this.limiter,
      this.audit,
      'login-account',
      `${tenantId}:${email}`,
      limits.loginAccount,
      ctx,
    );

    const found = await this.db.withTenant(tenantId, async (tx) => {
      const tenant = await tx.tenant.findUnique({
        where: { id: tenantId },
        select: { status: true },
      });
      if (!tenant) return null;
      const user = await tx.user.findUnique({
        where: { tenantId_emailNormalized: { tenantId, emailNormalized: email } },
        select: { id: true, email: true, passwordHash: true, status: true },
      });
      return { tenantStatus: tenant.status, user };
    });

    // Altijd een volledige Argon2-berekening, ook voor een onbekend account of onderneming.
    const passwordOk = found?.user
      ? await this.hasher.verify(found.user.passwordHash, password)
      : await this.hasher.verifyDummy(password);

    const user = found?.user;
    const failure =
      !found || !user
        ? 'unknown_user'
        : !passwordOk
          ? 'bad_password'
          : found.tenantStatus !== 'active'
            ? `tenant_${found.tenantStatus}`
            : user.status !== 'active'
              ? 'user_deactivated'
              : null;

    if (failure !== null || !found || !user) {
      // Een onbekende onderneming heeft geen rij waar dit naartoe kan; verder alles vastleggen.
      if (found) {
        await this.audit.securityEventDetached(tenantId, {
          eventType: failure?.startsWith('tenant_') ? 'login_blocked' : 'login_failed',
          ...(user ? { actor: { type: 'user' as const, id: user.id } } : {}),
          ip: client.ip,
          metadata: { reason: failure },
        });
      }
      throw new InvalidCredentialsException();
    }

    const rehash = this.hasher.needsRehash(user.passwordHash)
      ? await this.hasher.hash(password)
      : null;

    return this.db.withTenant(tenantId, async (tx) => {
      const { sessionId, refreshToken } = await this.sessions.createSession(
        tx,
        tenantId,
        user.id,
        client,
      );
      await tx.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
      if (rehash) {
        // Alleen als het wachtwoord intussen niet is gewijzigd.
        await tx.user.updateMany({
          where: { id: user.id, passwordHash: user.passwordHash },
          data: { passwordHash: rehash },
        });
      }
      await this.audit.log(tx, tenantId, {
        actor: { type: 'user', id: user.id },
        action: 'auth.login',
        target: { type: 'session', id: sessionId },
        ip: client.ip,
        metadata: { device: client.userAgent?.slice(0, 200) ?? null, rehashed: rehash !== null },
      });
      return {
        ...(await this.sessions.tokenPair(tenantId, user.id, sessionId, refreshToken)),
        user: { id: user.id, email: user.email, tenantId },
      };
    });
  }

  async refresh(refreshToken: string, client: ClientInfo): Promise<TokenPair> {
    await enforceRateLimit(
      this.limiter,
      this.audit,
      'refresh-ip',
      client.ip ?? 'unknown',
      this.config.rateLimits.refreshIp,
      {},
    );
    return this.sessions.refresh(refreshToken, client);
  }

  /** Uitloggen met het verversingstoken (werkt ook als het toegangstoken is verlopen). Altijd stil. */
  async logout(refreshToken: string, client: ClientInfo): Promise<void> {
    const parsed = this.tokens.parseTenantRefreshToken(refreshToken);
    if (!parsed) return;
    const { tenantId, sessionId, secret } = parsed;
    await this.db.withTenant(tenantId, async (tx) => {
      const session = await tx.userSession.findUnique({
        where: { tenantId_id: { tenantId, id: sessionId } },
        select: { userId: true, refreshTokenHash: true, revokedAt: true },
      });
      if (!session || session.revokedAt) return;
      if (!constantTimeEqual(hashSecret(secret), session.refreshTokenHash)) return;
      await tx.userSession.updateMany({
        where: { tenantId, id: sessionId, revokedAt: null },
        data: { revokedAt: new Date(), revokedReason: 'logout' },
      });
      await this.audit.log(tx, tenantId, {
        actor: { type: 'user', id: session.userId },
        action: 'auth.logout',
        target: { type: 'session', id: sessionId },
        ip: client.ip,
      });
    });
  }

  async listSessions(auth: AuthContext): Promise<SessionSummary[]> {
    const tenantId = requireTenant(auth);
    return this.db.withTenant(tenantId, async (tx) => {
      const now = new Date();
      const rows = await tx.userSession.findMany({
        where: {
          userId: auth.subject,
          revokedAt: null,
          expiresAt: { gt: now },
          absoluteExpiresAt: { gt: now },
        },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          device: true,
          ip: true,
          createdAt: true,
          lastUsedAt: true,
          expiresAt: true,
        },
      });
      return rows.map((s) => ({ ...s, current: s.id === auth.sessionId }));
    });
  }

  /** Trekt een eigen sessie in. Een sessie van iemand anders of een andere onderneming is "niet gevonden". */
  async revokeSession(auth: AuthContext, sessionId: string, client: ClientInfo): Promise<void> {
    const tenantId = requireTenant(auth);
    await this.db.withTenant(tenantId, async (tx) => {
      const result = await tx.userSession.updateMany({
        where: { tenantId, id: sessionId, userId: auth.subject, revokedAt: null },
        data: { revokedAt: new Date(), revokedReason: 'user_revoked' },
      });
      if (result.count !== 1) throw new NotFoundApiException();
      await this.audit.log(tx, tenantId, {
        actor: { type: 'user', id: auth.subject },
        action: 'auth.session.revoked',
        target: { type: 'session', id: sessionId },
        ip: client.ip,
      });
    });
  }

  /** Wachtwoordwijziging: trekt alle sessies in, ook de huidige (IDENTITY_ACCESS.md §4). */
  async changePassword(
    auth: AuthContext,
    input: { currentPassword: string; newPassword: string },
    client: ClientInfo,
  ): Promise<void> {
    const tenantId = requireTenant(auth);
    await enforceRateLimit(
      this.limiter,
      this.audit,
      'login-account',
      `${tenantId}:${auth.subject}`,
      this.config.rateLimits.loginAccount,
      { tenantId, ip: client.ip },
    );
    const user = await this.db.withTenant(tenantId, (tx) =>
      tx.user.findUnique({
        where: { tenantId_id: { tenantId, id: auth.subject } },
        select: { id: true, email: true, passwordHash: true },
      }),
    );
    if (!user || !(await this.hasher.verify(user.passwordHash, input.currentPassword))) {
      throw new InvalidCredentialsException();
    }
    const violations = this.policy.check(input.newPassword, user.email);
    if (violations.length > 0) throw new WeakPasswordException(violations);
    const newHash = await this.hasher.hash(input.newPassword);

    await this.db.withTenant(tenantId, async (tx) => {
      const changed = await tx.user.updateMany({
        where: { tenantId, id: user.id, passwordHash: user.passwordHash },
        data: { passwordHash: newHash },
      });
      if (changed.count !== 1) throw new InvalidCredentialsException();
      const revoked = await this.sessions.revokeAllForUser(
        tx,
        tenantId,
        user.id,
        'password_changed',
      );
      await this.audit.log(tx, tenantId, {
        actor: { type: 'user', id: user.id },
        action: 'auth.password.changed',
        target: { type: 'user', id: user.id },
        ip: client.ip,
        metadata: { sessionsRevoked: revoked },
      });
    });
  }
}

export function requireTenant(auth: AuthContext): string {
  if (!auth.tenantId) throw new NotFoundApiException();
  return auth.tenantId;
}
