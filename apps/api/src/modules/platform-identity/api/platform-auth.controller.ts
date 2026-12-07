import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiProperty,
  ApiTags,
} from '@nestjs/swagger';
import { IsEmail, IsNotEmpty, IsString, Matches, MaxLength } from 'class-validator';
import { RefreshDto, TokenPairResponseDto } from '../../identity/api/dto.js';
import { clientInfo } from '../../identity/api/client-info.js';
import {
  type AuthContext,
  CurrentAuth,
  PlatformOnly,
  Public,
} from '../../identity/public/auth-context.js';
import { PlatformAuthService } from '../application/platform-auth.service.js';
import { PlatformSessionService } from '../application/platform-session.service.js';

export class PlatformLoginDto {
  @ApiProperty() @IsEmail() @MaxLength(254) email!: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(256) password!: string;
  @ApiProperty({ description: 'TOTP-code (6 cijfers), verplicht.' })
  @Matches(/^\d{6}$/u)
  totp!: string;
}

export class PlatformLoginResponseDto extends TokenPairResponseDto {
  @ApiProperty() admin!: { id: string; email: string };
}

type Req = Parameters<typeof clientInfo>[0];

/** Platformroutes staan onder `/api/v1/platform/...` en gebruiken een eigen tokensoort. */
@ApiTags('platform-auth')
@Controller('platform/auth')
export class PlatformAuthController {
  constructor(
    private readonly auth: PlatformAuthService,
    private readonly sessions: PlatformSessionService,
  ) {}

  @PlatformOnly()
  @ApiBearerAuth()
  @Get('me')
  @ApiOkResponse({ description: 'Identiteit van de ingelogde platformbeheerder.' })
  me(@CurrentAuth() auth: AuthContext): { adminId: string; sessionId: string } {
    return { adminId: auth.subject, sessionId: auth.sessionId };
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: PlatformLoginResponseDto })
  login(@Body() dto: PlatformLoginDto, @Req() req: Req): Promise<PlatformLoginResponseDto> {
    return this.auth.login(dto, clientInfo(req));
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: TokenPairResponseDto })
  refresh(@Body() dto: RefreshDto, @Req() req: Req): Promise<TokenPairResponseDto> {
    return this.sessions.refresh(dto.refreshToken, clientInfo(req));
  }

  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  async logout(@Body() dto: RefreshDto, @Req() req: Req): Promise<void> {
    await this.sessions.logout(dto.refreshToken, clientInfo(req));
  }
}
