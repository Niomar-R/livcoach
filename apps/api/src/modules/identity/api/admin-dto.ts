import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsEmail,
  IsIn,
  IsOptional,
  MaxLength,
} from 'class-validator';
import { PageQueryDto } from '../../../common/pagination.js';

/** Rollen die een eigenaar aan personeel kan geven; `client` volgt met CRM (P2). */
export const STAFF_ROLE_KEYS = ['owner', 'trainer'] as const;
export type StaffRoleKey = (typeof STAFF_ROLE_KEYS)[number];

export class CreateTenantInvitationDto {
  @ApiProperty() @IsEmail() @MaxLength(254) email!: string;
  @ApiProperty({ enum: STAFF_ROLE_KEYS }) @IsIn(STAFF_ROLE_KEYS) roleKey!: StaffRoleKey;
}

export class InvitationDto {
  @ApiProperty() id!: string;
  @ApiProperty() email!: string;
  @ApiProperty() roleKey!: string;
  @ApiProperty({ enum: ['pending', 'accepted', 'revoked', 'expired'] }) status!: string;
  @ApiProperty() expiresAt!: string;
  @ApiPropertyOptional() createdAt?: string;
}

export class ListInvitationsQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: ['pending', 'accepted', 'revoked', 'expired'] })
  @IsOptional()
  @IsIn(['pending', 'accepted', 'revoked', 'expired'])
  status?: 'pending' | 'accepted' | 'revoked' | 'expired';
}

export class ListUsersQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: ['active', 'deactivated'] })
  @IsOptional()
  @IsIn(['active', 'deactivated'])
  status?: 'active' | 'deactivated';

  @ApiPropertyOptional({ enum: ['owner', 'trainer', 'client'] })
  @IsOptional()
  @IsIn(['owner', 'trainer', 'client'])
  roleKey?: 'owner' | 'trainer' | 'client';
}

export class SetUserRolesDto {
  @ApiProperty({ enum: STAFF_ROLE_KEYS, isArray: true })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(STAFF_ROLE_KEYS.length)
  @ArrayUnique()
  @IsIn(STAFF_ROLE_KEYS, { each: true })
  roleKeys!: StaffRoleKey[];
}

export class UserDto {
  @ApiProperty() id!: string;
  @ApiProperty() email!: string;
  @ApiProperty({ enum: ['active', 'deactivated'] }) status!: string;
  @ApiProperty({ isArray: true, type: String }) roles!: string[];
  @ApiProperty({ nullable: true, type: Date }) lastLoginAt!: Date | null;
  @ApiProperty() createdAt!: Date;
}

export class RevokedSessionsDto {
  @ApiProperty() revoked!: number;
}
