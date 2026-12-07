import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req, Res } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCookieAuth,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiProperty,
  ApiTags,
} from '@nestjs/swagger';
import { IsEmail, IsNotEmpty, IsString, Matches, MaxLength } from 'class-validator';
import { OptionalRefreshDto, TokenPairResponseDto } from '../../identity/api/dto.js';
import { BadRequestApiException } from '../../../common/api-exception.js';
import { WebAuthService } from '../../identity/application/web-auth.service.js';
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

type Req = Parameters<typeof clientInfo>[0] & { method?: string };
type Res = Parameters<WebAuthService['setSession']>[0];

const refreshTokenRequired = () =>
  new BadRequestApiException('refresh_token_required', 'Het verversingstoken ontbreekt.');

export class PlatformMeDto {
  @ApiProperty() adminId!: string;
  @ApiProperty() email!: string;
  @ApiProperty() sessionId!: string;
}

/** Platformroutes staan onder `/api/v1/platform/...` en gebruiken een eigen tokensoort. */
@ApiTags('platform-auth')
@Controller('platform/auth')
export class PlatformAuthController {
  constructor(
    private readonly auth: PlatformAuthService,
    private readonly sessions: PlatformSessionService,
    private readonly web: WebAuthService,
  ) {}

  @PlatformOnly()
  @ApiBearerAuth()
  @ApiCookieAuth()
  @Get('me')
  @ApiOkResponse({
    type: PlatformMeDto,
    description: 'Identiteit van de ingelogde platformbeheerder.',
  })
  async me(@CurrentAuth() auth: AuthContext): Promise<PlatformMeDto> {
    return {
      adminId: auth.subject,
      email: await this.auth.emailOf(auth.subject),
      sessionId: auth.sessionId,
    };
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: PlatformLoginResponseDto,
    description:
      'Bearer-modus: tokens in de body. Met `X-Auth-Mode: cookie` (Control Plane): tokens in HttpOnly-cookies, de body bevat alleen `admin` en `expiresIn`.',
  })
  async login(
    @Body() dto: PlatformLoginDto,
    @Req() req: Req,
    @Res({ passthrough: true }) res: Res,
  ): Promise<
    PlatformLoginResponseDto | { admin: { id: string; email: string }; expiresIn: number }
  > {
    const cookieMode = this.web.isCookieMode(req);
    if (cookieMode) this.web.assertAllowedOrigin(req);
    const result = await this.auth.login(dto, clientInfo(req));
    if (!cookieMode) return result;
    const sessionId = this.web.sessionIdFromRefreshToken('platform_admin', result.refreshToken);
    if (!sessionId) throw new Error('verversingstoken zonder sessie-id');
    this.web.setSession(res, 'platform_admin', sessionId, result);
    return { admin: result.admin, expiresIn: result.expiresIn };
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: TokenPairResponseDto,
    description:
      'Bearer-modus: nieuw tokenpaar in de body. Cookiemodus: nieuwe cookies en `{ expiresIn }`; vereist `X-CSRF-Token`.',
  })
  async refresh(
    @Body() dto: OptionalRefreshDto,
    @Req() req: Req,
    @Res({ passthrough: true }) res: Res,
  ): Promise<TokenPairResponseDto | { expiresIn: number }> {
    if (this.web.isCookieMode(req)) {
      return this.web.refreshViaCookies(req, res, 'platform_admin', (token) =>
        this.sessions.refresh(token, clientInfo(req)),
      );
    }
    if (!dto.refreshToken) throw refreshTokenRequired();
    return this.sessions.refresh(dto.refreshToken, clientInfo(req));
  }

  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  async logout(
    @Body() dto: OptionalRefreshDto,
    @Req() req: Req,
    @Res({ passthrough: true }) res: Res,
  ): Promise<void> {
    if (this.web.isCookieMode(req)) {
      await this.web.logoutViaCookies(req, res, 'platform_admin', (token) =>
        this.sessions.logout(token, clientInfo(req)),
      );
      return;
    }
    if (!dto.refreshToken) throw refreshTokenRequired();
    await this.sessions.logout(dto.refreshToken, clientInfo(req));
  }
}
