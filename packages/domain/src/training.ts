/**
 * Vaste lijsten en regels van de module Training, oefeningendatabase (P3.1, D-139). De database dwingt alleen het
 * formaat af (`EXERCISE_CODE_PATTERN`); de toegestane waarden staan hier, zodat een uitbreiding geen migratie vraagt.
 * Het zijn Engelse codes: web en native apps tonen zelf een vertaling.
 */
export const MUSCLE_GROUPS = [
  'chest',
  'upper_back',
  'lats',
  'lower_back',
  'traps',
  'front_delts',
  'side_delts',
  'rear_delts',
  'biceps',
  'triceps',
  'forearms',
  'abs',
  'obliques',
  'glutes',
  'quadriceps',
  'hamstrings',
  'adductors',
  'abductors',
  'calves',
  'hip_flexors',
  'neck',
  'full_body',
  'cardio',
] as const;
export type MuscleGroup = (typeof MUSCLE_GROUPS)[number];

export const EXERCISE_MUSCLE_ROLES = ['primary', 'secondary'] as const;
export type ExerciseMuscleRole = (typeof EXERCISE_MUSCLE_ROLES)[number];

export const EQUIPMENT = [
  'barbell',
  'dumbbell',
  'kettlebell',
  'machine',
  'cable',
  'smith_machine',
  'bodyweight',
  'resistance_band',
  'bench',
  'pull_up_bar',
  'trx',
  'medicine_ball',
  'stability_ball',
  'foam_roller',
  'cardio_machine',
  'ez_bar',
  'plate',
  'box',
  'rope',
  'other',
] as const;
export type Equipment = (typeof EQUIPMENT)[number];

/** Formaat van een code in de database (CHECK op `muscle_group` en `equipment`). */
export const EXERCISE_CODE_PATTERN = /^[a-z][a-z0-9_]{0,39}$/u;

export function isMuscleGroup(value: unknown): value is MuscleGroup {
  return typeof value === 'string' && (MUSCLE_GROUPS as readonly string[]).includes(value);
}

export function isEquipment(value: unknown): value is Equipment {
  return typeof value === 'string' && (EQUIPMENT as readonly string[]).includes(value);
}

/** Grenzen van een oefening (DATABASE_DESIGN.md §19.1). */
export const EXERCISE_LIMITS = {
  nameMaxLength: 120,
  instructionsMaxLength: 10_000,
  maxMuscleGroups: 12,
  maxEquipment: 12,
  maxAlternatives: 10,
  alternativeNoteMaxLength: 200,
  mediaCaptionMaxLength: 200,
  searchMaxLength: 100,
} as const;

/**
 * Genormaliseerde naam voor de uniciteitsregel (D-142): ASCII-witruimte (spatie, tab, regeleinde) aan de randen weg,
 * binnenin tot één spatie, kleine letters (Unicode). Gelijk aan wat de databasetrigger `exercises_guard` zet
 * (ICU-collatie, dus onafhankelijk van de locale van de database); de database is leidend, dit is voor zoeken
 * en cursors in de API.
 */
export function normalizeExerciseName(name: string): string {
  return name
    .replace(/^[ \t\r\n\f\v]+|[ \t\r\n\f\v]+$/gu, '')
    .replace(/[ \t\r\n\f\v]+/gu, ' ')
    .toLowerCase();
}
