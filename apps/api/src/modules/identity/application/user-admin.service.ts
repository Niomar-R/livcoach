import { Inject, Injectable } from '@nestjs/common';
import type { AppDatabase, TenantTransaction } from '@livcoach/database';
import {
  ConflictApiException,
  NotFoundApiException,
  UnprocessableApiException,
} from '../../../common/api-exception.js';
import { type Page, type PageQueryDto, paginate } from '../../../common/pagination.js';
import { APP_DATABASE } from '../../../infrastructure/tokens.js';
import { PermissionService } from '../../access-control/application/permission.service.js';
import { AuditService } from '../../audit/public/audit.service.js';
import { SessionService } from './session.service.js';

export interface UserView {
  id: string;
  email: string;
  status: string;
  roles: string[];
  lastLoginAt: Date | null;
  createdAt: Date;
}

const userSelect = {
  id: true,
  email: true,
  status: true,
  lastLoginAt: true,
  createdAt: true,
  roles: { select: { role: { select: { key: true } } } },
} as const;

type UserRow = {
  id: string;
  email: string;
  status: string;
  lastLoginAt: Date | null;
  createdAt: Date;
  roles: { role: { key: string } }[];
};

const toView = (u: UserRow): UserView => ({
  id: u.id,
  email: u.email,
  status: u.status,
  roles: u.roles.map((r) => r.role.key).sort(),
  lastLoginAt: u.lastLoginAt,
  createdAt: u.createdAt,
});

/** Accounts, rollen en sessies binnen de eigen onderneming (door de eigenaar). Objecten van een andere onderneming zijn niet te zien: 404. */
@Injectable()
export class UserAdminService {
  constructor(
    @Inject(APP_DATABASE) private readonly db: AppDatabase,
    private readonly sessions: SessionService,
    private readonly permissions: PermissionService,
    private readonly audit: AuditService,
  ) {}

  list(
    tenantId: string,
    query: PageQueryDto & { status?: string; roleKey?: string },
  ): Promise<Page<UserView>> {
    const where = {
      tenantId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.roleKey ? { roles: { some: { role: { key: query.roleKey } } } } : {}),
    };
    return this.db.withTenant(tenantId, async (tx) => {
      const page = await paginate(
        query,
        (args) => tx.user.findMany({ ...args, where, orderBy: { id: 'desc' }, select: userSelect }),
        () => tx.user.count({ where }),
      );
      return { ...page, items: page.items.map(toView) };
    });
  }

  get(tenantId: string, userId: string): Promise<UserView> {
    return this.db.withTenant(tenantId, async (tx) => {
      const user = await tx.user.findUnique({
        where: { tenantId_id: { tenantId, id: userId } },
        select: userSelect,
      });
      if (!user) throw new NotFoundApiException();
      return toView(user);
    });
  }

  /**
   * Vervangt de rollen van een medewerker binnen de systeemrollen `owner` en `trainer`. Regels: een
   * klantaccount verandert hier niet van rol, en een onderneming houdt altijd minstens één actieve
   * eigenaar (serieel afgedwongen met een advisory lock tegen gelijktijdig degraderen).
   */
  async setRoles(
    tenantId: string,
    actorId: string,
    userId: string,
    roleKeys: ('owner' | 'trainer')[],
  ): Promise<UserView> {
    const view = await this.db.withTenant(tenantId, async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`roles:${tenantId}`}, 0))`;
      const user = await tx.user.findUnique({
        where: { tenantId_id: { tenantId, id: userId } },
        select: userSelect,
      });
      if (!user) throw new NotFoundApiException();
      const before = user.roles.map((r) => r.role.key).sort();
      if (before.includes('client')) {
        throw new ConflictApiException(
          'role_change_not_allowed',
          'De rol van een klantaccount is niet te wijzigen.',
        );
      }
      const after: string[] = [...roleKeys].sort();
      const roles = await tx.role.findMany({
        where: { tenantId, key: { in: after } },
        select: { id: true, key: true },
      });
      if (roles.length !== after.length) {
        throw new UnprocessableApiException('invalid_role', 'Onbekende rol.');
      }
      if (before.includes('owner') && !after.includes('owner')) {
        await this.assertAnotherActiveOwner(tx, tenantId, userId);
      }
      const removed = before.filter((k) => !after.includes(k));
      const added = roles.filter((r) => !before.includes(r.key));
      if (removed.length > 0) {
        await tx.userRole.deleteMany({
          where: { tenantId, userId, role: { key: { in: removed } } },
        });
      }
      for (const role of added) {
        await tx.userRole.create({ data: { tenantId, userId, roleId: role.id } });
      }
      if (removed.length > 0 || added.length > 0) {
        await this.audit.log(tx, tenantId, {
          actor: { type: 'user', id: actorId },
          action: 'user.roles.changed',
          target: { type: 'user', id: userId },
          metadata: { before, after },
        });
      }
      return { ...toView(user), roles: after };
    });
    await this.permissions.invalidateUser(tenantId, userId);
    return view;
  }

  private async assertAnotherActiveOwner(
    tx: TenantTransaction,
    tenantId: string,
    userId: string,
  ): Promise<void> {
    const others = await tx.user.count({
      where: {
        tenantId,
        status: 'active',
        id: { not: userId },
        roles: { some: { role: { key: 'owner' } } },
      },
    });
    if (others === 0) {
      throw new ConflictApiException(
        'last_owner',
        'Een onderneming moet minstens één actieve eigenaar houden.',
      );
    }
  }

  /** Trekt alle sessies van een account in, of één sessie. Geeft het aantal ingetrokken sessies. */
  revokeSessions(
    tenantId: string,
    actorId: string,
    userId: string,
    sessionId?: string,
  ): Promise<number> {
    return this.db.withTenant(tenantId, async (tx) => {
      const user = await tx.user.findUnique({
        where: { tenantId_id: { tenantId, id: userId } },
        select: { id: true },
      });
      if (!user) throw new NotFoundApiException();
      let revoked: number;
      if (sessionId) {
        const session = await tx.userSession.findFirst({
          where: { tenantId, userId, id: sessionId },
          select: { id: true },
        });
        if (!session) throw new NotFoundApiException();
        revoked = (
          await tx.userSession.updateMany({
            where: { tenantId, userId, id: sessionId, revokedAt: null },
            data: { revokedAt: new Date(), revokedReason: 'admin_revoked' },
          })
        ).count;
      } else {
        revoked = await this.sessions.revokeAllForUser(tx, tenantId, userId, 'admin_revoked');
      }
      await this.audit.log(tx, tenantId, {
        actor: { type: 'user', id: actorId },
        action: 'auth.session.revoked',
        target: { type: 'user', id: userId },
        metadata: { by: 'owner', scope: sessionId ? 'single' : 'all', count: revoked },
      });
      return revoked;
    });
  }
}
