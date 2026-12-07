import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { AppDatabase, TenantTransaction } from '@livcoach/database';
import { normalizeEmail } from '@livcoach/domain';
import {
  ApiException,
  ConflictApiException,
  NotFoundApiException,
} from '../../../common/api-exception.js';
import type { AppConfig } from '../../../config/app-config.js';
import { OutboxWriter } from '../../../infrastructure/outbox-writer.js';
import { RateLimiter } from '../../../infrastructure/rate-limiter.js';
import { APP_CONFIG, APP_DATABASE } from '../../../infrastructure/tokens.js';
import { type ActorType, AuditService } from '../../audit/public/audit.service.js';
import { PasswordHasher } from '../infrastructure/password-hasher.js';
import { PasswordPolicy } from '../infrastructure/password-policy.js';
import { hashSecret, newSecret, TokenService } from '../infrastructure/tokens.js';
import { WeakPasswordException } from './auth.service.js';
import { enforceRateLimit } from './rate-limit.helper.js';
import { type ClientInfo, SessionService } from './session.service.js';

export class InvalidResetTokenException extends ApiException {
  constructor() {
    super(HttpStatus.BAD_REQUEST, 'invalid_token', 'De link is ongeldig of verlopen.');
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Wachtwoordherstel (IDENTITY_ACCESS.md §4): eenmalig token, korte geldigheid, binnen één onderneming. */
@Injectable()
export class PasswordResetService {
  constructor(
    @Inject(APP_DATABASE) private readonly db: AppDatabase,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly hasher: PasswordHasher,
    private readonly policy: PasswordPolicy,
    private readonly tokens: TokenService,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxWriter,
    private readonly limiter: RateLimiter,
  ) {}

  /**
   * Bevestigt nooit of het adres bestaat: altijd hetzelfde antwoord, met een vaste ondergrens voor
   * de responstijd zodat "bestaat" en "bestaat niet" niet aan de duur te onderscheiden zijn.
   */
  async request(input: { tenantId: string; email: string }, client: ClientInfo): Promise<void> {
    const started = Date.now();
    const email = normalizeEmail(input.email);
    const { tenantId } = input;
    const limits = this.config.rateLimits;
    await enforceRateLimit(
      this.limiter,
      this.audit,
      'reset-ip',
      client.ip ?? 'unknown',
      limits.resetIp,
      {
        tenantId,
        ip: client.ip,
      },
    );
    await enforceRateLimit(
      this.limiter,
      this.audit,
      'reset-account',
      `${tenantId}:${email}`,
      limits.resetAccount,
      { tenantId, ip: client.ip },
    );

    try {
      await this.db.withTenant(tenantId, async (tx) => {
        const tenant = await tx.tenant.findUnique({
          where: { id: tenantId },
          select: { status: true, name: true },
        });
        if (tenant?.status !== 'active') return;
        const user = await tx.user.findUnique({
          where: { tenantId_emailNormalized: { tenantId, emailNormalized: email } },
          select: { id: true, email: true, status: true },
        });
        if (user?.status !== 'active') return;

        await this.issueToken(tx, tenantId, tenant.name, user, {
          actor: { type: 'user', id: user.id },
          action: 'auth.password_reset.requested',
          ip: client.ip,
        });
      });
    } finally {
      // Timers kunnen een fractie te vroeg aflopen: doorgaan tot de ondergrens echt is bereikt.
      let remaining = this.config.auth.resetRequestMinMs - (Date.now() - started);
      while (remaining > 0) {
        await sleep(remaining);
        remaining = this.config.auth.resetRequestMinMs - (Date.now() - started);
      }
    }
  }

  /**
   * Maakt een herstel-token aan en legt de mail vast in de outbox, in de lopende transactie. Eerdere,
   * nog openstaande tokens vervallen: alleen de nieuwste link werkt. De mail gaat naar het adres van
   * het account zelf.
   */
  private async issueToken(
    tx: TenantTransaction,
    tenantId: string,
    tenantName: string,
    user: { id: string; email: string },
    audit: {
      actor: { type: ActorType; id: string };
      action: string;
      ip: string | null;
      metadata?: Record<string, unknown>;
    },
  ): Promise<void> {
    await tx.passwordResetToken.updateMany({
      where: { tenantId, userId: user.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    const secret = newSecret();
    const expiresAt = new Date(Date.now() + this.config.auth.passwordResetTtlSeconds * 1000);
    await tx.passwordResetToken.create({
      data: { tenantId, userId: user.id, tokenHash: hashSecret(secret), expiresAt },
    });
    await this.outbox.add(tx, {
      tenantId,
      eventType: 'identity.password_reset.requested',
      payload: { template: 'password_reset', userId: user.id },
      secret: {
        to: user.email,
        token: this.tokens.formatResetToken(tenantId, secret),
        tenantName,
        expiresAt: expiresAt.toISOString(),
      },
    });
    await this.audit.log(tx, tenantId, {
      actor: audit.actor,
      action: audit.action,
      target: { type: 'user', id: user.id },
      ip: audit.ip,
      ...(audit.metadata ? { metadata: audit.metadata } : {}),
    });
  }

  /**
   * Een platformbeheerder zet een wachtwoordherstel in gang voor een account van een onderneming
   * (IDENTITY_ACCESS.md §8). De platformrol raakt `password_reset_tokens` niet: dit loopt via de
   * applicatierol binnen de tenanttransactie van de onderneming, met de beheerder als actor in de audit.
   */
  async startForUser(
    tenantId: string,
    userId: string,
    admin: { id: string },
    client: ClientInfo,
  ): Promise<void> {
    await this.db.withTenant(tenantId, async (tx) => {
      const tenant = await tx.tenant.findUnique({
        where: { id: tenantId },
        select: { status: true, name: true },
      });
      const user = await tx.user.findUnique({
        where: { tenantId_id: { tenantId, id: userId } },
        select: { id: true, email: true, status: true },
      });
      if (!tenant || !user) throw new NotFoundApiException();
      if (tenant.status !== 'active' || user.status !== 'active') {
        throw new ConflictApiException(
          'account_not_active',
          'Het account of de onderneming is niet actief.',
        );
      }
      await this.issueToken(tx, tenantId, tenant.name, user, {
        actor: { type: 'platform_admin', id: admin.id },
        action: 'platform.user.password_reset_started',
        ip: client.ip,
      });
    });
  }

  async confirm(input: { token: string; password: string }, client: ClientInfo): Promise<void> {
    await enforceRateLimit(
      this.limiter,
      this.audit,
      'reset-confirm-ip',
      client.ip ?? 'unknown',
      this.config.rateLimits.acceptIp,
      {},
    );
    const parsed = this.tokens.parseResetToken(input.token);
    if (!parsed) throw new InvalidResetTokenException();
    const { tenantId, secret } = parsed;
    const tokenHash = hashSecret(secret);

    const pending = await this.db.withTenant(tenantId, async (tx) => {
      const token = await tx.passwordResetToken.findUnique({
        where: { tenantId_tokenHash: { tenantId, tokenHash } },
        select: {
          id: true,
          usedAt: true,
          expiresAt: true,
          user: { select: { id: true, email: true, status: true } },
          tenant: { select: { status: true } },
        },
      });
      if (
        !token ||
        token.usedAt ||
        token.expiresAt <= new Date() ||
        token.user.status !== 'active' ||
        token.tenant.status !== 'active'
      ) {
        return null;
      }
      return { id: token.id, userId: token.user.id, email: token.user.email };
    });
    if (!pending) throw new InvalidResetTokenException();

    // Eerst de eisen controleren: een te zwak wachtwoord verbruikt het token niet.
    const violations = this.policy.check(input.password, pending.email);
    if (violations.length > 0) throw new WeakPasswordException(violations);
    const passwordHash = await this.hasher.hash(input.password);

    await this.db.withTenant(tenantId, async (tx) => {
      // Eenmalig: alleen de aanroep die het token als eerste op "gebruikt" zet, slaagt.
      const claimed = await tx.passwordResetToken.updateMany({
        where: { tenantId, id: pending.id, usedAt: null, expiresAt: { gt: new Date() } },
        data: { usedAt: new Date() },
      });
      if (claimed.count !== 1) throw new InvalidResetTokenException();
      await tx.user.update({ where: { id: pending.userId }, data: { passwordHash } });
      // Overige openstaande tokens van dit account zijn daarmee ook vervallen.
      await tx.passwordResetToken.updateMany({
        where: { tenantId, userId: pending.userId, usedAt: null },
        data: { usedAt: new Date() },
      });
      const revoked = await this.sessions.revokeAllForUser(
        tx,
        tenantId,
        pending.userId,
        'password_reset',
      );
      await this.audit.log(tx, tenantId, {
        actor: { type: 'user', id: pending.userId },
        action: 'auth.password.reset',
        target: { type: 'user', id: pending.userId },
        ip: client.ip,
        metadata: { sessionsRevoked: revoked },
      });
    });
  }
}
