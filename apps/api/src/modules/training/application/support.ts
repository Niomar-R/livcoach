import type { TenantTransaction } from '@livcoach/database';
import {
  ConflictApiException,
  NotFoundApiException,
  UnprocessableApiException,
} from '../../../common/api-exception.js';

/** Eén bron voor de foutcodes van de oefeningendatabase (SAAS_ARCHITECTURE.md, Ontwerp P3.1, Fouten). */
export class ExerciseNameTakenException extends ConflictApiException {
  constructor() {
    super(
      'exercise_name_taken',
      'Er bestaat al een actieve oefening met deze naam (hoofdletters en extra spaties tellen niet mee).',
    );
  }
}

export class ExerciseArchivedException extends ConflictApiException {
  constructor() {
    super(
      'exercise_archived',
      'Een gearchiveerde oefening is alleen-lezen. Zet de oefening eerst terug.',
    );
  }
}

export class InvalidAlternativeException extends UnprocessableApiException {
  constructor(message = 'Dit alternatief is niet toegestaan.') {
    super('invalid_alternative', message);
  }
}

export class MediaLimitReachedException extends UnprocessableApiException {
  constructor() {
    super('media_limit_reached', 'Een oefening heeft hoogstens 10 mediabestanden.');
  }
}

export const validationFailed = (message: string) =>
  new UnprocessableApiException('validation_failed', message);

/** Tekst van een databasefout inclusief de oorzaakketen (Prisma verpakt de foutmelding van PostgreSQL). */
function errorText(error: unknown, depth = 0): string {
  if (depth > 4 || error === null || error === undefined) return '';
  if (typeof error === 'string') return error;
  if (typeof error !== 'object') return '';
  const e = error as { message?: unknown; code?: unknown; meta?: unknown; cause?: unknown };
  return [
    typeof e.code === 'string' ? e.code : '',
    typeof e.message === 'string' ? e.message : '',
    e.meta ? JSON.stringify(e.meta) : '',
    errorText(e.cause, depth + 1),
  ].join(' ');
}

/**
 * Vertaalt een overtreding van de databasebewaking naar de API-foutcode, zodat gelijktijdige aanvragen niet tot een 500
 * leiden (DATABASE_DESIGN.md §19). Andere fouten gaan ongewijzigd door.
 */
export function translateDbError(error: unknown): unknown {
  if (error instanceof ConflictApiException || error instanceof UnprocessableApiException) {
    return error;
  }
  const text = errorText(error);
  if (text.includes('exercises_active_name')) return new ExerciseNameTakenException();
  if (text.includes('exercise_archived')) return new ExerciseArchivedException();
  if (text.includes('alternatives_limit') || text.includes('invalid_alternative')) {
    return new InvalidAlternativeException();
  }
  if (text.includes('media_limit')) return new MediaLimitReachedException();
  return error;
}

/** Geeft de oefening terug of 404; platformrijen (leeg `tenant_id`) zijn leesbaar, nooit schrijfbaar. */
export async function requireExercise(
  tx: TenantTransaction,
  tenantId: string,
  exerciseId: string,
  opts: { writable?: boolean; lock?: boolean } = {},
) {
  if (opts.lock) {
    // Serialiseert schrijvers per oefening (media, alternatieven, archiveren): de teldrempels zijn dan betrouwbaar.
    await tx.$queryRaw`SELECT id FROM exercises WHERE id = ${exerciseId}::uuid AND tenant_id = ${tenantId}::uuid FOR NO KEY UPDATE`;
  }
  const exercise = await tx.exercise.findFirst({
    where: { id: exerciseId, OR: [{ tenantId }, { tenantId: null }] },
  });
  if (!exercise) throw new NotFoundApiException();
  if (opts.writable) {
    // Een platformrij is voor een onderneming alleen-lezen (D-065, TR-17).
    if (exercise.tenantId === null) throw new NotFoundApiException();
    if (exercise.status !== 'active') throw new ExerciseArchivedException();
  }
  return exercise;
}
