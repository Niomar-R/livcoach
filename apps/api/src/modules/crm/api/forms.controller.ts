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
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import { RequiresModule, RequiresPermission } from '../../access-control/public/declarations.js';
import { PERMISSIONS as P } from '../../access-control/public/permissions.js';
import { type AuthContext, CurrentAuth } from '../../identity/public/auth-context.js';
import { ConsentService } from '../application/consent.service.js';
import { IntakeService } from '../application/intake.service.js';
import { CreateIntakeFormDto, IncludeArchivedQueryDto, SetQuestionsDto } from './dto.js';

const uuid = () => new ParseUUIDPipe();

/** Intakesjablonen (formulier, versies, vragen) en de actuele toestemmingsteksten. */
@ApiTags('crm')
@ApiBearerAuth()
@ApiCookieAuth()
@RequiresModule('crm')
@Controller('crm')
export class CrmFormsController {
  constructor(
    private readonly intakes: IntakeService,
    private readonly consents: ConsentService,
  ) {}

  @RequiresPermission(P.crmConsentsRead)
  @Get('consent-definitions')
  consentDefinitions() {
    return this.consents.definitions();
  }

  @RequiresPermission(P.crmIntakesRead)
  @Get('intake-forms')
  list(@CurrentAuth() auth: AuthContext, @Query() q: IncludeArchivedQueryDto) {
    return this.intakes.listForms(auth.tenantId as string, q.includeArchived ?? false);
  }

  @RequiresPermission(P.crmIntakesWrite)
  @Post('intake-forms')
  create(@CurrentAuth() auth: AuthContext, @Body() dto: CreateIntakeFormDto) {
    return this.intakes.createForm(auth.tenantId as string, auth.subject, dto);
  }

  @RequiresPermission(P.crmIntakesRead)
  @Get('intake-forms/:formId')
  get(@CurrentAuth() auth: AuthContext, @Param('formId', uuid()) formId: string) {
    return this.intakes.getForm(auth.tenantId as string, formId);
  }

  @RequiresPermission(P.crmIntakesWrite)
  @Post('intake-forms/:formId/archive')
  @HttpCode(HttpStatus.NO_CONTENT)
  async archive(@CurrentAuth() auth: AuthContext, @Param('formId', uuid()) formId: string) {
    await this.intakes.archiveForm(auth.tenantId as string, auth.subject, formId);
  }

  @RequiresPermission(P.crmIntakesWrite)
  @Post('intake-forms/:formId/versions')
  createVersion(@CurrentAuth() auth: AuthContext, @Param('formId', uuid()) formId: string) {
    return this.intakes.createVersion(auth.tenantId as string, auth.subject, formId);
  }

  @RequiresPermission(P.crmIntakesWrite)
  @Put('intake-forms/:formId/versions/:versionId/questions')
  setQuestions(
    @CurrentAuth() auth: AuthContext,
    @Param('formId', uuid()) formId: string,
    @Param('versionId', uuid()) versionId: string,
    @Body() dto: SetQuestionsDto,
  ) {
    return this.intakes.setQuestions(
      auth.tenantId as string,
      auth.subject,
      formId,
      versionId,
      dto.questions,
    );
  }

  @RequiresPermission(P.crmIntakesWrite)
  @Post('intake-forms/:formId/versions/:versionId/publish')
  @HttpCode(HttpStatus.OK)
  publish(
    @CurrentAuth() auth: AuthContext,
    @Param('formId', uuid()) formId: string,
    @Param('versionId', uuid()) versionId: string,
  ) {
    return this.intakes.publishVersion(auth.tenantId as string, auth.subject, formId, versionId);
  }
}
