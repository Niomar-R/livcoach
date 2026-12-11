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
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import {
  type IdempotencyContext,
  Idempotent,
  IdempotencyKey,
} from '../../../infrastructure/idempotency.js';
import { RequiresModule, RequiresPermission } from '../../access-control/public/declarations.js';
import { PERMISSIONS as P } from '../../access-control/public/permissions.js';
import { type AuthContext, CurrentAuth } from '../../identity/public/auth-context.js';
import { ExerciseService } from '../application/exercise.service.js';
import { MediaService } from '../application/media.service.js';
import {
  CreateExerciseDto,
  ListExercisesQueryDto,
  RegisterMediaDto,
  ReplaceAlternativesDto,
  UpdateExerciseDto,
  UpdateMediaDto,
} from './dto.js';

const uuid = () => new ParseUUIDPipe();

/**
 * Oefeningendatabase (P3.1, module Training), alleen voor personeel: `training.exercises.read|write`. De onderneming
 * komt uit de sessie; een oefening, mediaregel of bestand van een andere onderneming is 404. Een gearchiveerde
 * oefening is alleen-lezen (409 `exercise_archived`). Er is geen klant- en geen platformroute (D-137, D-138).
 */
@ApiTags('training')
@ApiBearerAuth()
@ApiCookieAuth()
@RequiresModule('training')
@Controller('training')
export class ExercisesController {
  constructor(
    private readonly exercises: ExerciseService,
    private readonly media: MediaService,
  ) {}

  @RequiresPermission(P.trainingExercisesRead)
  @Get('classification')
  @ApiOperation({
    summary:
      'Toegestane codes voor spiergroep en materiaal, mediagrenzen en het maximum aantal alternatieven.',
  })
  classification() {
    return this.exercises.classification();
  }

  @RequiresPermission(P.trainingExercisesRead)
  @Get('exercises')
  @ApiOperation({
    summary: 'Lijst met oefeningen (naam oplopend), met zoek- en filteropties en cursorpaginering.',
  })
  list(@CurrentAuth() auth: AuthContext, @Query() query: ListExercisesQueryDto) {
    return this.exercises.list(auth.tenantId as string, query);
  }

  @RequiresPermission(P.trainingExercisesWrite)
  @Idempotent()
  @Post('exercises')
  @HttpCode(HttpStatus.CREATED)
  @ApiCreatedResponse({
    description: 'De nieuwe oefening. 409 `exercise_name_taken` bij een bezette naam.',
  })
  async create(
    @CurrentAuth() auth: AuthContext,
    @Body() dto: CreateExerciseDto,
    @IdempotencyKey() idem: IdempotencyContext | undefined,
  ) {
    return (await this.exercises.create(auth.tenantId as string, auth.subject, dto, idem)).value;
  }

  @RequiresPermission(P.trainingExercisesRead)
  @Get('exercises/:exerciseId')
  @ApiOperation({
    summary: 'Detail met media en alternatieven; ook gearchiveerde oefeningen zijn leesbaar.',
  })
  get(@CurrentAuth() auth: AuthContext, @Param('exerciseId', uuid()) exerciseId: string) {
    return this.exercises.get(auth.tenantId as string, exerciseId);
  }

  @RequiresPermission(P.trainingExercisesWrite)
  @Patch('exercises/:exerciseId')
  @ApiOperation({
    summary:
      'Wijzigt naam, instructies (`null` wist), spiergroepen en materiaal (aanwezig betekent: vervang de hele set).',
  })
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('exerciseId', uuid()) exerciseId: string,
    @Body() dto: UpdateExerciseDto,
  ) {
    return this.exercises.update(auth.tenantId as string, auth.subject, exerciseId, dto);
  }

  @RequiresPermission(P.trainingExercisesWrite)
  @Post('exercises/:exerciseId/archive')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Archiveert (nooit verwijderen). Al gearchiveerd: 200 zonder wijziging.',
  })
  archive(@CurrentAuth() auth: AuthContext, @Param('exerciseId', uuid()) exerciseId: string) {
    return this.exercises.archive(auth.tenantId as string, auth.subject, exerciseId);
  }

  @RequiresPermission(P.trainingExercisesWrite)
  @Post('exercises/:exerciseId/restore')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Zet terug naar actief. 409 `exercise_name_taken` als de naam intussen bezet is.',
  })
  restore(@CurrentAuth() auth: AuthContext, @Param('exerciseId', uuid()) exerciseId: string) {
    return this.exercises.restore(auth.tenantId as string, auth.subject, exerciseId);
  }

  // Alternatieven ---------------------------------------------------------------------------------

  @RequiresPermission(P.trainingExercisesRead)
  @Get('exercises/:exerciseId/alternatives')
  @ApiOperation({ summary: 'De vastgelegde alternatieven in volgorde (gericht, D-141).' })
  alternatives(@CurrentAuth() auth: AuthContext, @Param('exerciseId', uuid()) exerciseId: string) {
    return this.exercises.alternatives(auth.tenantId as string, exerciseId);
  }

  @RequiresPermission(P.trainingExercisesWrite)
  @Put('exercises/:exerciseId/alternatives')
  @ApiOperation({
    summary:
      'Vervangt de lijst (hoogstens 10). Een alternatief is een actieve oefening van dezelfde onderneming, niet de oefening zelf, en komt niet dubbel voor (422 `invalid_alternative`).',
  })
  replaceAlternatives(
    @CurrentAuth() auth: AuthContext,
    @Param('exerciseId', uuid()) exerciseId: string,
    @Body() dto: ReplaceAlternativesDto,
  ) {
    return this.exercises.replaceAlternatives(
      auth.tenantId as string,
      auth.subject,
      exerciseId,
      dto.items,
    );
  }

  // Media -----------------------------------------------------------------------------------------

  @RequiresPermission(P.trainingExercisesWrite)
  @Idempotent()
  @Post('exercises/:exerciseId/media')
  @HttpCode(HttpStatus.CREATED)
  @ApiCreatedResponse({
    description:
      'De mediaregel en de ondertekende upload-URL (zelfde vorm als `POST /files/uploads`). PNG, JPEG, WebP tot 10 MiB; MP4 tot 100 MiB; hoogstens 10 per oefening.',
  })
  async registerMedia(
    @CurrentAuth() auth: AuthContext,
    @Param('exerciseId', uuid()) exerciseId: string,
    @Body() dto: RegisterMediaDto,
    @IdempotencyKey() idem: IdempotencyContext | undefined,
  ) {
    return (await this.media.register(auth.tenantId as string, auth.subject, exerciseId, dto, idem))
      .value;
  }

  @RequiresPermission(P.trainingExercisesWrite)
  @Post('exercises/:exerciseId/media/:mediaId/complete')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    description: 'De media; de worker scant het bestand (ClamAV) voordat het `available` wordt.',
  })
  completeMedia(
    @CurrentAuth() auth: AuthContext,
    @Param('exerciseId', uuid()) exerciseId: string,
    @Param('mediaId', uuid()) mediaId: string,
  ) {
    return this.media.complete(auth.tenantId as string, auth.subject, exerciseId, mediaId);
  }

  @RequiresPermission(P.trainingExercisesWrite)
  @Patch('exercises/:exerciseId/media/:mediaId')
  @ApiOperation({ summary: 'Wijzigt onderschrift en positie van een mediaregel.' })
  updateMedia(
    @CurrentAuth() auth: AuthContext,
    @Param('exerciseId', uuid()) exerciseId: string,
    @Param('mediaId', uuid()) mediaId: string,
    @Body() dto: UpdateMediaDto,
  ) {
    return this.media.update(auth.tenantId as string, exerciseId, mediaId, dto);
  }

  @RequiresPermission(P.trainingExercisesWrite)
  @Delete('exercises/:exerciseId/media/:mediaId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'De mediaregel is weg; Files ruimt het bestand op.' })
  async removeMedia(
    @CurrentAuth() auth: AuthContext,
    @Param('exerciseId', uuid()) exerciseId: string,
    @Param('mediaId', uuid()) mediaId: string,
  ): Promise<void> {
    await this.media.remove(auth.tenantId as string, auth.subject, exerciseId, mediaId);
  }

  @RequiresPermission(P.trainingExercisesRead)
  @Post('exercises/:exerciseId/media/:mediaId/download-url')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    description:
      'Ondertekende URL van minuten; 409 `file_not_available` zolang het bestand niet `available` is. De URL wordt niet gelogd.',
  })
  downloadUrl(
    @CurrentAuth() auth: AuthContext,
    @Param('exerciseId', uuid()) exerciseId: string,
    @Param('mediaId', uuid()) mediaId: string,
  ) {
    return this.media.downloadUrl(auth.tenantId as string, auth.subject, exerciseId, mediaId);
  }
}
