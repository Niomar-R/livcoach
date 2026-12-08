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
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiCreatedResponse, ApiTags } from '@nestjs/swagger';
import {
  type IdempotencyContext,
  Idempotent,
  IdempotencyKey,
} from '../../../infrastructure/idempotency.js';
import { RequiresModule, RequiresPermission } from '../../access-control/public/declarations.js';
import { PERMISSIONS as P } from '../../access-control/public/permissions.js';
import { type AuthContext, CurrentAuth } from '../../identity/public/auth-context.js';
import { PackageService } from '../application/package.service.js';
import {
  CreatePackageDto,
  LinkPackageDto,
  ListPackagesQueryDto,
  UpdateClientPackageDto,
  UpdatePackageDto,
} from './package-dto.js';

const uuid = () => new ParseUUIDPipe();

/**
 * Pakketten voor personeel (D-117): definities onder `/crm/packages`, koppelingen onder
 * `/crm/clients/:clientId/packages`. Module `crm`, rechten `crm.packages.read|write`. Een klant heeft geen
 * personeelsrecht en gebruikt `/crm/me/packages` (alleen-lezen). Een pakket of dossier van een andere
 * onderneming is 404.
 */
@ApiTags('crm')
@ApiBearerAuth()
@ApiCookieAuth()
@RequiresModule('crm')
@Controller('crm')
export class PackagesController {
  constructor(private readonly packages: PackageService) {}

  @RequiresPermission(P.crmPackagesWrite)
  @Idempotent()
  @Post('packages')
  @HttpCode(HttpStatus.CREATED)
  @ApiCreatedResponse({ description: 'Het nieuwe pakket.' })
  async create(
    @CurrentAuth() auth: AuthContext,
    @Body() dto: CreatePackageDto,
    @IdempotencyKey() idem: IdempotencyContext | undefined,
  ) {
    return (await this.packages.create(auth.tenantId as string, auth.subject, dto, idem)).value;
  }

  @RequiresPermission(P.crmPackagesRead)
  @Get('packages')
  list(@CurrentAuth() auth: AuthContext, @Query() query: ListPackagesQueryDto) {
    return this.packages.list(auth.tenantId as string, query);
  }

  @RequiresPermission(P.crmPackagesRead)
  @Get('packages/:packageId')
  get(@CurrentAuth() auth: AuthContext, @Param('packageId', uuid()) packageId: string) {
    return this.packages.get(auth.tenantId as string, packageId);
  }

  @RequiresPermission(P.crmPackagesWrite)
  @Patch('packages/:packageId')
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('packageId', uuid()) packageId: string,
    @Body() dto: UpdatePackageDto,
  ) {
    return this.packages.update(auth.tenantId as string, auth.subject, packageId, dto);
  }

  // Koppelingen aan een klant ------------------------------------------------------------------

  @RequiresPermission(P.crmPackagesRead)
  @Get('clients/:clientId/packages')
  listForClient(@CurrentAuth() auth: AuthContext, @Param('clientId', uuid()) clientId: string) {
    return this.packages.listForClient(auth.tenantId as string, clientId);
  }

  @RequiresPermission(P.crmPackagesWrite)
  @Idempotent()
  @Post('clients/:clientId/packages')
  @HttpCode(HttpStatus.CREATED)
  async link(
    @CurrentAuth() auth: AuthContext,
    @Param('clientId', uuid()) clientId: string,
    @Body() dto: LinkPackageDto,
    @IdempotencyKey() idem: IdempotencyContext | undefined,
  ) {
    return (await this.packages.link(auth.tenantId as string, auth.subject, clientId, dto, idem))
      .value;
  }

  @RequiresPermission(P.crmPackagesWrite)
  @Patch('clients/:clientId/packages/:clientPackageId')
  updateLink(
    @CurrentAuth() auth: AuthContext,
    @Param('clientId', uuid()) clientId: string,
    @Param('clientPackageId', uuid()) clientPackageId: string,
    @Body() dto: UpdateClientPackageDto,
  ) {
    return this.packages.updateLink(
      auth.tenantId as string,
      auth.subject,
      clientId,
      clientPackageId,
      dto,
    );
  }
}
