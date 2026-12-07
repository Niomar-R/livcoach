import { Body, Controller, Get, Param, Put, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { type ModuleKey, isModuleKey } from '@livcoach/domain';
import { NotFoundApiException } from '../../../common/api-exception.js';
import {
  AuthenticatedOnly,
  NoModule,
  RequiresPermission,
} from '../../access-control/public/declarations.js';
import { PERMISSIONS } from '../../access-control/public/permissions.js';
import { clientInfo } from '../../identity/api/client-info.js';
import { type AuthContext, CurrentAuth } from '../../identity/public/auth-context.js';
import { EntitlementService } from '../application/entitlement.service.js';
import { ModuleStatusDto, SetTenantModuleDto, TenantModulesResponseDto } from './dto.js';

type Req = Parameters<typeof clientInfo>[0];

/**
 * Effectieve modules van de eigen onderneming (D-127: de navigatie in web en app gebruikt dezelfde
 * gegevens als de guards) en het in- of uitschakelen door de onderneming (D-010).
 */
@ApiTags('tenant-modules')
@ApiBearerAuth()
@NoModule()
@Controller('tenant/modules')
export class TenantModulesController {
  constructor(private readonly entitlements: EntitlementService) {}

  @AuthenticatedOnly()
  @Get()
  @ApiOkResponse({ type: TenantModulesResponseDto })
  async list(@CurrentAuth() auth: AuthContext): Promise<TenantModulesResponseDto> {
    return { modules: await this.entitlements.modulesOf(auth.tenantId as string) };
  }

  @RequiresPermission(PERMISSIONS.tenantsModulesManage)
  @Put(':key')
  @ApiOkResponse({ type: ModuleStatusDto })
  set(
    @CurrentAuth() auth: AuthContext,
    @Param('key') key: string,
    @Body() dto: SetTenantModuleDto,
    @Req() req: Req,
  ): Promise<ModuleStatusDto> {
    if (!isModuleKey(key)) throw new NotFoundApiException();
    return this.entitlements.setTenantFlag(auth.tenantId as string, key as ModuleKey, dto.enabled, {
      userId: auth.subject,
      ip: clientInfo(req).ip,
    });
  }
}
