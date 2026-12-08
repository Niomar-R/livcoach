import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsIn,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import { PageQueryDto } from '../../../common/pagination.js';

/** Tijdstip met expliciete tijdzone (`Z` of `+01:00`): een tijd zonder zone is dubbelzinnig en wordt geweigerd. */
const WITH_ZONE = /(Z|[+-]\d{2}:\d{2})$/u;
export const APPOINTMENT_STATUSES = ['planned', 'completed', 'cancelled'] as const;

export class CreateAppointmentDto {
  @ApiProperty({ description: 'Het dossier van de klant (eigen onderneming).' })
  @IsUUID()
  clientId!: string;
  @ApiProperty({ example: '2026-12-14T09:00:00+01:00' })
  @IsISO8601({ strict: true })
  @Matches(WITH_ZONE)
  startsAt!: string;
  @ApiProperty({ example: '2026-12-14T10:00:00+01:00' })
  @IsISO8601({ strict: true })
  @Matches(WITH_ZONE)
  endsAt!: string;
  @ApiPropertyOptional({
    description: 'Standaard de aanmaker; moet personeel van de onderneming zijn.',
  })
  @IsOptional()
  @IsUUID()
  trainerUserId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @IsNotEmpty() @MaxLength(120) title?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @IsNotEmpty() @MaxLength(200) location?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isOnline?: boolean;
  @ApiPropertyOptional({
    description: 'Interne notitie van de trainer; nooit zichtbaar voor de klant.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;
}

export class UpdateAppointmentDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsISO8601({ strict: true })
  @Matches(WITH_ZONE)
  startsAt?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsISO8601({ strict: true })
  @Matches(WITH_ZONE)
  endsAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() trainerUserId?: string;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  title?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  location?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isOnline?: boolean;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsString() @MaxLength(2000) notes?:
    string | null;
}

export class ListAppointmentsQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: 'Afspraken die na dit tijdstip eindigen.' })
  @IsOptional()
  @IsISO8601({ strict: true })
  @Matches(WITH_ZONE)
  from?: string;
  @ApiPropertyOptional({ description: 'Afspraken die vóór dit tijdstip beginnen.' })
  @IsOptional()
  @IsISO8601({ strict: true })
  @Matches(WITH_ZONE)
  to?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() clientId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() trainerUserId?: string;
  @ApiPropertyOptional({ enum: APPOINTMENT_STATUSES })
  @IsOptional()
  @IsIn(APPOINTMENT_STATUSES)
  status?: (typeof APPOINTMENT_STATUSES)[number];
}

export class ListOwnAppointmentsQueryDto extends PageQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsISO8601({ strict: true })
  @Matches(WITH_ZONE)
  from?: string;
  @ApiPropertyOptional() @IsOptional() @IsISO8601({ strict: true }) @Matches(WITH_ZONE) to?: string;
}
