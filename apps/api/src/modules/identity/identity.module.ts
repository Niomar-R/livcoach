import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuditModule } from '../audit/audit.module.js';
import { AuthController } from './api/auth.controller.js';
import { AuthGuard } from './api/auth.guard.js';
import { AuthService } from './application/auth.service.js';
import { IdentityService } from './application/identity.service.js';
import { InvitationService } from './application/invitation.service.js';
import { PasswordResetService } from './application/password-reset.service.js';
import { SessionService } from './application/session.service.js';
import { PasswordHasher } from './infrastructure/password-hasher.js';
import { PasswordPolicy } from './infrastructure/password-policy.js';
import { TokenService } from './infrastructure/tokens.js';

@Module({
  imports: [AuditModule],
  controllers: [AuthController],
  providers: [
    AuthService,
    IdentityService,
    InvitationService,
    PasswordResetService,
    SessionService,
    PasswordHasher,
    PasswordPolicy,
    TokenService,
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
  exports: [IdentityService, InvitationService, PasswordHasher, PasswordPolicy, TokenService],
})
export class IdentityModule {}
