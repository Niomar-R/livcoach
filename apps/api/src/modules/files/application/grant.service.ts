import { Inject, Injectable } from '@nestjs/common';
import type { AppDatabase } from '@livcoach/database';
import {
  ConflictApiException,
  NotFoundApiException,
  UnprocessableApiException,
} from '../../../common/api-exception.js';
import { APP_DATABASE } from '../../../infrastructure/tokens.js';
import { AuditService } from '../../audit/public/audit.service.js';

export interface GrantView {
  id: string;
  fileId: string;
  userId: string | null;
  roleId: string | null;
  expiresAt: string | null;
  createdAt: string;
}

const toView = (g: {
  id: string;
  fileId: string;
  userId: string | null;
  roleId: string | null;
  expiresAt: Date | null;
  createdAt: Date;
}): GrantView => ({
  id: g.id,
  fileId: g.fileId,
  userId: g.userId,
  roleId: g.roleId,
  expiresAt: g.expiresAt?.toISOString() ?? null,
  createdAt: g.createdAt.toISOString(),
});

/**
 * Verleningen op een bestand (`file_access_grants`): wie naast de uploader een document mag
 * downloaden. Alleen voor documenten van de eigen onderneming; elke wijziging staat in de auditlog.
 */
@Injectable()
export class GrantService {
  constructor(
    @Inject(APP_DATABASE) private readonly db: AppDatabase,
    private readonly audit: AuditService,
  ) {}

  list(tenantId: string, fileId: string): Promise<GrantView[]> {
    return this.db.withTenant(tenantId, async (tx) => {
      await this.requireDocument(tx, tenantId, fileId);
      const rows = await tx.fileAccessGrant.findMany({
        where: { tenantId, fileId },
        orderBy: { id: 'asc' },
      });
      return rows.map(toView);
    });
  }

  async create(
    tenantId: string,
    actorId: string,
    fileId: string,
    input: {
      userId?: string | undefined;
      roleId?: string | undefined;
      expiresAt?: string | undefined;
    },
  ): Promise<GrantView> {
    if ((input.userId === undefined) === (input.roleId === undefined)) {
      throw new UnprocessableApiException(
        'invalid_grant_target',
        'Geef precies één van userId en roleId op.',
      );
    }
    const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;
    if (expiresAt && expiresAt.getTime() <= Date.now()) {
      throw new UnprocessableApiException('invalid_expiry', 'De vervaldatum ligt in het verleden.');
    }
    try {
      return await this.db.withTenant(tenantId, async (tx) => {
        await this.requireDocument(tx, tenantId, fileId);
        const grant = await tx.fileAccessGrant.create({
          data: {
            tenantId,
            fileId,
            userId: input.userId ?? null,
            roleId: input.roleId ?? null,
            expiresAt,
            createdBy: actorId,
          },
        });
        await this.audit.log(tx, tenantId, {
          actor: { type: 'user', id: actorId },
          action: 'files.grant.created',
          target: { type: 'file', id: fileId },
          metadata: {
            grantId: grant.id,
            userId: grant.userId,
            roleId: grant.roleId,
            expiresAt: grant.expiresAt?.toISOString() ?? null,
          },
        });
        return toView(grant);
      });
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === 'P2002') {
        throw new ConflictApiException('grant_exists', 'Deze verlening bestaat al.');
      }
      // Gebruiker of rol bestaat niet in deze onderneming (samengestelde FK op tenant_id).
      if (code === 'P2003') {
        throw new UnprocessableApiException('unknown_grantee', 'Gebruiker of rol is onbekend.');
      }
      throw error;
    }
  }

  revoke(tenantId: string, actorId: string, fileId: string, grantId: string): Promise<void> {
    return this.db.withTenant(tenantId, async (tx) => {
      const removed = await tx.fileAccessGrant.deleteMany({
        where: { id: grantId, tenantId, fileId },
      });
      if (removed.count !== 1) throw new NotFoundApiException();
      await this.audit.log(tx, tenantId, {
        actor: { type: 'user', id: actorId },
        action: 'files.grant.revoked',
        target: { type: 'file', id: fileId },
        metadata: { grantId },
      });
    });
  }

  private async requireDocument(
    tx: Parameters<Parameters<AppDatabase['withTenant']>[1]>[0],
    tenantId: string,
    fileId: string,
  ): Promise<void> {
    const file = await tx.fileAsset.findFirst({
      where: { id: fileId, tenantId, purpose: 'document' },
      select: { id: true },
    });
    if (!file) throw new NotFoundApiException();
  }
}
