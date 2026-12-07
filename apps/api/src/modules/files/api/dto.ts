import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { FILE_ABSOLUTE_MAX_BYTES, FILE_PURPOSES, FILE_STATUSES } from '@livcoach/domain';

export class RegisterUploadDto {
  @ApiProperty({
    enum: ['document'],
    description:
      'Doel van het bestand. Via dit endpoint alleen `document`; het logo loopt via de Control Plane.',
  })
  @IsString()
  @IsIn(FILE_PURPOSES)
  purpose!: string;

  @ApiProperty({
    description: 'Bestandsnaam voor weergave en download; niet voor het opslagpad.',
    maxLength: 255,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  filename!: string;

  @ApiProperty({
    example: 'application/pdf',
    description: 'Type dat de client gaat uploaden (vaste lijst per doel).',
  })
  @IsString()
  @MaxLength(100)
  contentType!: string;

  @ApiProperty({
    description: 'Exacte grootte in bytes; zit in de handtekening van de upload-URL.',
  })
  @IsInt()
  @Min(1)
  @Max(FILE_ABSOLUTE_MAX_BYTES)
  sizeBytes!: number;
}

export class RegisterLogoUploadDto {
  @ApiProperty({ example: 'logo.png' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  filename!: string;

  @ApiProperty({ enum: ['image/png', 'image/jpeg', 'image/webp'] })
  @IsString()
  @MaxLength(100)
  contentType!: string;

  @ApiProperty({ description: 'Exacte grootte in bytes (maximaal 512 KiB).' })
  @IsInt()
  @Min(1)
  @Max(FILE_ABSOLUTE_MAX_BYTES)
  sizeBytes!: number;
}

export class SetLogoDto {
  @ApiProperty({ description: 'Een beschikbaar logobestand van deze onderneming.' })
  @IsUUID()
  fileId!: string;
}

export class UploadTargetDto {
  @ApiProperty() url!: string;
  @ApiProperty({ enum: ['PUT'] }) method!: 'PUT';
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string' },
    description: 'Headers die exact zo moeten worden meegestuurd (ze zitten in de handtekening).',
  })
  headers!: Record<string, string>;
  @ApiProperty({ type: String, format: 'date-time' }) expiresAt!: string;
}

export class UploadRegisteredDto {
  @ApiProperty() fileId!: string;
  @ApiProperty({ type: UploadTargetDto }) upload!: UploadTargetDto;
}

export class FileStatusDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: FILE_STATUSES }) status!: string;
  @ApiProperty({ enum: FILE_PURPOSES }) purpose!: string;
  @ApiProperty() mimeType!: string;
  @ApiProperty() sizeBytes!: number;
  @ApiPropertyOptional({ type: String, nullable: true }) originalName!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Uitkomst van de controle; alleen bij `rejected` een reden.',
  })
  scanResult!: string | null;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt!: string;
}

export class DownloadUrlDto {
  @ApiProperty({ description: 'Kortlevende ondertekende URL; niet bewaren of loggen.' })
  url!: string;
  @ApiProperty({ type: String, format: 'date-time' }) expiresAt!: string;
}

export class CreateGrantDto {
  @ApiPropertyOptional({ description: 'Gebruiker die het bestand mag downloaden (of `roleId`).' })
  @IsOptional()
  @IsUUID()
  userId?: string;

  @ApiPropertyOptional({
    description: 'Rol waarvan alle leden het bestand mogen downloaden (of `userId`).',
  })
  @IsOptional()
  @IsUUID()
  roleId?: string;

  @ApiPropertyOptional({
    type: String,
    format: 'date-time',
    description: 'Na dit moment vervalt de verlening.',
  })
  @IsOptional()
  @IsDateString()
  expiresAt?: string;
}

export class GrantDto {
  @ApiProperty() id!: string;
  @ApiProperty() fileId!: string;
  @ApiProperty({ type: String, nullable: true }) userId!: string | null;
  @ApiProperty({ type: String, nullable: true }) roleId!: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) expiresAt!: string | null;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt!: string;
}

export class LogoStateDto {
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Huidige logobestand van de onderneming.',
  })
  fileId!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Relatief pad van de publieke logolevering (`/api/v1/public/tenants/...`).',
  })
  url!: string | null;
}
