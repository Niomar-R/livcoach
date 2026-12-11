import { Module } from '@nestjs/common';
import { HealthController } from './health/health.controller.js';
import { InfrastructureModule } from './infrastructure/infrastructure.module.js';
import { AccessControlModule } from './modules/access-control/access-control.module.js';
import { AuditModule } from './modules/audit/audit.module.js';
import { CrmModule } from './modules/crm/crm.module.js';
import { FilesModule } from './modules/files/files.module.js';
import { IdentityModule } from './modules/identity/identity.module.js';
import { PrivacyModule } from './modules/privacy/privacy.module.js';
import { PlatformIdentityModule } from './modules/platform-identity/platform-identity.module.js';
import { SchedulingModule } from './modules/scheduling/scheduling.module.js';
import { SubscriptionsModule } from './modules/subscriptions/subscriptions.module.js';
import { TenantsModule } from './modules/tenants/tenants.module.js';
import { TrainingModule } from './modules/training/training.module.js';

/**
 * De volgorde telt: de globale guards draaien in registratievolgorde. `IdentityModule` (laag 1 en 2)
 * staat vóór `AccessControlModule` (laag 3 en 4); die faalt bovendien gesloten zonder `request.auth`.
 */
@Module({
  imports: [
    InfrastructureModule,
    AuditModule,
    SubscriptionsModule,
    IdentityModule,
    PlatformIdentityModule,
    AccessControlModule,
    TenantsModule,
    FilesModule,
    CrmModule,
    SchedulingModule,
    TrainingModule,
    PrivacyModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
