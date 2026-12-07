import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { PlatformSubscriptionsController } from './api/platform-subscriptions.controller.js';
import { TenantModulesController } from './api/tenant-modules.controller.js';
import { EntitlementCache } from './application/entitlement-cache.js';
import { EntitlementService } from './application/entitlement.service.js';
import { PlatformSubscriptionService } from './application/platform-subscription.service.js';

@Module({
  imports: [AuditModule],
  controllers: [TenantModulesController, PlatformSubscriptionsController],
  providers: [EntitlementCache, EntitlementService, PlatformSubscriptionService],
  exports: [EntitlementCache, EntitlementService, PlatformSubscriptionService],
})
export class SubscriptionsModule {}
