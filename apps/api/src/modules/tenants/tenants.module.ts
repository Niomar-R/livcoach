import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module.js';
import { PlatformTenantsController } from './api/platform-tenants.controller.js';
import { PlatformTenantService } from './application/platform-tenant.service.js';

@Module({
  imports: [AuditModule, IdentityModule, SubscriptionsModule],
  controllers: [PlatformTenantsController],
  providers: [PlatformTenantService],
})
export class TenantsModule {}
