import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import { RequiresModule, RequiresPermission } from '../../access-control/public/declarations.js';
import { PERMISSIONS as P } from '../../access-control/public/permissions.js';
import { clientInfo } from '../../identity/api/client-info.js';
import { type AuthContext, CurrentAuth } from '../../identity/public/auth-context.js';
import { ConsentService } from '../application/consent.service.js';
import { DocumentService } from '../application/document.service.js';
import { IntakeService } from '../application/intake.service.js';
import { PackageService } from '../application/package.service.js';
import { SelfService } from '../application/self.service.js';
import { RecordConsentDto, SaveAnswersDto } from './dto.js';

type Req = Parameters<typeof clientInfo>[0];
const uuid = () => new ParseUUIDPipe();

/**
 * Het eigen dossier van de klant (`/api/v1/crm/me`). Het dossier volgt uit de sessie (`clients.user_id`), er is
 * geen `clientId` in het pad: een klant kan dus geen ander dossier adresseren. Er is bewust geen route naar
 * notities, voorkeuren, status of statusgeschiedenis.
 */
@ApiTags('crm')
@ApiBearerAuth()
@ApiCookieAuth()
@RequiresModule('crm')
@Controller('crm/me')
export class CrmSelfController {
  constructor(
    private readonly self: SelfService,
    private readonly intakes: IntakeService,
    private readonly documents: DocumentService,
    private readonly consents: ConsentService,
    private readonly packages: PackageService,
  ) {}

  @RequiresPermission(P.crmSelfRead)
  @Get()
  me(@CurrentAuth() auth: AuthContext) {
    return this.self.me(auth.tenantId as string, auth.subject);
  }

  /** De eigen pakketten, alleen-lezen (D-008, D-117); het dossier volgt uit de sessie. */
  @RequiresPermission(P.crmSelfPackages)
  @Get('packages')
  async listPackages(@CurrentAuth() auth: AuthContext) {
    const client = await this.self.ownClient(auth.tenantId as string, auth.subject);
    return this.packages.listOwn(auth.tenantId as string, client.id);
  }

  @RequiresPermission(P.crmSelfIntake)
  @Get('intakes')
  async listIntakes(@CurrentAuth() auth: AuthContext) {
    const client = await this.self.ownClient(auth.tenantId as string, auth.subject);
    return this.intakes.list(auth.tenantId as string, client.id, { self: true });
  }

  @RequiresPermission(P.crmSelfIntake)
  @Get('intakes/:intakeId')
  async getIntake(@CurrentAuth() auth: AuthContext, @Param('intakeId', uuid()) intakeId: string) {
    const client = await this.self.ownClient(auth.tenantId as string, auth.subject);
    return this.intakes.get(
      auth.tenantId as string,
      { id: auth.subject, self: true },
      client.id,
      intakeId,
    );
  }

  @RequiresPermission(P.crmSelfIntake)
  @Put('intakes/:intakeId/answers')
  async saveAnswers(
    @CurrentAuth() auth: AuthContext,
    @Param('intakeId', uuid()) intakeId: string,
    @Body() dto: SaveAnswersDto,
  ) {
    const client = await this.self.ownClient(auth.tenantId as string, auth.subject);
    return this.intakes.saveAnswers(
      auth.tenantId as string,
      { id: auth.subject, self: true },
      client.id,
      intakeId,
      dto.answers,
    );
  }

  @RequiresPermission(P.crmSelfIntake)
  @Post('intakes/:intakeId/submit')
  @HttpCode(HttpStatus.OK)
  async submit(@CurrentAuth() auth: AuthContext, @Param('intakeId', uuid()) intakeId: string) {
    const client = await this.self.ownClient(auth.tenantId as string, auth.subject);
    return this.intakes.submit(
      auth.tenantId as string,
      { id: auth.subject, self: true },
      client.id,
      intakeId,
    );
  }

  @RequiresPermission(P.crmSelfDocuments)
  @Get('documents')
  async listDocuments(@CurrentAuth() auth: AuthContext) {
    const client = await this.self.ownClient(auth.tenantId as string, auth.subject);
    return this.documents.list(
      auth.tenantId as string,
      { id: auth.subject, self: true },
      client.id,
    );
  }

  @RequiresPermission(P.crmSelfDocuments)
  @Post('documents/:documentId/download-url')
  @HttpCode(HttpStatus.OK)
  async downloadDocument(
    @CurrentAuth() auth: AuthContext,
    @Param('documentId', uuid()) documentId: string,
    @Req() req: Req,
  ) {
    const client = await this.self.ownClient(auth.tenantId as string, auth.subject);
    return this.documents.downloadUrl(
      auth.tenantId as string,
      { id: auth.subject, self: true },
      client.id,
      documentId,
      clientInfo(req).ip,
    );
  }

  @RequiresPermission(P.crmSelfConsents)
  @Get('consents')
  async listConsents(@CurrentAuth() auth: AuthContext) {
    const client = await this.self.ownClient(auth.tenantId as string, auth.subject);
    return this.consents.list(auth.tenantId as string, client.id);
  }

  @RequiresPermission(P.crmSelfConsents)
  @Post('consents')
  async grantConsent(@CurrentAuth() auth: AuthContext, @Body() dto: RecordConsentDto) {
    const client = await this.self.ownClient(auth.tenantId as string, auth.subject);
    return this.consents.record(
      auth.tenantId as string,
      { id: auth.subject, source: 'client_app' },
      client.id,
      dto,
    );
  }

  @RequiresPermission(P.crmSelfConsents)
  @Post('consents/:consentId/withdraw')
  @HttpCode(HttpStatus.OK)
  async withdrawConsent(
    @CurrentAuth() auth: AuthContext,
    @Param('consentId', uuid()) consentId: string,
  ) {
    const client = await this.self.ownClient(auth.tenantId as string, auth.subject);
    return this.consents.withdraw(
      auth.tenantId as string,
      { id: auth.subject, self: true },
      client.id,
      consentId,
    );
  }
}
