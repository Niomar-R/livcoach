import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsNotIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import { BrandingDto } from '../../../common/branding.js';
import { PageQueryDto } from '../../../common/pagination.js';
import { ModuleStatusDto } from '../../subscriptions/api/dto.js';

export const RESERVED_SLUGS = ['admin', 'api', 'www', 'app', 'mail', 'static'];

export class CreateTenantDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(100) name!: string;

  @ApiProperty({ description: 'Eén DNS-label: kleine letters, cijfers en koppeltekens (D-081).' })
  @Matches(/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/u)
  @IsNotIn(RESERVED_SLUGS)
  slug!: string;

  @ApiPropertyOptional({
    description: 'Ondernemingscode voor de app; wordt gegenereerd als die ontbreekt.',
  })
  @IsOptional()
  @Matches(/^[A-Za-z0-9-]{4,32}$/u)
  loginCode?: string;

  @ApiProperty({ description: 'Primaire kleur `#RRGGBB` (D-116, D-119).' })
  @Matches(/^#[0-9A-Fa-f]{6}$/u)
  primaryColor!: string;

  @ApiProperty({ description: 'Abonnementsplan dat bij het aanmaken wordt toegewezen.' })
  @IsUUID()
  planId!: string;

  @ApiProperty({ description: 'E-mailadres van de eerste eigenaar; die krijgt een uitnodiging.' })
  @IsEmail()
  @MaxLength(254)
  ownerEmail!: string;
}

export class TenantSummaryDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() slug!: string;
  @ApiProperty() loginCode!: string;
  @ApiProperty({ enum: ['pending', 'active', 'suspended', 'closed'] }) status!: string;
  @ApiProperty() createdAt!: string;
}

export class TenantCreatedDto {
  @ApiProperty({ type: TenantSummaryDto }) tenant!: TenantSummaryDto;
  @ApiProperty() primaryColor!: string;
  @ApiProperty() planId!: string;
  @ApiProperty({
    description: 'De uitnodiging van de eerste eigenaar; het token staat alleen in de mail.',
  })
  ownerInvitation!: { id: string; expiresAt: string };
}

export class ListTenantsQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: ['pending', 'active', 'suspended', 'closed'] })
  @IsOptional()
  @IsIn(['pending', 'active', 'suspended', 'closed'])
  status?: 'pending' | 'active' | 'suspended' | 'closed';

  @ApiPropertyOptional({ description: 'Zoekt in naam en slug (zonder hoofdletters).' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}

export class TenantListItemDto extends TenantSummaryDto {
  @ApiPropertyOptional({ nullable: true, type: String }) planName!: string | null;
}

export class TenantDetailDto extends TenantSummaryDto {
  @ApiProperty({ nullable: true, type: String }) primaryColor!: string | null;
  @ApiProperty({ nullable: true, type: BrandingDto }) branding!: BrandingDto | null;
  @ApiProperty({ nullable: true, type: String, description: 'Relatief pad van het logo.' })
  logoUrl!: string | null;
  @ApiProperty({ nullable: true, type: String }) logoFileId!: string | null;
  @ApiProperty({ nullable: true, type: String }) planId!: string | null;
  @ApiProperty({ nullable: true, type: String }) planName!: string | null;
  @ApiProperty({ nullable: true, type: String }) subscriptionStatus!: string | null;
  @ApiProperty({ type: ModuleStatusDto, isArray: true }) modules!: ModuleStatusDto[];
  @ApiProperty() accountCount!: number;
}

export class TenantStatusDto extends TenantSummaryDto {
  @ApiProperty() sessionsRevoked!: number;
}
