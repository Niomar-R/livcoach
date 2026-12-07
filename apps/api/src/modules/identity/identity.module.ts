import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuditModule } from '../audit/audit.module.js';
import { AuthController } from './api/auth.controller.js';
import { TenantAdminController } from './api/tenant-admin.controller.js';
import { AuthGuard } from './api/auth.guard.js';
import { AuthService } from './application/auth.service.js';
import { InvitationAdminService } from './application/invitation-admin.service.js';
import { UserAdminService } from './application/user-admin.service.js';
import { IdentityService } from './application/identity.service.js';
import { OwnerInvitationService } from './application/owner-invitation.service.js';
import { InvitationService } from './application/invitation.service.js';
import { PasswordResetService } from './application/password-reset.service.js';
import { SessionService } from './application/session.service.js';
import { WebAuthService } from './application/web-auth.service.js';
import { PasswordHasher } from './infrastructure/password-hasher.js';
import { PasswordPolicy } from './infrastructure/password-policy.js';
import { TokenService } from './infrastructure/tokens.js';
import { InvitationHookRegistry } from './public/invitation-hooks.js';

@Module({
  imports: [AuditModule],
  controllers: [AuthController, TenantAdminController],
  providers: [
    AuthService,
    IdentityService,
    InvitationService,
    InvitationHookRegistry,
    OwnerInvitationService,
    InvitationAdminService,
    UserAdminService,
    PasswordResetService,
    SessionService,
    PasswordHasher,
    PasswordPolicy,
    TokenService,
    WebAuthService,
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
  exports: [
    IdentityService,
    InvitationService,
    InvitationHookRegistry,
    OwnerInvitationService,
    PasswordResetService,
    SessionService,
    PasswordHasher,
    PasswordPolicy,
    TokenService,
    WebAuthService,
  ],
})
export class IdentityModule {}
