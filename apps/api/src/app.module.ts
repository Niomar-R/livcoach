import { Module } from '@nestjs/common';
import { HealthController } from './health/health.controller.js';
import { InfrastructureModule } from './infrastructure/infrastructure.module.js';
import { AuditModule } from './modules/audit/audit.module.js';
import { IdentityModule } from './modules/identity/identity.module.js';
import { PlatformIdentityModule } from './modules/platform-identity/platform-identity.module.js';

@Module({
  imports: [InfrastructureModule, AuditModule, IdentityModule, PlatformIdentityModule],
  controllers: [HealthController],
})
export class AppModule {}
