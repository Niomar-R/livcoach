import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBearerAuth,
  ApiOkResponse,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { type Page, PageQueryDto } from '../../../common/pagination.js';
import { clientInfo } from '../../identity/api/client-info.js';
import { type AuthContext, CurrentAuth, PlatformOnly } from '../../identity/public/auth-context.js';
import {
  type PlatformUserView,
  PlatformUserAdminService,
} from '../application/platform-user-admin.service.js';

class PlatformUsersQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: ['active', 'deactivated'] })
  @IsOptional()
  @IsIn(['active', 'deactivated'])
  status?: 'active' | 'deactivated';
}

class PlatformUserDto {
  @ApiProperty() id!: string;
  @ApiProperty() email!: string;
  @ApiProperty() status!: string;
  @ApiProperty({ nullable: true, type: Date }) lastLoginAt!: Date | null;
  @ApiProperty() createdAt!: Date;
}

class BlockResultDto {
  @ApiProperty() sessionsRevoked!: number;
}

type Req = Parameters<typeof clientInfo>[0];

/** Accounts van een onderneming in de Control Plane: alleen beheergegevens, nooit dossiers (D-016). */
@ApiTags('platform-users')
@ApiBearerAuth()
@PlatformOnly()
@Controller('platform/tenants/:tenantId/users')
export class PlatformUsersController {
  constructor(private readonly users: PlatformUserAdminService) {}

  @Get()
  @ApiOkResponse({
    type: PlatformUserDto,
    isArray: true,
    description: '`items`, `nextCursor`, optioneel `total`.',
  })
  list(
    @Param('tenantId', new ParseUUIDPipe()) tenantId: string,
    @Query() query: PlatformUsersQueryDto,
  ): Promise<Page<PlatformUserView>> {
    return this.users.list(tenantId, query);
  }

  @Post(':userId/block')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: BlockResultDto })
  block(
    @CurrentAuth() auth: AuthContext,
    @Param('tenantId', new ParseUUIDPipe()) tenantId: string,
    @Param('userId', new ParseUUIDPipe()) userId: string,
  ): Promise<BlockResultDto> {
    return this.users.setBlocked(tenantId, userId, true, auth.subject);
  }

  @Post(':userId/unblock')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: BlockResultDto })
  unblock(
    @CurrentAuth() auth: AuthContext,
    @Param('tenantId', new ParseUUIDPipe()) tenantId: string,
    @Param('userId', new ParseUUIDPipe()) userId: string,
  ): Promise<BlockResultDto> {
    return this.users.setBlocked(tenantId, userId, false, auth.subject);
  }

  @Post(':userId/password-reset')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiAcceptedResponse({ description: 'De herstelmail gaat naar het adres van het account zelf.' })
  async passwordReset(
    @CurrentAuth() auth: AuthContext,
    @Param('tenantId', new ParseUUIDPipe()) tenantId: string,
    @Param('userId', new ParseUUIDPipe()) userId: string,
    @Req() req: Req,
  ): Promise<void> {
    await this.users.startPasswordReset(tenantId, userId, auth.subject, clientInfo(req));
  }
}
