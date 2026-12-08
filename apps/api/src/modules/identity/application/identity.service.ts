import { Inject, Injectable } from '@nestjs/common';
import type { AppDatabase, PlatformDatabase, TenantTransaction } from '@livcoach/database';
import { NotFoundApiException } from '../../../common/api-exception.js';
import { APP_DATABASE, PLATFORM_DATABASE } from '../../../infrastructure/tokens.js';
import { AuditService, type ActorType } from '../../audit/public/audit.service.js';
import { SessionService } from './session.service.js';

/**
 * Publieke interface van Identity voor andere modules (en later de Control Plane): rollen bij een
 * nieuwe onderneming, account deactiveren. De uitnodiging staat in `InvitationService.create`.
 */
@Injectable()
export class IdentityService {
  constructor(
    @Inject(APP_DATABASE) private readonly db: AppDatabase,
    @Inject(PLATFORM_DATABASE) private readonly platform: PlatformDatabase,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
  ) {}

  /** Maakt de systeemrollen owner, trainer en client aan (idempotent). Alleen via de platformrol. */
  provisionTenantRoles(tenantId: string): Promise<void> {
    return this.platform.createSystemRoles(tenantId);
  }

  /** Rol-id's van een gebruiker (voor autorisatiebeslissingen van andere modules), binnen een lopende tenanttransactie. */
  async roleIdsOf(tx: TenantTransaction, tenantId: string, userId: string): Promise<string[]> {
    const rows = await tx.userRole.findMany({
      where: { tenantId, userId },
      select: { roleId: true },
    });
    return rows.map((r) => r.roleId);
  }

  /**
   * Is dit een actief personeelsaccount (rol owner of trainer) van de onderneming? Voor modules die een gebruiker
   * als uitvoerder aanwijzen (Scheduling: trainer van een afspraak), zodat een klantaccount nooit trainer wordt.
   */
  async isActiveStaff(tx: TenantTransaction, tenantId: string, userId: string): Promise<boolean> {
    const n = await tx.user.count({
      where: {
        tenantId,
        id: userId,
        status: 'active',
        roles: { some: { tenantId, role: { key: { in: ['owner', 'trainer'] } } } },
      },
    });
    return n > 0;
  }

  /** Deactiveert een account en trekt alle sessies in. Het dossier blijft intact. */
  async deactivateUser(
    tenantId: string,
    userId: string,
    actor: { type: ActorType; id?: string | null },
  ): Promise<void> {
    await this.db.withTenant(tenantId, async (tx) => {
      const result = await tx.user.updateMany({
        where: { tenantId, id: userId, status: 'active' },
        data: { status: 'deactivated' },
      });
      if (result.count !== 1) throw new NotFoundApiException();
      const revoked = await this.sessions.revokeAllForUser(
        tx,
        tenantId,
        userId,
        'user_deactivated',
      );
      await this.audit.log(tx, tenantId, {
        actor,
        action: 'user.deactivated',
        target: { type: 'user', id: userId },
        metadata: { sessionsRevoked: revoked },
      });
    });
  }
}
