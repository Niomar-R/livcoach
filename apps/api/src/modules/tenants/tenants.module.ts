import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module.js';
import { PlatformBrandingController, TenantBrandingController } from './api/branding.controller.js';
import { PlatformDashboardController } from './api/dashboard.controller.js';
import { PlatformTenantsController } from './api/platform-tenants.controller.js';
import { BrandingService } from './application/branding.service.js';
import { TenantBrandingService } from './application/tenant-branding.service.js';
import { PlatformTenantService } from './application/platform-tenant.service.js';

@Module({
  imports: [AuditModule, IdentityModule, SubscriptionsModule],
  controllers: [
    PlatformTenantsController,
    PlatformBrandingController,
    TenantBrandingController,
    PlatformDashboardController,
  ],
  providers: [PlatformTenantService, BrandingService, TenantBrandingService],
  exports: [BrandingService],
})
export class TenantsModule {}
