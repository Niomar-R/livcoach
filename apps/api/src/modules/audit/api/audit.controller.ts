import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { Page } from '../../../common/pagination.js';
import { NoModule, RequiresPermission } from '../../access-control/public/declarations.js';
import { PERMISSIONS } from '../../access-control/public/permissions.js';
import { type AuthContext, CurrentAuth, PlatformOnly } from '../../identity/public/auth-context.js';
import { AuditQueryService } from '../application/audit-query.service.js';
import { PlatformAuditQueryService } from '../application/platform-audit-query.service.js';
import {
  AuditLogDto,
  PlatformAuditQueryDto,
  PlatformSecurityEventsQueryDto,
  SecurityEventDto,
  TenantAuditQueryDto,
} from './dto.js';

/** Het logboek van de eigen onderneming (eigenaar). */
@ApiTags('tenant-audit')
@ApiBearerAuth()
@NoModule()
@Controller('tenant/audit-logs')
export class TenantAuditController {
  constructor(private readonly audit: AuditQueryService) {}

  @RequiresPermission(PERMISSIONS.auditLogsRead)
  @Get()
  @ApiOkResponse({
    type: AuditLogDto,
    isArray: true,
    description: '`items`, `nextCursor`, optioneel `total`.',
  })
  list(
    @CurrentAuth() auth: AuthContext,
    @Query() query: TenantAuditQueryDto,
  ): Promise<Page<AuditLogDto>> {
    return this.audit.listForTenant(auth.tenantId as string, query);
  }
}

/** Audit en beveiligingsgebeurtenissen over alle ondernemingen (Control Plane). */
@ApiTags('platform-audit')
@ApiBearerAuth()
@PlatformOnly()
@Controller('platform')
export class PlatformAuditController {
  constructor(private readonly audit: PlatformAuditQueryService) {}

  @Get('audit-logs')
  @ApiOkResponse({
    type: AuditLogDto,
    isArray: true,
    description: '`items`, `nextCursor`, optioneel `total`.',
  })
  auditLogs(@Query() query: PlatformAuditQueryDto): Promise<Page<AuditLogDto>> {
    return this.audit.listPlatformAudit(query);
  }

  @Get('security-events')
  @ApiOkResponse({
    type: SecurityEventDto,
    isArray: true,
    description: '`items`, `nextCursor`, optioneel `total`.',
  })
  securityEvents(@Query() query: PlatformSecurityEventsQueryDto): Promise<Page<SecurityEventDto>> {
    return this.audit.listSecurityEvents(query);
  }
}
