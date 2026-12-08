import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { PageQueryDto } from '../../../common/pagination.js';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/u;
const bool = ({ value }: { value: unknown }) =>
  value === true || value === 'true' ? true : value === false || value === 'false' ? false : value;

export class CreatePackageDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(120) name!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) description?: string;
  @ApiProperty({ description: 'Prijs in gehele centen (D-070).', example: 12900 })
  @IsInt()
  @Min(0)
  @Max(1_000_000_000)
  priceCents!: number;
  @ApiPropertyOptional({ default: 'EUR', example: 'EUR' })
  @IsOptional()
  @Matches(/^[A-Z]{3}$/u)
  currency?: string;
  @ApiPropertyOptional({ description: 'Looptijd in dagen; leeg = geen vaste looptijd.' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(3650)
  durationDays?: number;
}

export class UpdatePackageDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @IsNotEmpty() @MaxLength(120) name?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsString() @MaxLength(2000) description?:
    string | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(1_000_000_000) priceCents?: number;
  @ApiPropertyOptional() @IsOptional() @Matches(/^[A-Z]{3}$/u) currency?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsInt() @Min(1) @Max(3650) durationDays?:
    number | null;
  @ApiPropertyOptional({ description: 'true = archiveren, false = herstellen.' })
  @IsOptional()
  @IsBoolean()
  archived?: boolean;
}

export class ListPackagesQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: 'Alleen gearchiveerde pakketten.' })
  @IsOptional()
  @Transform(bool)
  @IsBoolean()
  archived?: boolean;
}

export class LinkPackageDto {
  @ApiProperty() @IsUUID() packageId!: string;
  @ApiProperty({ example: '2026-12-14' }) @Matches(DATE_ONLY) startsOn!: string;
  @ApiPropertyOptional({
    description:
      'Einddatum; zonder waarde volgt ze uit de looptijd van het pakket (of blijft leeg).',
  })
  @IsOptional()
  @Matches(DATE_ONLY)
  endsOn?: string;
}

export class UpdateClientPackageDto {
  @ApiPropertyOptional() @IsOptional() @Matches(DATE_ONLY) startsOn?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @Matches(DATE_ONLY) endsOn?: string | null;
  @ApiPropertyOptional({
    enum: ['ended', 'cancelled'],
    description: 'Sluit de koppeling eenmalig af.',
  })
  @IsOptional()
  @IsIn(['ended', 'cancelled'])
  status?: 'ended' | 'cancelled';
}
