import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { type Page, PageQueryDto } from '../../../common/pagination.js';
import { type AuthContext, CurrentAuth, PlatformOnly } from '../../identity/public/auth-context.js';
import {
  type PlanView,
  PlatformSubscriptionService,
  type SubscriptionView,
} from '../application/platform-subscription.service.js';
import {
  AssignSubscriptionDto,
  CreatePlanDto,
  PlanDto,
  SetEntitlementsDto,
  SubscriptionDto,
  UpdatePlanDto,
} from './dto.js';

/** Abonnementsplannen, abonnementen en entitlements (Control Plane, platformrol). */
@ApiTags('platform-subscriptions')
@ApiBearerAuth()
@PlatformOnly()
@Controller('platform')
export class PlatformSubscriptionsController {
  constructor(private readonly service: PlatformSubscriptionService) {}

  @Get('subscription-plans')
  @ApiOkResponse({
    type: PlanDto,
    isArray: true,
    description: '`items`, `nextCursor`, optioneel `total`.',
  })
  listPlans(@Query() query: PageQueryDto): Promise<Page<PlanView>> {
    return this.service.listPlans(query);
  }

  @Post('subscription-plans')
  @HttpCode(HttpStatus.CREATED)
  @ApiCreatedResponse({ type: PlanDto })
  createPlan(@CurrentAuth() auth: AuthContext, @Body() dto: CreatePlanDto): Promise<PlanView> {
    return this.service.createPlan(dto, auth.subject);
  }

  @Patch('subscription-plans/:id')
  @ApiOkResponse({ type: PlanDto })
  updatePlan(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdatePlanDto,
  ): Promise<PlanView> {
    return this.service.updatePlan(id, dto, auth.subject);
  }

  @Put('tenants/:tenantId/subscription')
  @ApiOkResponse({ type: SubscriptionDto })
  assign(
    @CurrentAuth() auth: AuthContext,
    @Param('tenantId', new ParseUUIDPipe()) tenantId: string,
    @Body() dto: AssignSubscriptionDto,
  ): Promise<SubscriptionView> {
    return this.service.assignPlan(
      tenantId,
      { planId: dto.planId, status: dto.status ?? 'active' },
      auth.subject,
    );
  }

  @Put('tenants/:tenantId/entitlements')
  @ApiOkResponse({ type: SubscriptionDto })
  setEntitlements(
    @CurrentAuth() auth: AuthContext,
    @Param('tenantId', new ParseUUIDPipe()) tenantId: string,
    @Body() dto: SetEntitlementsDto,
  ): Promise<SubscriptionView> {
    return this.service.setEntitlements(tenantId, dto.modules, auth.subject);
  }
}
