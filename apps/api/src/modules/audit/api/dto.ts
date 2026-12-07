import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsDate, IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { PageQueryDto } from '../../../common/pagination.js';

const ACTOR_TYPES = ['user', 'platform_admin', 'system'] as const;

class TimeRangeQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: 'Vanaf (ISO 8601, inclusief).' })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  from?: Date;

  @ApiPropertyOptional({ description: 'Tot (ISO 8601, exclusief).' })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  to?: Date;
}

/** Filters op de auditlog van de eigen onderneming. */
export class TenantAuditQueryDto extends TimeRangeQueryDto {
  @ApiPropertyOptional({ description: 'Exacte actie, bijvoorbeeld `user.invited`.' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  action?: string;

  @ApiPropertyOptional({ enum: ACTOR_TYPES })
  @IsOptional()
  @IsIn(ACTOR_TYPES)
  actorType?: (typeof ACTOR_TYPES)[number];
}

export class PlatformAuditQueryDto extends TenantAuditQueryDto {
  @ApiPropertyOptional({ description: 'Alleen deze onderneming.' })
  @IsOptional()
  @IsUUID()
  tenantId?: string;
}

export class PlatformSecurityEventsQueryDto extends TimeRangeQueryDto {
  @ApiPropertyOptional({ description: 'Alleen deze onderneming.' })
  @IsOptional()
  @IsUUID()
  tenantId?: string;

  @ApiPropertyOptional({ description: 'Exact type, bijvoorbeeld `login_failed`.' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  eventType?: string;
}

export class AuditLogDto {
  @ApiPropertyOptional() id!: string;
  @ApiPropertyOptional({ nullable: true, type: String }) tenantId!: string | null;
  @ApiPropertyOptional() actorType!: string;
  @ApiPropertyOptional({ nullable: true, type: String }) actorId!: string | null;
  @ApiPropertyOptional() action!: string;
  @ApiPropertyOptional({ nullable: true, type: String }) targetType!: string | null;
  @ApiPropertyOptional({ nullable: true, type: String }) targetId!: string | null;
  @ApiPropertyOptional() metadata!: unknown;
  @ApiPropertyOptional({ nullable: true, type: String }) ip!: string | null;
  @ApiPropertyOptional() occurredAt!: Date;
}

export class SecurityEventDto {
  @ApiPropertyOptional() id!: string;
  @ApiPropertyOptional({ nullable: true, type: String }) tenantId!: string | null;
  @ApiPropertyOptional() eventType!: string;
  @ApiPropertyOptional({ nullable: true, type: String }) actorType!: string | null;
  @ApiPropertyOptional({ nullable: true, type: String }) userId!: string | null;
  @ApiPropertyOptional({ nullable: true, type: String }) ip!: string | null;
  @ApiPropertyOptional() metadata!: unknown;
  @ApiPropertyOptional() occurredAt!: Date;
}
