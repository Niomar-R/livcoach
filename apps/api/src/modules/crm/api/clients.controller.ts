import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { BadRequestApiException } from '../../../common/api-exception.js';
import {
  type IdempotencyContext,
  Idempotent,
  IdempotencyKey,
} from '../../../infrastructure/idempotency.js';
import { RequiresModule, RequiresPermission } from '../../access-control/public/declarations.js';
import { PERMISSIONS as P } from '../../access-control/public/permissions.js';
import { clientInfo } from '../../identity/api/client-info.js';
import { type AuthContext, CurrentAuth } from '../../identity/public/auth-context.js';
import { ClientDetailsService } from '../application/client-details.service.js';
import { ClientInvitationService } from '../application/client-invitation.service.js';
import { ClientService } from '../application/client.service.js';
import { ConsentService } from '../application/consent.service.js';
import { DocumentService } from '../application/document.service.js';
import { IntakeService } from '../application/intake.service.js';
import {
  CreateClientDto,
  CreateDocumentDto,
  CreateGoalDto,
  CreateNoteDto,
  IncludeArchivedQueryDto,
  ListClientsQueryDto,
  ProfileDto,
  RecordConsentDto,
  SaveAnswersDto,
  SetPreferenceDto,
  SetStatusDto,
  StartIntakeDto,
  UpdateClientDto,
  UpdateDocumentDto,
  UpdateGoalDto,
  UpdateNoteDto,
} from './dto.js';

type Req = Parameters<typeof clientInfo>[0];
const uuid = () => new ParseUUIDPipe();
const PREF_KEY = /^[a-z][a-z0-9_.]{0,63}$/u;

function prefKey(key: string): string {
  if (!PREF_KEY.test(key)) throw new BadRequestApiException('invalid_key', 'Ongeldige sleutel.');
  return key;
}

/**
 * Klantdossiers voor personeel (`/api/v1/crm/clients`). Elk endpoint declareert module `crm` en een recht
 * (laag 3 en 4). De onderneming komt uit de sessie; een dossier van een andere onderneming is 404 (laag 5 en 6).
 * Rol klant heeft op dit controller geen enkel recht: de klant gebruikt `/crm/me`.
 */
@ApiTags('crm')
@ApiBearerAuth()
@ApiCookieAuth()
@RequiresModule('crm')
@Controller('crm/clients')
export class ClientsController {
  constructor(
    private readonly clients: ClientService,
    private readonly details: ClientDetailsService,
    private readonly intakes: IntakeService,
    private readonly documents: DocumentService,
    private readonly consents: ConsentService,
    private readonly invitations: ClientInvitationService,
  ) {}

  // Dossier ----------------------------------------------------------------------------------

  @RequiresPermission(P.crmClientsWrite)
  @Idempotent()
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiCreatedResponse({ description: 'Het nieuwe dossier (zonder account).' })
  async create(
    @CurrentAuth() auth: AuthContext,
    @Body() dto: CreateClientDto,
    @IdempotencyKey() idem: IdempotencyContext | undefined,
  ) {
    return (await this.clients.create(auth.tenantId as string, auth.subject, dto, idem)).value;
  }

  @RequiresPermission(P.crmClientsRead)
  @Get()
  @ApiOkResponse({ description: '`items`, `nextCursor`, optioneel `total`.' })
  list(@CurrentAuth() auth: AuthContext, @Query() query: ListClientsQueryDto) {
    return this.clients.list(auth.tenantId as string, query);
  }

  @RequiresPermission(P.crmClientsRead)
  @Get(':clientId')
  get(@CurrentAuth() auth: AuthContext, @Param('clientId', uuid()) clientId: string) {
    return this.clients.get(auth.tenantId as string, auth.subject, clientId);
  }

  @RequiresPermission(P.crmClientsWrite)
  @Patch(':clientId')
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('clientId', uuid()) clientId: string,
    @Body() dto: UpdateClientDto,
  ) {
    return this.clients.update(auth.tenantId as string, auth.subject, clientId, dto);
  }

  @RequiresPermission(P.crmClientsWrite)
  @Post(':clientId/status')
  @HttpCode(HttpStatus.OK)
  setStatus(
    @CurrentAuth() auth: AuthContext,
    @Param('clientId', uuid()) clientId: string,
    @Body() dto: SetStatusDto,
  ) {
    return this.clients.setStatus(auth.tenantId as string, auth.subject, clientId, dto.status);
  }

  @RequiresPermission(P.crmClientsRead)
  @Get(':clientId/status-history')
  statusHistory(@CurrentAuth() auth: AuthContext, @Param('clientId', uuid()) clientId: string) {
    return this.clients.statusHistory(auth.tenantId as string, clientId);
  }

  @RequiresPermission(P.crmClientsWrite)
  @Post(':clientId/archive')
  @HttpCode(HttpStatus.OK)
  archive(@CurrentAuth() auth: AuthContext, @Param('clientId', uuid()) clientId: string) {
    return this.clients.archive(auth.tenantId as string, auth.subject, clientId);
  }

  @RequiresPermission(P.crmClientsWrite)
  @Post(':clientId/restore')
  @HttpCode(HttpStatus.OK)
  restore(@CurrentAuth() auth: AuthContext, @Param('clientId', uuid()) clientId: string) {
    return this.clients.restore(auth.tenantId as string, auth.subject, clientId);
  }

  @RequiresPermission(P.crmClientsWrite)
  @Put(':clientId/profile')
  upsertProfile(
    @CurrentAuth() auth: AuthContext,
    @Param('clientId', uuid()) clientId: string,
    @Body() dto: ProfileDto,
  ) {
    return this.clients.upsertProfile(auth.tenantId as string, auth.subject, clientId, dto);
  }

  // Doelen -----------------------------------------------------------------------------------

  @RequiresPermission(P.crmGoalsRead)
  @Get(':clientId/goals')
  listGoals(
    @CurrentAuth() auth: AuthContext,
    @Param('clientId', uuid()) clientId: string,
    @Query() q: IncludeArchivedQueryDto,
  ) {
    return this.details.listGoals(auth.tenantId as string, clientId, q.includeArchived);
  }

  @RequiresPermission(P.crmGoalsWrite)
  @Post(':clientId/goals')
  createGoal(
    @CurrentAuth() auth: AuthContext,
    @Param('clientId', uuid()) clientId: string,
    @Body() dto: CreateGoalDto,
  ) {
    return this.details.createGoal(auth.tenantId as string, auth.subject, clientId, dto);
  }

  @RequiresPermission(P.crmGoalsWrite)
  @Patch(':clientId/goals/:goalId')
  updateGoal(
    @CurrentAuth() auth: AuthContext,
    @Param('clientId', uuid()) clientId: string,
    @Param('goalId', uuid()) goalId: string,
    @Body() dto: UpdateGoalDto,
  ) {
    return this.details.updateGoal(auth.tenantId as string, auth.subject, clientId, goalId, dto);
  }

  // Voorkeuren -------------------------------------------------------------------------------

  @RequiresPermission(P.crmPreferencesRead)
  @Get(':clientId/preferences')
  listPreferences(@CurrentAuth() auth: AuthContext, @Param('clientId', uuid()) clientId: string) {
    return this.details.listPreferences(auth.tenantId as string, clientId);
  }

  @RequiresPermission(P.crmPreferencesWrite)
  @Put(':clientId/preferences/:key')
  setPreference(
    @CurrentAuth() auth: AuthContext,
    @Param('clientId', uuid()) clientId: string,
    @Param('key') key: string,
    @Body() dto: SetPreferenceDto,
  ) {
    return this.details.setPreference(
      auth.tenantId as string,
      auth.subject,
      clientId,
      prefKey(key),
      dto.value,
    );
  }

  @RequiresPermission(P.crmPreferencesWrite)
  @Delete(':clientId/preferences/:key')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  async removePreference(
    @CurrentAuth() auth: AuthContext,
    @Param('clientId', uuid()) clientId: string,
    @Param('key') key: string,
  ) {
    await this.details.removePreference(
      auth.tenantId as string,
      auth.subject,
      clientId,
      prefKey(key),
    );
  }

  // Coachnotities (nooit voor de klant) ------------------------------------------------------

  @RequiresPermission(P.crmNotesRead)
  @Get(':clientId/notes')
  listNotes(
    @CurrentAuth() auth: AuthContext,
    @Param('clientId', uuid()) clientId: string,
    @Query() q: IncludeArchivedQueryDto,
  ) {
    return this.details.listNotes(
      auth.tenantId as string,
      auth.subject,
      clientId,
      q.includeArchived,
    );
  }

  @RequiresPermission(P.crmNotesWrite)
  @Post(':clientId/notes')
  createNote(
    @CurrentAuth() auth: AuthContext,
    @Param('clientId', uuid()) clientId: string,
    @Body() dto: CreateNoteDto,
  ) {
    return this.details.createNote(auth.tenantId as string, auth.subject, clientId, dto.body);
  }

  @RequiresPermission(P.crmNotesWrite)
  @Patch(':clientId/notes/:noteId')
  updateNote(
    @CurrentAuth() auth: AuthContext,
    @Param('clientId', uuid()) clientId: string,
    @Param('noteId', uuid()) noteId: string,
    @Body() dto: UpdateNoteDto,
  ) {
    return this.details.updateNote(auth.tenantId as string, auth.subject, clientId, noteId, dto);
  }

  // Intakes ----------------------------------------------------------------------------------

  @RequiresPermission(P.crmIntakesRead)
  @Get(':clientId/intakes')
  listIntakes(@CurrentAuth() auth: AuthContext, @Param('clientId', uuid()) clientId: string) {
    return this.intakes.list(auth.tenantId as string, clientId, { self: false });
  }

  @RequiresPermission(P.crmIntakesWrite)
  @Post(':clientId/intakes')
  startIntake(
    @CurrentAuth() auth: AuthContext,
    @Param('clientId', uuid()) clientId: string,
    @Body() dto: StartIntakeDto,
  ) {
    return this.intakes.start(auth.tenantId as string, auth.subject, clientId, dto.formVersionId);
  }

  @RequiresPermission(P.crmIntakesRead)
  @Get(':clientId/intakes/:intakeId')
  getIntake(
    @CurrentAuth() auth: AuthContext,
    @Param('clientId', uuid()) clientId: string,
    @Param('intakeId', uuid()) intakeId: string,
  ) {
    return this.intakes.get(
      auth.tenantId as string,
      { id: auth.subject, self: false },
      clientId,
      intakeId,
    );
  }

  @RequiresPermission(P.crmIntakesWrite)
  @Put(':clientId/intakes/:intakeId/answers')
  saveAnswers(
    @CurrentAuth() auth: AuthContext,
    @Param('clientId', uuid()) clientId: string,
    @Param('intakeId', uuid()) intakeId: string,
    @Body() dto: SaveAnswersDto,
  ) {
    return this.intakes.saveAnswers(
      auth.tenantId as string,
      { id: auth.subject, self: false },
      clientId,
      intakeId,
      dto.answers,
    );
  }

  @RequiresPermission(P.crmIntakesWrite)
  @Post(':clientId/intakes/:intakeId/submit')
  @HttpCode(HttpStatus.OK)
  submitIntake(
    @CurrentAuth() auth: AuthContext,
    @Param('clientId', uuid()) clientId: string,
    @Param('intakeId', uuid()) intakeId: string,
  ) {
    return this.intakes.submit(
      auth.tenantId as string,
      { id: auth.subject, self: false },
      clientId,
      intakeId,
    );
  }

  @RequiresPermission(P.crmIntakesWrite)
  @Post(':clientId/intakes/:intakeId/complete')
  @HttpCode(HttpStatus.OK)
  completeIntake(
    @CurrentAuth() auth: AuthContext,
    @Param('clientId', uuid()) clientId: string,
    @Param('intakeId', uuid()) intakeId: string,
  ) {
    return this.intakes.complete(auth.tenantId as string, auth.subject, clientId, intakeId);
  }

  // Documenten -------------------------------------------------------------------------------

  @RequiresPermission(P.crmDocumentsRead)
  @Get(':clientId/documents')
  listDocuments(
    @CurrentAuth() auth: AuthContext,
    @Param('clientId', uuid()) clientId: string,
    @Query() q: IncludeArchivedQueryDto,
  ) {
    return this.documents.list(
      auth.tenantId as string,
      { id: auth.subject, self: false },
      clientId,
      q.includeArchived,
    );
  }

  @RequiresPermission(P.crmDocumentsWrite)
  @Post(':clientId/documents')
  createDocument(
    @CurrentAuth() auth: AuthContext,
    @Param('clientId', uuid()) clientId: string,
    @Body() dto: CreateDocumentDto,
  ) {
    return this.documents.create(auth.tenantId as string, auth.subject, clientId, dto);
  }

  @RequiresPermission(P.crmDocumentsWrite)
  @Post(':clientId/documents/:documentId/complete')
  @HttpCode(HttpStatus.OK)
  completeDocument(
    @CurrentAuth() auth: AuthContext,
    @Param('clientId', uuid()) clientId: string,
    @Param('documentId', uuid()) documentId: string,
  ) {
    return this.documents.complete(auth.tenantId as string, auth.subject, clientId, documentId);
  }

  @RequiresPermission(P.crmDocumentsWrite)
  @Patch(':clientId/documents/:documentId')
  updateDocument(
    @CurrentAuth() auth: AuthContext,
    @Param('clientId', uuid()) clientId: string,
    @Param('documentId', uuid()) documentId: string,
    @Body() dto: UpdateDocumentDto,
  ) {
    return this.documents.update(auth.tenantId as string, auth.subject, clientId, documentId, dto);
  }

  @RequiresPermission(P.crmDocumentsRead)
  @Post(':clientId/documents/:documentId/download-url')
  @HttpCode(HttpStatus.OK)
  downloadDocument(
    @CurrentAuth() auth: AuthContext,
    @Param('clientId', uuid()) clientId: string,
    @Param('documentId', uuid()) documentId: string,
    @Req() req: Req,
  ) {
    return this.documents.downloadUrl(
      auth.tenantId as string,
      { id: auth.subject, self: false },
      clientId,
      documentId,
      clientInfo(req).ip,
    );
  }

  // Toestemmingen ----------------------------------------------------------------------------

  @RequiresPermission(P.crmConsentsRead)
  @Get(':clientId/consents')
  listConsents(@CurrentAuth() auth: AuthContext, @Param('clientId', uuid()) clientId: string) {
    return this.consents.list(auth.tenantId as string, clientId);
  }

  @RequiresPermission(P.crmConsentsWrite)
  @Post(':clientId/consents')
  recordConsent(
    @CurrentAuth() auth: AuthContext,
    @Param('clientId', uuid()) clientId: string,
    @Body() dto: RecordConsentDto,
  ) {
    return this.consents.record(
      auth.tenantId as string,
      { id: auth.subject, source: 'trainer_recorded' },
      clientId,
      dto,
    );
  }

  @RequiresPermission(P.crmConsentsWrite)
  @Post(':clientId/consents/:consentId/withdraw')
  @HttpCode(HttpStatus.OK)
  withdrawConsent(
    @CurrentAuth() auth: AuthContext,
    @Param('clientId', uuid()) clientId: string,
    @Param('consentId', uuid()) consentId: string,
  ) {
    return this.consents.withdraw(
      auth.tenantId as string,
      { id: auth.subject, self: false },
      clientId,
      consentId,
    );
  }

  // Uitnodiging (D-068) ----------------------------------------------------------------------

  @RequiresPermission(P.crmClientsInvite)
  @Get(':clientId/invitations')
  listInvitations(@CurrentAuth() auth: AuthContext, @Param('clientId', uuid()) clientId: string) {
    return this.invitations.list(auth.tenantId as string, clientId);
  }

  @RequiresPermission(P.crmClientsInvite)
  @Idempotent()
  @Post(':clientId/invitations')
  @HttpCode(HttpStatus.CREATED)
  async invite(
    @CurrentAuth() auth: AuthContext,
    @Param('clientId', uuid()) clientId: string,
    @IdempotencyKey() idem: IdempotencyContext | undefined,
  ) {
    return (await this.invitations.invite(auth.tenantId as string, auth.subject, clientId, idem))
      .value;
  }

  @RequiresPermission(P.crmClientsInvite)
  @Post(':clientId/invitations/:invitationId/resend')
  @HttpCode(HttpStatus.CREATED)
  resend(
    @CurrentAuth() auth: AuthContext,
    @Param('clientId', uuid()) clientId: string,
    @Param('invitationId', uuid()) invitationId: string,
  ) {
    return this.invitations.resend(auth.tenantId as string, auth.subject, clientId, invitationId);
  }

  @RequiresPermission(P.crmClientsInvite)
  @Delete(':clientId/invitations/:invitationId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  async revoke(
    @CurrentAuth() auth: AuthContext,
    @Param('clientId', uuid()) clientId: string,
    @Param('invitationId', uuid()) invitationId: string,
  ) {
    await this.invitations.revoke(auth.tenantId as string, auth.subject, clientId, invitationId);
  }
}
