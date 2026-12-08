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
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiCreatedResponse, ApiTags } from '@nestjs/swagger';
import {
  type IdempotencyContext,
  Idempotent,
  IdempotencyKey,
} from '../../../infrastructure/idempotency.js';
import { NoModule, RequiresPermission } from '../../access-control/public/declarations.js';
import { PERMISSIONS as P } from '../../access-control/public/permissions.js';
import { clientInfo } from '../../identity/api/client-info.js';
import { type AuthContext, CurrentAuth } from '../../identity/public/auth-context.js';
import { DeletionService } from '../application/deletion.service.js';
import { ExportService } from '../application/export.service.js';
import { ListPrivacyJobsQueryDto, RequestDeletionDto } from './dto.js';

const uuid = () => new ParseUUIDPipe();
type Req = Parameters<typeof clientInfo>[0];

/**
 * Rechten van betrokkenen (`/api/v1/privacy`, D-124, D-136): export (inzage) en verwijdering van de gegevens van één
 * klant. Privacy is een kernmodule (geen entitlement); de rechten `privacy.export.request` en
 * `privacy.deletion.request` zijn standaard alleen voor de rol owner. Een klant, export of verwijdering van een andere
 * onderneming is 404. Verwijderen wordt hier alleen gepland en geannuleerd; uitvoeren doet de worker.
 */
@ApiTags('privacy')
@ApiBearerAuth()
@ApiCookieAuth()
@NoModule()
@Controller('privacy')
export class PrivacyController {
  constructor(
    private readonly exports: ExportService,
    private readonly deletions: DeletionService,
  ) {}

  @RequiresPermission(P.privacyExportRequest)
  @Idempotent()
  @Post('clients/:clientId/exports')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiCreatedResponse({ description: 'De exportjob (status `queued`); 409 `export_in_progress`.' })
  async requestExport(
    @CurrentAuth() auth: AuthContext,
    @Param('clientId', uuid()) clientId: string,
    @IdempotencyKey() idem: IdempotencyContext | undefined,
  ) {
    return (await this.exports.request(auth.tenantId as string, auth.subject, clientId, idem))
      .value;
  }

  @RequiresPermission(P.privacyExportRequest)
  @Get('exports')
  listExports(@CurrentAuth() auth: AuthContext, @Query() query: ListPrivacyJobsQueryDto) {
    return this.exports.list(auth.tenantId as string, query);
  }

  @RequiresPermission(P.privacyExportRequest)
  @Get('exports/:exportId')
  getExport(@CurrentAuth() auth: AuthContext, @Param('exportId', uuid()) exportId: string) {
    return this.exports.get(auth.tenantId as string, exportId);
  }

  /** Ondertekende GET (60 s) voor een klare export; elke uitgifte komt in de auditlog. */
  @RequiresPermission(P.privacyExportRequest)
  @Post('exports/:exportId/download-url')
  @HttpCode(HttpStatus.OK)
  downloadExport(
    @CurrentAuth() auth: AuthContext,
    @Param('exportId', uuid()) exportId: string,
    @Req() req: Req,
  ) {
    return this.exports.downloadUrl(
      auth.tenantId as string,
      auth.subject,
      exportId,
      clientInfo(req).ip,
    );
  }

  @RequiresPermission(P.privacyDeletionRequest)
  @Idempotent()
  @Post('clients/:clientId/deletions')
  @HttpCode(HttpStatus.CREATED)
  @ApiCreatedResponse({
    description:
      'De geplande verwijdering. 409 `client_not_archived`, 409 `deletion_already_scheduled`, 422 `confirmation_mismatch`.',
  })
  async requestDeletion(
    @CurrentAuth() auth: AuthContext,
    @Param('clientId', uuid()) clientId: string,
    @Body() dto: RequestDeletionDto,
    @IdempotencyKey() idem: IdempotencyContext | undefined,
  ) {
    return (
      await this.deletions.request(
        auth.tenantId as string,
        auth.subject,
        clientId,
        dto.confirmName,
        idem,
      )
    ).value;
  }

  @RequiresPermission(P.privacyDeletionRequest)
  @Get('deletions')
  listDeletions(@CurrentAuth() auth: AuthContext, @Query() query: ListPrivacyJobsQueryDto) {
    return this.deletions.list(auth.tenantId as string, query);
  }

  @RequiresPermission(P.privacyDeletionRequest)
  @Get('deletions/:deletionId')
  getDeletion(@CurrentAuth() auth: AuthContext, @Param('deletionId', uuid()) deletionId: string) {
    return this.deletions.get(auth.tenantId as string, deletionId);
  }

  @RequiresPermission(P.privacyDeletionRequest)
  @Idempotent()
  @Post('deletions/:deletionId/cancel')
  @HttpCode(HttpStatus.OK)
  async cancelDeletion(
    @CurrentAuth() auth: AuthContext,
    @Param('deletionId', uuid()) deletionId: string,
    @IdempotencyKey() idem: IdempotencyContext | undefined,
  ) {
    return (await this.deletions.cancel(auth.tenantId as string, auth.subject, deletionId, idem))
      .value;
  }
}
