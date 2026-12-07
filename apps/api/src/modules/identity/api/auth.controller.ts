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
  Req,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { AuthenticatedOnly, NoModule } from '../../access-control/public/declarations.js';
import { AuthService } from '../application/auth.service.js';
import { InvitationService } from '../application/invitation.service.js';
import { PasswordResetService } from '../application/password-reset.service.js';
import { type AuthContext, CurrentAuth, Public } from '../public/auth-context.js';
import { clientInfo } from './client-info.js';
import {
  AcceptInvitationDto,
  AcceptInvitationResponseDto,
  AcceptedResponseDto,
  ChangePasswordDto,
  InvitationPreviewDto,
  LoginDto,
  LoginResponseDto,
  MeResponseDto,
  PasswordResetConfirmDto,
  PasswordResetRequestDto,
  RefreshDto,
  SessionDto,
  TenantLookupDto,
  TenantLookupResponseDto,
  TokenPairResponseDto,
} from './dto.js';

type Req = Parameters<typeof clientInfo>[0];

@ApiTags('auth')
@NoModule()
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly invitations: InvitationService,
    private readonly resets: PasswordResetService,
  ) {}

  @Public()
  @Post('tenant-lookup')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: TenantLookupResponseDto })
  tenantLookup(@Body() dto: TenantLookupDto, @Req() req: Req): Promise<TenantLookupResponseDto> {
    const key = dto.slug !== undefined ? { slug: dto.slug } : { loginCode: dto.loginCode ?? '' };
    return this.auth.lookupTenant(key, clientInfo(req));
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: LoginResponseDto })
  login(@Body() dto: LoginDto, @Req() req: Req): Promise<LoginResponseDto> {
    return this.auth.login(dto, clientInfo(req));
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: TokenPairResponseDto })
  refresh(@Body() dto: RefreshDto, @Req() req: Req): Promise<TokenPairResponseDto> {
    return this.auth.refresh(dto.refreshToken, clientInfo(req));
  }

  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  async logout(@Body() dto: RefreshDto, @Req() req: Req): Promise<void> {
    await this.auth.logout(dto.refreshToken, clientInfo(req));
  }

  @ApiBearerAuth()
  @AuthenticatedOnly()
  @Get('me')
  @ApiOkResponse({ type: MeResponseDto })
  me(@CurrentAuth() auth: AuthContext): MeResponseDto {
    return { userId: auth.subject, tenantId: auth.tenantId as string, sessionId: auth.sessionId };
  }

  @ApiBearerAuth()
  @AuthenticatedOnly()
  @Get('sessions')
  @ApiOkResponse({ type: SessionDto, isArray: true })
  sessions(@CurrentAuth() auth: AuthContext): Promise<SessionDto[]> {
    return this.auth.listSessions(auth);
  }

  @ApiBearerAuth()
  @AuthenticatedOnly()
  @Delete('sessions/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  async revokeSession(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Req() req: Req,
  ): Promise<void> {
    await this.auth.revokeSession(auth, id, clientInfo(req));
  }

  @ApiBearerAuth()
  @AuthenticatedOnly()
  @Post('password/change')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'Alle sessies zijn ingetrokken; opnieuw inloggen.' })
  async changePassword(
    @CurrentAuth() auth: AuthContext,
    @Body() dto: ChangePasswordDto,
    @Req() req: Req,
  ): Promise<void> {
    await this.auth.changePassword(auth, dto, clientInfo(req));
  }

  @Public()
  @Get('invitations/:token')
  @ApiOkResponse({ type: InvitationPreviewDto })
  invitation(@Param('token') token: string, @Req() req: Req): Promise<InvitationPreviewDto> {
    return this.invitations.lookup(token, clientInfo(req));
  }

  @Public()
  @Post('invitations/accept')
  @HttpCode(HttpStatus.CREATED)
  @ApiCreatedResponse({ type: AcceptInvitationResponseDto })
  acceptInvitation(
    @Body() dto: AcceptInvitationDto,
    @Req() req: Req,
  ): Promise<AcceptInvitationResponseDto> {
    return this.invitations.accept(dto, clientInfo(req));
  }

  @Public()
  @Post('password-reset/request')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOkResponse({ type: AcceptedResponseDto })
  async requestReset(
    @Body() dto: PasswordResetRequestDto,
    @Req() req: Req,
  ): Promise<AcceptedResponseDto> {
    await this.resets.request(dto, clientInfo(req));
    return { status: 'accepted' };
  }

  @Public()
  @Post('password-reset/confirm')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  async confirmReset(@Body() dto: PasswordResetConfirmDto, @Req() req: Req): Promise<void> {
    await this.resets.confirm(dto, clientInfo(req));
  }
}
