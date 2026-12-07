import { Inject, Injectable } from '@nestjs/common';
import type { PlatformDatabase } from '@livcoach/database';
import { ConflictApiException, NotFoundApiException } from '../../../common/api-exception.js';
import { type Page, type PageQueryDto, paginate } from '../../../common/pagination.js';
import type { AppConfig } from '../../../config/app-config.js';
import { OutboxWriter } from '../../../infrastructure/outbox-writer.js';
import { APP_CONFIG, PLATFORM_DATABASE } from '../../../infrastructure/tokens.js';
import { AuditService } from '../../audit/public/audit.service.js';
import { hashSecret, newSecret, TokenService } from '../../identity/infrastructure/tokens.js';
import type { ClientInfo } from '../../identity/application/session.service.js';

export interface PlatformUserView {
  id: string;
  email: string;
  status: string;
  lastLoginAt: Date | null;
  createdAt: Date;
}

/**
 * Accounts van een onderneming vanuit de Control Plane (IDENTITY_ACCESS.md §8): zien (beperkte
 * kolommen), blokkeren en deblokkeren, wachtwoordherstel in gang zetten. De platformrol leest nooit
 * wachtwoordhashes, tokens of rollen en raakt geen dossiergegevens.
 */
@Injectable()
export class PlatformUserAdminService {
  constructor(
    @Inject(PLATFORM_DATABASE) private readonly db: PlatformDatabase,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly tokens: TokenService,
    private readonly outbox: OutboxWriter,
    private readonly audit: AuditService,
  ) {}

  list(
    tenantId: string,
    query: PageQueryDto & { status?: string },
  ): Promise<Page<PlatformUserView>> {
    const where = { tenantId, ...(query.status ? { status: query.status } : {}) };
    return this.db.transaction(async (tx) => {
      const tenant = await tx.tenant.findUnique({ where: { id: tenantId }, select: { id: true } });
      if (!tenant) throw new NotFoundApiException();
      return paginate(
        query,
        (args) =>
          tx.user.findMany({
            ...args,
            where,
            orderBy: { id: 'desc' },
            select: { id: true, email: true, status: true, lastLoginAt: true, createdAt: true },
          }),
        () => tx.user.count({ where }),
      );
    });
  }

  /** Blokkeert (status `deactivated`, alle sessies ingetrokken) of deblokkeert een account. */
  async setBlocked(
    tenantId: string,
    userId: string,
    blocked: boolean,
    adminId: string,
  ): Promise<{ sessionsRevoked: number }> {
    return this.db.transaction(async (tx) => {
      const updated = await tx.user.updateMany({
        where: { tenantId, id: userId },
        data: { status: blocked ? 'deactivated' : 'active' },
      });
      if (updated.count !== 1) throw new NotFoundApiException();
      const sessionsRevoked = blocked
        ? (
            await tx.userSession.updateMany({
              where: { tenantId, userId, revokedAt: null },
              data: { revokedAt: new Date(), revokedReason: 'platform_blocked' },
            })
          ).count
        : 0;
      await this.audit.log(tx, tenantId, {
        actor: { type: 'platform_admin', id: adminId },
        action: blocked ? 'platform.user.blocked' : 'platform.user.unblocked',
        target: { type: 'user', id: userId },
        metadata: { sessionsRevoked },
      });
      return { sessionsRevoked };
    });
  }

  /**
   * Zet een wachtwoordherstel in gang voor een account van een onderneming (IDENTITY_ACCESS.md §8).
   * Volledig via de platformrol (D-061): het token wordt hier gemaakt en alleen de hash gaat naar de
   * database-functie `platform_start_password_reset`, die ook eerdere tokens laat vervallen en het
   * mail-event (versleuteld geheim) schrijft, in dezelfde transactie als de auditregel.
   */
  async startPasswordReset(
    tenantId: string,
    userId: string,
    adminId: string,
    client: ClientInfo,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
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
      const secret = newSecret();
      const expiresAt = new Date(Date.now() + this.config.auth.passwordResetTtlSeconds * 1000);
      await this.db.startPasswordReset(tx, {
        tenantId,
        userId,
        tokenHash: hashSecret(secret),
        expiresAt,
        eventPayload: this.outbox.buildPayload({
          payload: { template: 'password_reset', userId },
          secret: {
            to: user.email,
            token: this.tokens.formatResetToken(tenantId, secret),
            tenantName: tenant.name,
            expiresAt: expiresAt.toISOString(),
          },
        }),
      });
      await this.audit.log(tx, tenantId, {
        actor: { type: 'platform_admin', id: adminId },
        action: 'platform.user.password_reset_started',
        target: { type: 'user', id: userId },
        ip: client.ip,
      });
    });
  }
}
