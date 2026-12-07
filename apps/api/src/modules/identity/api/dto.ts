import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BrandingDto } from '../../../common/branding.js';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

export class TenantLookupDto {
  @ApiPropertyOptional({ description: 'Slug van de onderneming (subdomein).' })
  @ValidateIf((o: TenantLookupDto) => o.loginCode === undefined)
  @IsString()
  @Length(1, 63)
  slug?: string;

  @ApiPropertyOptional({ description: 'Ondernemingscode (terugval in de app).' })
  @ValidateIf((o: TenantLookupDto) => o.slug === undefined)
  @IsString()
  @Length(1, 64)
  loginCode?: string;
}

export class TenantLookupResponseDto {
  @ApiProperty() tenantId!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ nullable: true, type: String }) primaryColor!: string | null;
  @ApiProperty({
    nullable: true,
    type: BrandingDto,
    description: 'Afgeleide tokens (D-126). `null`: gebruik het platformthema.',
  })
  branding!: BrandingDto | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'Relatief pad van het logo (publiek, niet te raden bestand-id); de client voegt zijn API-oorsprong toe. `null`: geen logo.',
  })
  logoUrl!: string | null;
}

export class LoginDto {
  @ApiProperty({ description: 'Gekozen onderneming (uit tenant-lookup of uitnodiging).' })
  @IsUUID()
  tenantId!: string;

  @ApiProperty() @IsEmail() @MaxLength(254) email!: string;

  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(256) password!: string;
}

export class RefreshDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(512) refreshToken!: string;
}

/** Verversen en uitloggen: het token staat in de body (bearer) of in het cookie (`X-Auth-Mode: cookie`). */
export class OptionalRefreshDto {
  @ApiPropertyOptional({
    description: 'Alleen in bearer-modus; in cookiemodus komt het uit het cookie.',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(512)
  refreshToken?: string;
}

export class TokenPairResponseDto {
  @ApiProperty() accessToken!: string;
  @ApiProperty() refreshToken!: string;
  @ApiProperty({ enum: ['Bearer'] }) tokenType!: 'Bearer';
  @ApiProperty({ description: 'Levensduur van het toegangstoken in seconden.' }) expiresIn!: number;
}

export class LoginUserDto {
  @ApiProperty() id!: string;
  @ApiProperty() email!: string;
  @ApiProperty() tenantId!: string;
}

export class LoginResponseDto extends TokenPairResponseDto {
  @ApiProperty({ type: LoginUserDto }) user!: LoginUserDto;
}

export class SessionDto {
  @ApiProperty() id!: string;
  @ApiProperty({ nullable: true, type: String }) device!: string | null;
  @ApiProperty({ nullable: true, type: String }) ip!: string | null;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() lastUsedAt!: Date;
  @ApiProperty() expiresAt!: Date;
  @ApiProperty() current!: boolean;
}

export class ConsentOfferDto {
  @ApiProperty() type!: string;
  @ApiProperty({ description: 'Versie van de tekst; stuur die mee bij accepteren.' })
  version!: string;
  @ApiProperty({ description: 'Vereist voor het aanmaken van het account.' }) required!: boolean;
  @ApiProperty() title!: string;
  @ApiProperty() text!: string;
}

export class AcceptedConsentDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(64) type!: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(64) version!: string;
}

export class InvitationPreviewDto {
  @ApiProperty() tenantId!: string;
  @ApiProperty() tenantName!: string;
  @ApiProperty({ nullable: true, type: String }) primaryColor!: string | null;
  @ApiProperty({ nullable: true, type: BrandingDto }) branding!: BrandingDto | null;
  @ApiProperty({ nullable: true, type: String }) logoUrl!: string | null;
  @ApiProperty() email!: string;
  @ApiProperty() expiresAt!: Date;
  @ApiProperty({
    type: ConsentOfferDto,
    isArray: true,
    description: 'Toestemmingen bij een klantuitnodiging; leeg voor personeel.',
  })
  consents!: ConsentOfferDto[];
}

export class AcceptInvitationDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(256) token!: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(512) password!: string;

  @ApiPropertyOptional({
    type: AcceptedConsentDto,
    isArray: true,
    description:
      'Toestemmingen die de klant geeft (type en versie van de getoonde tekst). Zonder alle vereiste toestemmingen ontstaat geen account.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => AcceptedConsentDto)
  consents?: AcceptedConsentDto[];
}

export class AcceptInvitationResponseDto {
  @ApiProperty() tenantId!: string;
}

export class PasswordResetRequestDto {
  @ApiProperty() @IsUUID() tenantId!: string;
  @ApiProperty() @IsEmail() @MaxLength(254) email!: string;
}

export class PasswordResetConfirmDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(256) token!: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(512) password!: string;
}

export class ChangePasswordDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(512) currentPassword!: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(512) newPassword!: string;
}

export class AcceptedResponseDto {
  @ApiProperty({ enum: ['accepted'] }) status!: 'accepted';
}

export class MeResponseDto {
  @ApiProperty() userId!: string;
  @ApiProperty() tenantId!: string;
  @ApiProperty() sessionId!: string;
}
