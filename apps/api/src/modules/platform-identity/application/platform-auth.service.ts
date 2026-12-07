import { Inject, Injectable } from '@nestjs/common';
import type { PlatformDatabase } from '@livcoach/database';
import {
  generateTotpSecret,
  normalizeEmail,
  openSecret,
  sealSecret,
  totpUri,
  verifyTotp,
} from '@livcoach/domain';
import {
  InvalidCredentialsException,
  RateLimitedException,
  UnauthenticatedException,
} from '../../../common/api-exception.js';
import type { AppConfig } from '../../../config/app-config.js';
import { RateLimiter } from '../../../infrastructure/rate-limiter.js';
import { APP_CONFIG, PLATFORM_DATABASE } from '../../../infrastructure/tokens.js';
import { AuditService } from '../../audit/public/audit.service.js';
import { WeakPasswordException } from '../../identity/application/auth.service.js';
import type { ClientInfo, TokenPair } from '../../identity/application/session.service.js';
import { PasswordHasher } from '../../identity/infrastructure/password-hasher.js';
import { PasswordPolicy } from '../../identity/infrastructure/password-policy.js';
import { PlatformSessionService } from './platform-session.service.js';

export const MFA_SECRET_CONTEXT = 'platform_admin.mfa';

/** Platformbeheerders: inloggen met wachtwoord en verplichte TOTP (D-061, D-069). */
@Injectable()
export class PlatformAuthService {
  constructor(
    @Inject(PLATFORM_DATABASE) private readonly db: PlatformDatabase,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly hasher: PasswordHasher,
    private readonly policy: PasswordPolicy,
    private readonly sessions: PlatformSessionService,
    private readonly audit: AuditService,
    private readonly limiter: RateLimiter,
  ) {}

  private async limit(scope: string, id: string, rule: AppConfig['rateLimits']['loginIp']) {
    const result = await this.limiter.hit(scope, id, rule);
    if (!result.allowed) {
      await this.db.transaction((tx) =>
        this.audit.securityEvent(tx, null, {
          eventType: 'rate_limited',
          metadata: { scope },
        }),
      );
      throw new RateLimitedException(result.retryAfterSeconds);
    }
  }

  async login(
    input: { email: string; password: string; totp: string },
    client: ClientInfo,
  ): Promise<TokenPair & { admin: { id: string; email: string } }> {
    const email = normalizeEmail(input.email);
    const limits = this.config.rateLimits;
    await this.limit('platform-login-ip', client.ip ?? 'unknown', limits.platformLoginIp);
    await this.limit('platform-login-account', email, limits.platformLoginAccount);

    const admin = await this.db.transaction((tx) =>
      tx.platformAdmin.findUnique({ where: { emailNormalized: email } }),
    );
    const passwordOk = admin
      ? await this.hasher.verify(admin.passwordHash, input.password)
      : await this.hasher.verifyDummy(input.password);

    let failure: string | null = !admin
      ? 'unknown_admin'
      : !passwordOk
        ? 'bad_password'
        : admin.status !== 'active'
          ? 'admin_deactivated'
          : null;

    // TOTP wordt alleen gecontroleerd (en een stap alleen verbruikt) bij een geldig wachtwoord.
    let step: number | null = null;
    if (failure === null && admin) {
      const secret = openSecret(admin.mfaSecret, this.config.auth.mfaKey, MFA_SECRET_CONTEXT);
      step = verifyTotp(secret, input.totp, Date.now());
      if (step === null) failure = 'bad_totp';
      else if (admin.mfaLastStep !== null && BigInt(step) <= admin.mfaLastStep)
        failure = 'totp_replayed';
    }

    if (failure !== null || !admin || step === null) {
      await this.db.transaction((tx) =>
        this.audit.securityEvent(tx, null, {
          eventType: 'platform_login_failed',
          ...(admin ? { actor: { type: 'platform_admin' as const, id: admin.id } } : {}),
          ip: client.ip,
          metadata: { reason: failure },
        }),
      );
      throw new InvalidCredentialsException();
    }

    const rehash = this.hasher.needsRehash(admin.passwordHash)
      ? await this.hasher.hash(input.password)
      : null;
    const matchedStep = BigInt(step);

    return this.db.transaction(async (tx) => {
      // Een code is eenmalig bruikbaar: alleen de eerste die deze stap verbruikt, slaagt.
      const consumed = await tx.platformAdmin.updateMany({
        where: {
          id: admin.id,
          OR: [{ mfaLastStep: null }, { mfaLastStep: { lt: matchedStep } }],
        },
        data: { mfaLastStep: matchedStep, lastLoginAt: new Date() },
      });
      if (consumed.count !== 1) throw new InvalidCredentialsException();
      if (rehash) {
        await tx.platformAdmin.updateMany({
          where: { id: admin.id, passwordHash: admin.passwordHash },
          data: { passwordHash: rehash },
        });
      }
      const { sessionId, refreshToken } = await this.sessions.createSession(tx, admin.id, client);
      await this.audit.log(tx, null, {
        actor: { type: 'platform_admin', id: admin.id },
        action: 'platform.auth.login',
        target: { type: 'session', id: sessionId },
        ip: client.ip,
      });
      return {
        ...(await this.sessions.tokenPair(admin.id, sessionId, refreshToken)),
        admin: { id: admin.id, email: admin.email },
      };
    });
  }

  /** E-mailadres van een platformbeheerder (voor de Control Plane-UI). */
  async emailOf(adminId: string): Promise<string> {
    const admin = await this.db.transaction((tx) =>
      tx.platformAdmin.findUnique({ where: { id: adminId }, select: { email: true } }),
    );
    if (!admin) throw new UnauthenticatedException();
    return admin.email;
  }

  /**
   * Maakt een platformbeheerder aan. Alleen via het CLI-script, nooit via een endpoint. Geeft het
   * TOTP-geheim en de `otpauth://`-URI één keer terug; daarna staat het alleen versleuteld in de database.
   */
  async createAdmin(input: {
    email: string;
    password: string;
  }): Promise<{ id: string; totpSecret: string; totpUri: string }> {
    const email = normalizeEmail(input.email);
    const violations = this.policy.check(input.password, email);
    if (violations.length > 0) throw new WeakPasswordException(violations);
    const totpSecret = generateTotpSecret();
    const passwordHash = await this.hasher.hash(input.password);
    const created = await this.db.transaction(async (tx) => {
      const admin = await tx.platformAdmin.create({
        data: {
          email: input.email.trim(),
          emailNormalized: email,
          passwordHash,
          mfaSecret: sealSecret(totpSecret, this.config.auth.mfaKey, MFA_SECRET_CONTEXT),
        },
        select: { id: true },
      });
      await this.audit.log(tx, null, {
        actor: { type: 'system' },
        action: 'platform.admin.created',
        target: { type: 'platform_admin', id: admin.id },
      });
      return admin;
    });
    return {
      id: created.id,
      totpSecret,
      totpUri: totpUri(totpSecret, email, this.config.auth.mfaIssuer),
    };
  }
}
