import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { PlatformSubscriptionsController } from './api/platform-subscriptions.controller.js';
import { TenantModulesController } from './api/tenant-modules.controller.js';
import { EntitlementService } from './application/entitlement.service.js';
import { PlatformSubscriptionService } from './application/platform-subscription.service.js';

@Module({
  imports: [AuditModule],
  controllers: [TenantModulesController, PlatformSubscriptionsController],
  providers: [EntitlementService, PlatformSubscriptionService],
  exports: [EntitlementService, PlatformSubscriptionService],
})
export class SubscriptionsModule {}
