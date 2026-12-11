import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { FilesModule } from '../files/files.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { ExercisesController } from './api/exercises.controller.js';
import { ExerciseService } from './application/exercise.service.js';
import { MediaService } from './application/media.service.js';

/**
 * Module Training, oefeningendatabase (P3.1, D-137 t/m D-142): eigenaar van `exercises`, `exercise_muscle_groups`,
 * `exercise_equipment`, `exercise_alternatives` en `exercise_media`. Hangt af van Files (`FileService`, mediabestanden)
 * en Identity (`isActiveStaff`) via hun publieke interface en raakt `file_assets` niet rechtstreeks aan. De
 * schemaplanning (P3.2) en registraties (P3.3) volgen later, ook in deze module.
 */
@Module({
  imports: [AuditModule, FilesModule, IdentityModule],
  controllers: [ExercisesController],
  providers: [ExerciseService, MediaService],
})
export class TrainingModule {}
