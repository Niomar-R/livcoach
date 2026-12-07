import { Inject, Injectable } from '@nestjs/common';
import type { PlatformDatabase } from '@livcoach/database';
import { type Page, paginate } from '../../../common/pagination.js';
import { PLATFORM_DATABASE } from '../../../infrastructure/tokens.js';
import type {
  AuditLogDto,
  PlatformAuditQueryDto,
  PlatformSecurityEventsQueryDto,
  SecurityEventDto,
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
 * Leesinterface van de module Audit voor de platformbeheerder: alle rijen (IDENTITY_ACCESS.md §8),
 * uitsluitend via de platformdatabase (D-061). De tabellen bevatten geen dossierinhoud.
 */
@Injectable()
export class PlatformAuditQueryService {
  constructor(@Inject(PLATFORM_DATABASE) private readonly platform: PlatformDatabase) {}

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
