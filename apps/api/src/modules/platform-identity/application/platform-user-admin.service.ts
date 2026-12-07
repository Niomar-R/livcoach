import { Inject, Injectable } from '@nestjs/common';
import type { PlatformDatabase } from '@livcoach/database';
import { NotFoundApiException } from '../../../common/api-exception.js';
import { type Page, type PageQueryDto, paginate } from '../../../common/pagination.js';
import { PLATFORM_DATABASE } from '../../../infrastructure/tokens.js';
import { AuditService } from '../../audit/public/audit.service.js';
import { PasswordResetService } from '../../identity/application/password-reset.service.js';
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
    private readonly resets: PasswordResetService,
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

  startPasswordReset(
    tenantId: string,
    userId: string,
    adminId: string,
    client: ClientInfo,
  ): Promise<void> {
    return this.resets.startForUser(tenantId, userId, { id: adminId }, client);
  }
}
