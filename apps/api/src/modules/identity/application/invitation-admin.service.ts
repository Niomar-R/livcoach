import { Inject, Injectable } from '@nestjs/common';
import type { AppDatabase } from '@livcoach/database';
import { ConflictApiException, NotFoundApiException } from '../../../common/api-exception.js';
import { type Page, type PageQueryDto, paginate } from '../../../common/pagination.js';
import {
  type IdempotencyContext,
  IdempotencyService,
  type IdempotentResult,
} from '../../../infrastructure/idempotency.js';
import { APP_DATABASE } from '../../../infrastructure/tokens.js';
import { AuditService } from '../../audit/public/audit.service.js';
import { InvitationService } from './invitation.service.js';

export type InvitationStatus = 'pending' | 'accepted' | 'revoked' | 'expired';

export interface InvitationView {
  id: string;
  email: string;
  roleKey: string;
  status: InvitationStatus;
  expiresAt: string;
  createdAt?: string;
}

export class InvitationNotOpenException extends ConflictApiException {
  constructor() {
    super('invitation_not_open', 'Deze uitnodiging is al geaccepteerd.');
  }
}

function statusOf(row: {
  acceptedAt: Date | null;
  revokedAt: Date | null;
  expiresAt: Date;
}): InvitationStatus {
  if (row.acceptedAt) return 'accepted';
  if (row.revokedAt) return 'revoked';
  return row.expiresAt <= new Date() ? 'expired' : 'pending';
}

/** Uitnodigingen beheren door de eigenaar: aanmaken, opnieuw versturen, intrekken, inzien (D-068). */
@Injectable()
export class InvitationAdminService {
  constructor(
    @Inject(APP_DATABASE) private readonly db: AppDatabase,
    private readonly invitations: InvitationService,
    private readonly idempotency: IdempotencyService,
    private readonly audit: AuditService,
  ) {}

  list(
    tenantId: string,
    query: PageQueryDto & { status?: InvitationStatus },
  ): Promise<Page<InvitationView & { id: string }>> {
    const now = new Date();
    const where = {
      tenantId,
      ...(query.status === 'accepted' ? { acceptedAt: { not: null } } : {}),
      ...(query.status === 'revoked' ? { acceptedAt: null, revokedAt: { not: null } } : {}),
      ...(query.status === 'pending'
        ? { acceptedAt: null, revokedAt: null, expiresAt: { gt: now } }
        : {}),
      ...(query.status === 'expired'
        ? { acceptedAt: null, revokedAt: null, expiresAt: { lte: now } }
        : {}),
    };
    return this.db.withTenant(tenantId, async (tx) => {
      const page = await paginate(
        query,
        (args) =>
          tx.tenantInvitation.findMany({
            ...args,
            where,
            orderBy: { id: 'desc' },
            select: {
              id: true,
              email: true,
              acceptedAt: true,
              revokedAt: true,
              expiresAt: true,
              createdAt: true,
              role: { select: { key: true } },
            },
          }),
        () => tx.tenantInvitation.count({ where }),
      );
      return {
        ...page,
        items: page.items.map((r) => ({
          id: r.id,
          email: r.email,
          roleKey: r.role.key,
          status: statusOf(r),
          expiresAt: r.expiresAt.toISOString(),
          createdAt: r.createdAt.toISOString(),
        })),
      };
    });
  }

  create(
    tenantId: string,
    invitedBy: string,
    input: { email: string; roleKey: 'owner' | 'trainer' },
    idem: IdempotencyContext | undefined,
  ): Promise<IdempotentResult<InvitationView>> {
    return this.idempotency.runInTenant(this.db, tenantId, invitedBy, idem, async (tx) => {
      const created = await this.invitations.createInTx(tx, { tenantId, invitedBy, ...input });
      return {
        id: created.invitationId,
        email: input.email.trim(),
        roleKey: input.roleKey,
        status: 'pending' as const,
        expiresAt: created.expiresAt.toISOString(),
      };
    });
  }

  /** Nieuwe link voor hetzelfde adres en dezelfde rol; de oude uitnodiging wordt ingetrokken. */
  resend(tenantId: string, invitedBy: string, id: string): Promise<InvitationView> {
    return this.db.withTenant(tenantId, async (tx) => {
      const old = await tx.tenantInvitation.findUnique({
        where: { tenantId_id: { tenantId, id } },
        select: { email: true, acceptedAt: true, clientId: true, role: { select: { key: true } } },
      });
      if (!old) throw new NotFoundApiException();
      if (old.acceptedAt) throw new InvitationNotOpenException();
      const created = await this.invitations.createInTx(tx, {
        tenantId,
        invitedBy,
        email: old.email,
        roleKey: old.role.key as 'owner' | 'trainer' | 'client',
        ...(old.clientId ? { clientId: old.clientId } : {}),
        metadata: { resendOf: id },
      });
      return {
        id: created.invitationId,
        email: old.email,
        roleKey: old.role.key,
        status: 'pending' as const,
        expiresAt: created.expiresAt.toISOString(),
      };
    });
  }

  revoke(tenantId: string, actorId: string, id: string): Promise<void> {
    return this.db.withTenant(tenantId, async (tx) => {
      const row = await tx.tenantInvitation.findUnique({
        where: { tenantId_id: { tenantId, id } },
        select: { acceptedAt: true, revokedAt: true },
      });
      if (!row) throw new NotFoundApiException();
      if (row.acceptedAt) throw new InvitationNotOpenException();
      if (row.revokedAt) return;
      await tx.tenantInvitation.updateMany({
        where: { tenantId, id, acceptedAt: null, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.audit.log(tx, tenantId, {
        actor: { type: 'user', id: actorId },
        action: 'user.invitation.revoked',
        target: { type: 'invitation', id },
      });
    });
  }
}
