import { Global, Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { PLATFORM_SESSION_VALIDATOR } from '../identity/public/auth-context.js';
import { PlatformUsersController } from './api/platform-users.controller.js';
import { PlatformAuthController } from './api/platform-auth.controller.js';
import { PlatformUserAdminService } from './application/platform-user-admin.service.js';
import { PlatformAuthService } from './application/platform-auth.service.js';
import { PlatformSessionService } from './application/platform-session.service.js';

/** Global: levert de poort `PLATFORM_SESSION_VALIDATOR` aan de globale guard van Identity. */
@Global()
@Module({
  imports: [AuditModule, IdentityModule],
  controllers: [PlatformAuthController, PlatformUsersController],
  providers: [
    PlatformAuthService,
    PlatformSessionService,
    PlatformUserAdminService,
    { provide: PLATFORM_SESSION_VALIDATOR, useExisting: PlatformSessionService },
  ],
  exports: [PLATFORM_SESSION_VALIDATOR, PlatformAuthService],
})
export class PlatformIdentityModule {}
