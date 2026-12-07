import { Module } from '@nestjs/common';
import { PlatformAuditController, TenantAuditController } from './api/audit.controller.js';
import { AuditQueryService } from './application/audit-query.service.js';
import { PlatformAuditQueryService } from './application/platform-audit-query.service.js';
import { AuditService } from './public/audit.service.js';

@Module({
  controllers: [TenantAuditController, PlatformAuditController],
  providers: [AuditService, AuditQueryService, PlatformAuditQueryService],
  exports: [AuditService],
})
export class AuditModule {}
