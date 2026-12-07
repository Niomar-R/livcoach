import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { MODULE_KEYS, type ModuleKey } from '@livcoach/domain';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class ModuleStatusDto {
  @ApiProperty({ enum: MODULE_KEYS }) key!: ModuleKey;
  @ApiProperty({ description: 'Effectief: toegestaan door het abonnement en niet uitgeschakeld.' })
  enabled!: boolean;
  @ApiProperty() allowedByPlan!: boolean;
  @ApiProperty() enabledByTenant!: boolean;
}

export class TenantModulesResponseDto {
  @ApiProperty({ type: ModuleStatusDto, isArray: true }) modules!: ModuleStatusDto[];
}

export class SetTenantModuleDto {
  @ApiProperty() @IsBoolean() enabled!: boolean;
}

export class CreatePlanDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(100) name!: string;
  @ApiPropertyOptional({
    description: 'Centen; weglaten zolang prijzen niet zijn vastgesteld (D-108).',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  priceCents?: number;
  @ApiPropertyOptional({ default: 'EUR' }) @IsOptional() @Matches(/^[A-Z]{3}$/u) currency?: string;
  @ApiPropertyOptional({ enum: ['monthly', 'yearly'] })
  @IsOptional()
  @IsIn(['monthly', 'yearly'])
  billingPeriod?: 'monthly' | 'yearly';
  @ApiProperty({ enum: MODULE_KEYS, isArray: true })
  @IsArray()
  @ArrayUnique()
  @IsIn(MODULE_KEYS, { each: true })
  includedModules!: ModuleKey[];
  @ApiPropertyOptional() @IsOptional() @IsObject() limits?: Record<string, unknown>;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}

export class UpdatePlanDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @IsNotEmpty() @MaxLength(100) name?: string;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsInt()
  @Min(0)
  priceCents?: number | null;
  @ApiPropertyOptional() @IsOptional() @Matches(/^[A-Z]{3}$/u) currency?: string;
  @ApiPropertyOptional({ enum: ['monthly', 'yearly'], nullable: true })
  @IsOptional()
  @IsIn(['monthly', 'yearly'])
  billingPeriod?: 'monthly' | 'yearly' | null;
  @ApiPropertyOptional({ enum: MODULE_KEYS, isArray: true })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsIn(MODULE_KEYS, { each: true })
  includedModules?: ModuleKey[];
  @ApiPropertyOptional() @IsOptional() @IsObject() limits?: Record<string, unknown>;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}

export class PlanDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ nullable: true, type: Number }) priceCents!: number | null;
  @ApiProperty() currency!: string;
  @ApiProperty({ nullable: true, enum: ['monthly', 'yearly'] }) billingPeriod!: string | null;
  @ApiProperty({ enum: MODULE_KEYS, isArray: true }) includedModules!: ModuleKey[];
  @ApiProperty() limits!: unknown;
  @ApiProperty() isActive!: boolean;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

export class AssignSubscriptionDto {
  @ApiProperty() @IsUUID() planId!: string;
  @ApiPropertyOptional({ enum: ['trialing', 'active', 'canceled'], default: 'active' })
  @IsOptional()
  @IsIn(['trialing', 'active', 'canceled'])
  status?: 'trialing' | 'active' | 'canceled';
}

export class EntitlementChangeDto {
  @ApiProperty({ enum: MODULE_KEYS }) @IsIn(MODULE_KEYS) key!: ModuleKey;
  @ApiProperty({ description: 'Of het abonnement de module toestaat.' })
  @IsBoolean()
  enabledByPlan!: boolean;
}

export class SetEntitlementsDto {
  @ApiProperty({ type: EntitlementChangeDto, isArray: true })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MODULE_KEYS.length)
  @ValidateNested({ each: true })
  @Type(() => EntitlementChangeDto)
  modules!: EntitlementChangeDto[];
}

export class SubscriptionDto {
  @ApiProperty() tenantId!: string;
  @ApiProperty() planId!: string;
  @ApiProperty() planName!: string;
  @ApiProperty({ enum: ['trialing', 'active', 'canceled'] }) status!: string;
  @ApiProperty({ type: ModuleStatusDto, isArray: true }) modules!: ModuleStatusDto[];
}
