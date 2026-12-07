import { Inject, Injectable } from '@nestjs/common';
import type { AppDatabase, PlatformDatabase } from '@livcoach/database';
import { type Page, paginate } from '../../../common/pagination.js';
import { APP_DATABASE, PLATFORM_DATABASE } from '../../../infrastructure/tokens.js';
import type {
  AuditLogDto,
  PlatformAuditQueryDto,
  PlatformSecurityEventsQueryDto,
  SecurityEventDto,
  TenantAuditQueryDto,
} from '../api/dto.js';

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

const securitySelect = {
  id: true,
  tenantId: true,
  eventType: true,
  actorType: true,
  userId: true,
  ip: true,
  metadata: true,
  occurredAt: true,
} as const;

const range = (q: { from?: Date | undefined; to?: Date | undefined }) =>
  q.from || q.to
    ? { occurredAt: { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lt: q.to } : {}) } }
    : {};

/**
 * Leesinterface van de module Audit: de eigenaar ziet het logboek van de eigen onderneming (RLS), de
 * platformbeheerder alle rijen (IDENTITY_ACCESS.md §8). De tabellen bevatten geen dossierinhoud.
 */
@Injectable()
export class AuditQueryService {
  constructor(
    @Inject(APP_DATABASE) private readonly app: AppDatabase,
    @Inject(PLATFORM_DATABASE) private readonly platform: PlatformDatabase,
  ) {}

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

  listPlatformAudit(query: PlatformAuditQueryDto): Promise<Page<AuditLogDto>> {
    const where = {
      ...(query.tenantId ? { tenantId: query.tenantId } : {}),
      ...(query.action ? { action: query.action } : {}),
      ...(query.actorType ? { actorType: query.actorType } : {}),
      ...range(query),
    };
    return this.platform.transaction((tx) =>
      paginate(
        query,
        (args) =>
          tx.auditLog.findMany({ ...args, where, orderBy: { id: 'desc' }, select: auditSelect }),
        () => tx.auditLog.count({ where }),
      ),
    ) as Promise<Page<AuditLogDto>>;
  }

  listSecurityEvents(query: PlatformSecurityEventsQueryDto): Promise<Page<SecurityEventDto>> {
    const where = {
      ...(query.tenantId ? { tenantId: query.tenantId } : {}),
      ...(query.eventType ? { eventType: query.eventType } : {}),
      ...range(query),
    };
    return this.platform.transaction((tx) =>
      paginate(
        query,
        (args) =>
          tx.securityEvent.findMany({
            ...args,
            where,
            orderBy: { id: 'desc' },
            select: securitySelect,
          }),
        () => tx.securityEvent.count({ where }),
      ),
    ) as Promise<Page<SecurityEventDto>>;
  }
}
