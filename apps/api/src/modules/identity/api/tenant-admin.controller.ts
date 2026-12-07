import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Page } from '../../../common/pagination.js';
import {
  type IdempotencyContext,
  Idempotent,
  IdempotencyKey,
} from '../../../infrastructure/idempotency.js';
import { NoModule, RequiresPermission } from '../../access-control/public/declarations.js';
import { PERMISSIONS } from '../../access-control/public/permissions.js';
import { type AuthContext, CurrentAuth } from '../public/auth-context.js';
import {
  type InvitationView,
  InvitationAdminService,
} from '../application/invitation-admin.service.js';
import { type UserView, UserAdminService } from '../application/user-admin.service.js';
import {
  CreateTenantInvitationDto,
  InvitationDto,
  ListInvitationsQueryDto,
  ListUsersQueryDto,
  RevokedSessionsDto,
  SetUserRolesDto,
  UserDto,
} from './admin-dto.js';

/** Uitnodigingen, accounts, rollen en sessies binnen de eigen onderneming. Standaard alleen voor de eigenaar. */
@ApiTags('tenant-admin')
@ApiBearerAuth()
@NoModule()
@Controller('tenant')
export class TenantAdminController {
  constructor(
    private readonly invitations: InvitationAdminService,
    private readonly users: UserAdminService,
  ) {}

  @RequiresPermission(PERMISSIONS.identityInvitationsRead)
  @Get('invitations')
  @ApiOkResponse({
    type: InvitationDto,
    isArray: true,
    description: '`items`, `nextCursor`, optioneel `total`.',
  })
  listInvitations(
    @CurrentAuth() auth: AuthContext,
    @Query() query: ListInvitationsQueryDto,
  ): Promise<Page<InvitationView>> {
    return this.invitations.list(auth.tenantId as string, query);
  }

  @RequiresPermission(PERMISSIONS.identityInvitationsManage)
  @Idempotent()
  @Post('invitations')
  @HttpCode(HttpStatus.CREATED)
  @ApiCreatedResponse({ type: InvitationDto })
  async createInvitation(
    @CurrentAuth() auth: AuthContext,
    @Body() dto: CreateTenantInvitationDto,
    @IdempotencyKey() idem: IdempotencyContext | undefined,
  ): Promise<InvitationView> {
    const result = await this.invitations.create(auth.tenantId as string, auth.subject, dto, idem);
    return result.value;
  }

  @RequiresPermission(PERMISSIONS.identityInvitationsManage)
  @Post('invitations/:id/resend')
  @HttpCode(HttpStatus.CREATED)
  @ApiCreatedResponse({ type: InvitationDto })
  resendInvitation(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<InvitationView> {
    return this.invitations.resend(auth.tenantId as string, auth.subject, id);
  }

  @RequiresPermission(PERMISSIONS.identityInvitationsManage)
  @Delete('invitations/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  async revokeInvitation(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<void> {
    await this.invitations.revoke(auth.tenantId as string, auth.subject, id);
  }

  @RequiresPermission(PERMISSIONS.identityUsersRead)
  @Get('users')
  @ApiOkResponse({
    type: UserDto,
    isArray: true,
    description: '`items`, `nextCursor`, optioneel `total`.',
  })
  listUsers(
    @CurrentAuth() auth: AuthContext,
    @Query() query: ListUsersQueryDto,
  ): Promise<Page<UserView>> {
    return this.users.list(auth.tenantId as string, query);
  }

  @RequiresPermission(PERMISSIONS.identityUsersRead)
  @Get('users/:userId')
  @ApiOkResponse({ type: UserDto })
  getUser(
    @CurrentAuth() auth: AuthContext,
    @Param('userId', new ParseUUIDPipe()) userId: string,
  ): Promise<UserView> {
    return this.users.get(auth.tenantId as string, userId);
  }

  @RequiresPermission(PERMISSIONS.identityRolesAssign)
  @Put('users/:userId/roles')
  @ApiOkResponse({ type: UserDto })
  setRoles(
    @CurrentAuth() auth: AuthContext,
    @Param('userId', new ParseUUIDPipe()) userId: string,
    @Body() dto: SetUserRolesDto,
  ): Promise<UserView> {
    return this.users.setRoles(auth.tenantId as string, auth.subject, userId, dto.roleKeys);
  }

  @RequiresPermission(PERMISSIONS.identitySessionsRevoke)
  @Delete('users/:userId/sessions')
  @ApiOkResponse({ type: RevokedSessionsDto })
  async revokeAllSessions(
    @CurrentAuth() auth: AuthContext,
    @Param('userId', new ParseUUIDPipe()) userId: string,
  ): Promise<RevokedSessionsDto> {
    return {
      revoked: await this.users.revokeSessions(auth.tenantId as string, auth.subject, userId),
    };
  }

  @RequiresPermission(PERMISSIONS.identitySessionsRevoke)
  @Delete('users/:userId/sessions/:sessionId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  async revokeSession(
    @CurrentAuth() auth: AuthContext,
    @Param('userId', new ParseUUIDPipe()) userId: string,
    @Param('sessionId', new ParseUUIDPipe()) sessionId: string,
  ): Promise<void> {
    await this.users.revokeSessions(auth.tenantId as string, auth.subject, userId, sessionId);
  }
}
