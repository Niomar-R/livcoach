import { Inject, Injectable } from '@nestjs/common';
import type { AppDatabase } from '@livcoach/database';
import { type Page, paginate } from '../../../common/pagination.js';
import { APP_DATABASE } from '../../../infrastructure/tokens.js';
import type { AuditLogDto, TenantAuditQueryDto } from '../api/dto.js';

const auditSelect = {
  id: true,
  tenantId: true,
  actorType: true,
  actorId: true,
  action: true,
  targetType: true,
  targetId: true,
  metadata: true,
  ip: true,
  occurredAt: true,
} as const;

const range = (q: { from?: Date | undefined; to?: Date | undefined }) =>
  q.from || q.to
    ? { occurredAt: { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lt: q.to } : {}) } }
    : {};

/** Leesinterface van de module Audit voor de eigenaar: het logboek van de eigen onderneming (RLS). */
@Injectable()
export class AuditQueryService {
  constructor(@Inject(APP_DATABASE) private readonly app: AppDatabase) {}

  listForTenant(tenantId: string, query: TenantAuditQueryDto): Promise<Page<AuditLogDto>> {
    const where = {
      tenantId,
      ...(query.action ? { action: query.action } : {}),
      ...(query.actorType ? { actorType: query.actorType } : {}),
      ...range(query),
    };
    return this.app.withTenant(tenantId, (tx) =>
      paginate(
        query,
        (args) =>
          tx.auditLog.findMany({ ...args, where, orderBy: { id: 'desc' }, select: auditSelect }),
        () => tx.auditLog.count({ where }),
      ),
    ) as Promise<Page<AuditLogDto>>;
  }
}
