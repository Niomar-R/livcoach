import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
} from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiOkResponse, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Matches } from 'class-validator';
import { BrandingDto, BrandingPreviewDto } from '../../../common/branding.js';
import { AuthenticatedOnly, NoModule } from '../../access-control/public/declarations.js';
import { type AuthContext, CurrentAuth, PlatformOnly } from '../../identity/public/auth-context.js';
import { BrandingService, type TenantBranding } from '../application/branding.service.js';
import { TenantBrandingService } from '../application/tenant-branding.service.js';

export class SetPrimaryColorDto {
  @ApiProperty({ description: 'Primaire kleur `#RRGGBB` (D-119).', example: '#336699' })
  @Matches(/^#[0-9A-Fa-f]{6}$/u)
  primaryColor!: string;
}

export class TenantBrandingDto {
  @ApiProperty() tenantId!: string;
  @ApiProperty() name!: string;
  @ApiProperty({
    nullable: true,
    type: BrandingDto,
    description: 'Afgeleide tokens (D-126). `null`: platformthema.',
  })
  branding!: BrandingDto | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Relatief pad van het logo (publieke levering); `null`: geen logo.',
  })
  logoUrl!: string | null;
}

/** De eigen huisstijl van een ingelogde tenantgebruiker (alle rollen): de client cachet op `branding.version`. */
@ApiTags('tenant-branding')
@ApiBearerAuth()
@ApiCookieAuth()
@NoModule()
@Controller('tenant/branding')
export class TenantBrandingController {
  constructor(private readonly branding: TenantBrandingService) {}

  @AuthenticatedOnly()
  @Get()
  @ApiOkResponse({ type: TenantBrandingDto })
  get(@CurrentAuth() auth: AuthContext): Promise<TenantBranding> {
    return this.branding.getForTenant(auth.tenantId as string);
  }
}

/** Huisstijl instellen in de Control Plane. */
@ApiTags('platform-branding')
@ApiBearerAuth()
@ApiCookieAuth()
@PlatformOnly()
@Controller('platform')
export class PlatformBrandingController {
  constructor(private readonly branding: BrandingService) {}

  @Put('tenants/:tenantId/branding')
  @ApiOkResponse({ type: TenantBrandingDto })
  set(
    @CurrentAuth() auth: AuthContext,
    @Param('tenantId', new ParseUUIDPipe()) tenantId: string,
    @Body() dto: SetPrimaryColorDto,
  ): Promise<TenantBranding> {
    return this.branding.setPrimaryColor(tenantId, dto.primaryColor, auth.subject);
  }

  @Post('branding/preview')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: BrandingPreviewDto })
  preview(@Body() dto: SetPrimaryColorDto): BrandingPreviewDto {
    const outcome = this.branding.preview(dto.primaryColor);
    if (outcome.ok) {
      return {
        valid: true,
        primaryColor: outcome.branding.primaryColor,
        branding: outcome.branding,
        report: outcome.report,
      };
    }
    return {
      valid: false,
      primaryColor: dto.primaryColor.toLowerCase(),
      ...(outcome.reason === 'contrast_insufficient' ? { problem: outcome.problem } : {}),
    };
  }
}
