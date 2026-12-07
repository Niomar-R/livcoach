import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEmail,
  IsNotEmpty,
  IsString,
  IsUUID,
  Length,
  MaxLength,
  ValidateIf,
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

export class InvitationPreviewDto {
  @ApiProperty() tenantId!: string;
  @ApiProperty() tenantName!: string;
  @ApiProperty({ nullable: true, type: String }) primaryColor!: string | null;
  @ApiProperty() email!: string;
  @ApiProperty() expiresAt!: Date;
}

export class AcceptInvitationDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(256) token!: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(512) password!: string;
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
