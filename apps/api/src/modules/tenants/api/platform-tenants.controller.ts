import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { Page } from '../../../common/pagination.js';
import {
  type IdempotencyContext,
  Idempotent,
  IdempotencyKey,
} from '../../../infrastructure/idempotency.js';
import { type AuthContext, CurrentAuth, PlatformOnly } from '../../identity/public/auth-context.js';
import {
  type TenantCreated,
  type TenantDetail,
  type TenantSummary,
  PlatformTenantService,
} from '../application/platform-tenant.service.js';
import {
  CreateTenantDto,
  ListTenantsQueryDto,
  TenantCreatedDto,
  TenantDetailDto,
  TenantListItemDto,
  TenantStatusDto,
} from './dto.js';

/** Ondernemingen in de Control Plane (`/api/v1/platform/tenants`). Alleen platformtokens. */
@ApiTags('platform-tenants')
@ApiBearerAuth()
@PlatformOnly()
@Controller('platform/tenants')
export class PlatformTenantsController {
  constructor(private readonly tenants: PlatformTenantService) {}

  @Idempotent({ required: true })
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiCreatedResponse({ type: TenantCreatedDto })
  async create(
    @CurrentAuth() auth: AuthContext,
    @Body() dto: CreateTenantDto,
    @IdempotencyKey() idem: IdempotencyContext | undefined,
  ): Promise<TenantCreated> {
    return (await this.tenants.create(dto, auth.subject, idem)).value;
  }

  @Get()
  @ApiOkResponse({
    type: TenantListItemDto,
    isArray: true,
    description: '`items`, `nextCursor`, optioneel `total`.',
  })
  list(
    @Query() query: ListTenantsQueryDto,
  ): Promise<Page<TenantSummary & { planName: string | null }>> {
    return this.tenants.list(query);
  }

  @Get(':tenantId')
  @ApiOkResponse({ type: TenantDetailDto })
  get(@Param('tenantId', new ParseUUIDPipe()) tenantId: string): Promise<TenantDetail> {
    return this.tenants.get(tenantId);
  }

  @Post(':tenantId/activate')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: TenantStatusDto })
  activate(
    @CurrentAuth() auth: AuthContext,
    @Param('tenantId', new ParseUUIDPipe()) tenantId: string,
  ) {
    return this.tenants.changeStatus(tenantId, 'activate', auth.subject);
  }

  @Post(':tenantId/block')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: TenantStatusDto })
  block(
    @CurrentAuth() auth: AuthContext,
    @Param('tenantId', new ParseUUIDPipe()) tenantId: string,
  ) {
    return this.tenants.changeStatus(tenantId, 'block', auth.subject);
  }

  @Post(':tenantId/close')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: TenantStatusDto })
  close(
    @CurrentAuth() auth: AuthContext,
    @Param('tenantId', new ParseUUIDPipe()) tenantId: string,
  ) {
    return this.tenants.changeStatus(tenantId, 'close', auth.subject);
  }
}
