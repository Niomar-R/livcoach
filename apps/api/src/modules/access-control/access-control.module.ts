import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuditModule } from '../audit/audit.module.js';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module.js';
import { OwnAccessController } from './api/access.controller.js';
import { AuthorizationGuard } from './api/authorization.guard.js';
import { PermissionService } from './application/permission.service.js';

/**
 * Laag 3 en 4 (module-entitlement en recht). Global, zodat Identity de rechtencache kan
 * invalideren zonder dit module te importeren. Moet in `AppModule` NÁ Identity staan: de globale
 * guards draaien in registratievolgorde (de guard faalt bovendien gesloten zonder `request.auth`).
 */
@Global()
@Module({
  imports: [AuditModule, SubscriptionsModule],
  controllers: [OwnAccessController],
  providers: [PermissionService, { provide: APP_GUARD, useClass: AuthorizationGuard }],
  exports: [PermissionService],
})
export class AccessControlModule {}
