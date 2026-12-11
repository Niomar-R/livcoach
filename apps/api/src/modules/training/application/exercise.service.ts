import { Inject, Injectable } from '@nestjs/common';
import type { AppDatabase, TenantTransaction } from '@livcoach/database';
import {
  EQUIPMENT,
  EXERCISE_LIMITS,
  EXERCISE_MEDIA_LIMITS,
  EXERCISE_MUSCLE_ROLES,
  MUSCLE_GROUPS,
  isEquipment,
  isMuscleGroup,
  normalizeExerciseName,
  uuidv7,
} from '@livcoach/domain';
import {
  BadRequestApiException,
  ForbiddenApiException,
  NotFoundApiException,
  UnprocessableApiException,
} from '../../../common/api-exception.js';
import type { Page } from '../../../common/pagination.js';
import {
  type IdempotencyContext,
  IdempotencyService,
  type IdempotentResult,
} from '../../../infrastructure/idempotency.js';
import { APP_DATABASE } from '../../../infrastructure/tokens.js';
import { AuditService } from '../../audit/public/audit.service.js';
import { IdentityService } from '../../identity/application/identity.service.js';
import { type MediaView, MediaService } from './media.service.js';
import {
  InvalidAlternativeException,
  requireExercise,
  translateDbError,
  validationFailed,
} from './support.js';

export interface ExerciseView {
  id: string;
  name: string;
  instructions: string | null;
  status: 'active' | 'archived';
  archivedAt: string | null;
  scope: 'tenant' | 'platform';
  muscleGroups: { muscleGroup: string; role: string }[];
  equipment: string[];
  mediaCount: number;
  alternativesCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface AlternativeView {
  alternativeExerciseId: string;
  name: string;
  status: 'active' | 'archived';
  position: number;
  note: string | null;
}

export interface ExerciseDetailView extends ExerciseView {
  media: MediaView[];
  alternatives: AlternativeView[];
}

export interface MuscleGroupInput {
  muscleGroup: string;
  role?: string | undefined;
}

export interface ListExercisesQuery {
  q?: string | undefined;
  muscleGroup?: string | undefined;
  equipment?: string | undefined;
  status?: 'active' | 'archived' | 'all' | undefined;
  limit?: number | undefined;
  cursor?: string | undefined;
  includeTotal?: boolean | undefined;
}

type ExerciseRow = {
  id: string;
  tenantId: string | null;
  name: string;
  instructions: string | null;
  status: string;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

type ExerciseWhere = NonNullable<Parameters<TenantTransaction['exercise']['findMany']>[0]>['where'];

const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;

/** Cursor van de lijst: `(name_normalized, id)` in base64url (SAAS_ARCHITECTURE.md, Ontwerp P3.1, Conventies). */
const encodeCursor = (nameNormalized: string, id: string): string =>
  Buffer.from(JSON.stringify({ v: 1, n: nameNormalized, id }), 'utf8').toString('base64url');

function decodeCursor(cursor: string | undefined): { n: string; id: string } | undefined {
  if (cursor === undefined) return undefined;
  try {
    const p = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as {
      v?: unknown;
      n?: unknown;
      id?: unknown;
    };
    if (
      p.v === 1 &&
      typeof p.n === 'string' &&
      typeof p.id === 'string' &&
      /^[0-9a-f-]{36}$/iu.test(p.id)
    ) {
      return { n: p.n, id: p.id };
    }
  } catch {
    // valt door naar de fout hieronder
  }
  throw new BadRequestApiException('invalid_cursor', 'De cursor is ongeldig.');
}

function csv(value: string | undefined): string[] | undefined {
  if (value === undefined) return undefined;
  const parts = [
    ...new Set(
      value
        .split(',')
        .map((p) => p.trim())
        .filter((p) => p !== ''),
    ),
  ];
  return parts.length === 0 ? undefined : parts;
}

/** Controleert en normaliseert de naam (1 tot 120 tekens na trimmen). */
function cleanName(name: string): string {
  const trimmed = name.trim();
  if (trimmed === '' || trimmed.length > EXERCISE_LIMITS.nameMaxLength) {
    throw validationFailed(
      `De naam moet 1 tot ${EXERCISE_LIMITS.nameMaxLength.toString()} tekens lang zijn.`,
    );
  }
  return trimmed;
}

function cleanInstructions(value: string | null | undefined): string | null | undefined {
  if (value === undefined || value === null) return value;
  if (value.length > EXERCISE_LIMITS.instructionsMaxLength) {
    throw validationFailed(
      `De instructies zijn te lang (hoogstens ${EXERCISE_LIMITS.instructionsMaxLength.toString()} tekens).`,
    );
  }
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

function cleanMuscleGroups(input: MuscleGroupInput[]): { muscleGroup: string; role: string }[] {
  if (input.length > EXERCISE_LIMITS.maxMuscleGroups) {
    throw validationFailed(
      `Hoogstens ${EXERCISE_LIMITS.maxMuscleGroups.toString()} spiergroepen per oefening.`,
    );
  }
  const seen = new Set<string>();
  return input.map((m) => {
    if (!isMuscleGroup(m.muscleGroup)) {
      throw new UnprocessableApiException(
        'invalid_classification',
        `Onbekende spiergroep: ${m.muscleGroup.slice(0, 40)}.`,
      );
    }
    const role = m.role ?? 'primary';
    if (!(EXERCISE_MUSCLE_ROLES as readonly string[]).includes(role)) {
      throw validationFailed('De rol van een spiergroep is `primary` of `secondary`.');
    }
    if (seen.has(m.muscleGroup)) throw validationFailed('Een spiergroep komt dubbel voor.');
    seen.add(m.muscleGroup);
    return { muscleGroup: m.muscleGroup, role };
  });
}

function cleanEquipment(input: string[]): string[] {
  if (input.length > EXERCISE_LIMITS.maxEquipment) {
    throw validationFailed(
      `Hoogstens ${EXERCISE_LIMITS.maxEquipment.toString()} materialen per oefening.`,
    );
  }
  const seen = new Set<string>();
  for (const code of input) {
    if (!isEquipment(code)) {
      throw new UnprocessableApiException(
        'invalid_classification',
        `Onbekend materiaal: ${code.slice(0, 40)}.`,
      );
    }
    if (seen.has(code)) throw validationFailed('Een materiaal komt dubbel voor.');
    seen.add(code);
  }
  return input;
}

/**
 * Oefeningendatabase (P3.1, module Training): oefeningen met spiergroepen, materiaal, alternatieven en media. Elke
 * onderneming beheert alleen de eigen oefeningen; een platformrij (leeg `tenant_id`) is leesbaar maar nooit
 * schrijfbaar, ook al maakt P3 er geen (D-137). Een oefening wordt nooit verwijderd, alleen gearchiveerd; de naam is
 * uniek onder de actieve oefeningen (D-142). De databasetriggers zijn het vangnet voor tenantgelijkheid, de grens van 10
 * en het alleen-lezen van een gearchiveerde oefening; de service vertaalt hun melding naar een foutcode.
 */
@Injectable()
export class ExerciseService {
  constructor(
    @Inject(APP_DATABASE) private readonly db: AppDatabase,
    private readonly audit: AuditService,
    private readonly idempotency: IdempotencyService,
    private readonly identity: IdentityService,
    private readonly media: MediaService,
  ) {}

  async create(
    tenantId: string,
    actorId: string,
    input: {
      name: string;
      instructions?: string | undefined;
      muscleGroups?: MuscleGroupInput[] | undefined;
      equipment?: string[] | undefined;
    },
    idem: IdempotencyContext | undefined,
  ): Promise<IdempotentResult<ExerciseDetailView>> {
    for (const field of ['name', 'instructions', 'muscleGroups', 'equipment'] as const) {
      if (field !== 'instructions' && (input as Record<string, unknown>)[field] === null) {
        throw validationFailed(`Het veld ${field} mag niet leeg (null) zijn.`);
      }
    }
    const name = cleanName(input.name);
    const instructions = cleanInstructions(input.instructions) ?? null;
    const muscleGroups = cleanMuscleGroups(input.muscleGroups ?? []);
    const equipment = cleanEquipment(input.equipment ?? []);
    return this.idempotency
      .runInTenant(this.db, tenantId, actorId, idem, async (tx) => {
        if (!(await this.identity.isActiveStaff(tx, tenantId, actorId))) {
          throw new ForbiddenApiException('forbidden', 'Alleen personeel beheert oefeningen.');
        }
        const created = await tx.exercise.create({
          data: { id: uuidv7(), tenantId, name, instructions, createdBy: actorId },
        });
        await this.writeSets(tx, tenantId, created.id, muscleGroups, equipment);
        await this.audit.log(tx, tenantId, {
          actor: { type: 'user', id: actorId },
          action: 'training.exercise.created',
          target: { type: 'exercise', id: created.id },
          metadata: { muscleGroups: muscleGroups.length, equipment: equipment.length },
        });
        return this.detail(tx, tenantId, created.id);
      })
      .catch((error: unknown) => {
        throw translateDbError(error);
      });
  }

  list(tenantId: string, query: ListExercisesQuery): Promise<Page<ExerciseView>> {
    const limit = Math.min(Math.max(query.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);
    const cursor = decodeCursor(query.cursor);
    const q = query.q === undefined ? undefined : normalizeExerciseName(query.q);
    if (q !== undefined && q.length > EXERCISE_LIMITS.searchMaxLength) {
      throw validationFailed(
        `De zoektekst is te lang (hoogstens ${EXERCISE_LIMITS.searchMaxLength.toString()} tekens).`,
      );
    }
    const muscleGroups = csv(query.muscleGroup);
    const equipment = csv(query.equipment);
    for (const code of muscleGroups ?? []) {
      if (!isMuscleGroup(code)) {
        throw new UnprocessableApiException('invalid_classification', 'Onbekende spiergroep.');
      }
    }
    for (const code of equipment ?? []) {
      if (!isEquipment(code)) {
        throw new UnprocessableApiException('invalid_classification', 'Onbekend materiaal.');
      }
    }
    const status = query.status ?? 'active';
    return this.db.withTenant(tenantId, async (tx) => {
      // Het filter op spiergroep en materiaal loopt via de kindtabellen: binnen één parameter "een van", tussen
      // parameters "en". RLS begrenst alles tot de eigen onderneming (en platformrijen).
      const and: NonNullable<ExerciseWhere>[] = [
        { OR: [{ tenantId }, { tenantId: null }] },
        ...(status === 'all' ? [] : [{ status }]),
        ...(q ? [{ nameNormalized: { contains: q } }] : []),
        ...(muscleGroups
          ? [{ muscleGroups: { some: { muscleGroup: { in: muscleGroups } } } }]
          : []),
        ...(equipment ? [{ equipment: { some: { equipment: { in: equipment } } } }] : []),
      ];
      const rows = await tx.exercise.findMany({
        where: {
          AND: [
            ...and,
            ...(cursor
              ? [
                  {
                    OR: [
                      { nameNormalized: { gt: cursor.n } },
                      { nameNormalized: cursor.n, id: { gt: cursor.id } },
                    ],
                  },
                ]
              : []),
          ],
        },
        orderBy: [{ nameNormalized: 'asc' }, { id: 'asc' }],
        take: limit + 1,
      });
      const items = rows.slice(0, limit);
      const last = items.at(-1);
      const page: Page<ExerciseView> = {
        items: await this.views(tx, items),
        nextCursor: rows.length > limit && last ? encodeCursor(last.nameNormalized, last.id) : null,
      };
      if (query.includeTotal) page.total = await tx.exercise.count({ where: { AND: and } });
      return page;
    });
  }

  get(tenantId: string, exerciseId: string): Promise<ExerciseDetailView> {
    return this.db.withTenant(tenantId, (tx) => this.detail(tx, tenantId, exerciseId));
  }

  update(
    tenantId: string,
    actorId: string,
    exerciseId: string,
    input: {
      name?: string | undefined;
      instructions?: string | null | undefined;
      muscleGroups?: MuscleGroupInput[] | undefined;
      equipment?: string[] | undefined;
    },
  ): Promise<ExerciseDetailView> {
    if (
      input.name === undefined &&
      input.instructions === undefined &&
      input.muscleGroups === undefined &&
      input.equipment === undefined
    ) {
      throw validationFailed('Er is niets om te wijzigen.');
    }
    // `null` is alleen toegestaan voor `instructions` (wist ze); elders is het een ongeldige waarde (422).
    for (const field of ['name', 'muscleGroups', 'equipment'] as const) {
      if ((input as Record<string, unknown>)[field] === null) {
        throw validationFailed(`Het veld ${field} mag niet leeg (null) zijn.`);
      }
    }
    const name = input.name === undefined ? undefined : cleanName(input.name);
    const instructions = cleanInstructions(input.instructions);
    const muscleGroups =
      input.muscleGroups === undefined ? undefined : cleanMuscleGroups(input.muscleGroups);
    const equipment = input.equipment === undefined ? undefined : cleanEquipment(input.equipment);
    return this.db
      .withTenant(tenantId, async (tx) => {
        await requireExercise(tx, tenantId, exerciseId, { writable: true, lock: true });
        // Alleen als er iets verandert bumpt `updated_at`; de naam- en instructiecontrole zit in de database.
        if (name !== undefined || instructions !== undefined) {
          await tx.exercise.update({
            where: { tenantId_id: { tenantId, id: exerciseId } },
            data: {
              ...(name === undefined ? {} : { name }),
              ...(instructions === undefined ? {} : { instructions }),
            },
          });
        }
        if (muscleGroups !== undefined || equipment !== undefined) {
          await this.writeSets(tx, tenantId, exerciseId, muscleGroups, equipment, true);
        }
        await this.audit.log(tx, tenantId, {
          actor: { type: 'user', id: actorId },
          action: 'training.exercise.updated',
          target: { type: 'exercise', id: exerciseId },
          metadata: {
            fields: [
              ...(name === undefined ? [] : ['name']),
              ...(instructions === undefined ? [] : ['instructions']),
              ...(muscleGroups === undefined ? [] : ['muscleGroups']),
              ...(equipment === undefined ? [] : ['equipment']),
            ],
          },
        });
        return this.detail(tx, tenantId, exerciseId);
      })
      .catch((error: unknown) => {
        throw translateDbError(error);
      });
  }

  /** Archiveert; een al gearchiveerde oefening geeft 200 zonder wijziging en zonder tweede auditregel. */
  archive(tenantId: string, actorId: string, exerciseId: string): Promise<ExerciseDetailView> {
    return this.setStatus(tenantId, actorId, exerciseId, 'archived');
  }

  /** Zet terug; 409 `exercise_name_taken` als de naam intussen bezet is. */
  restore(tenantId: string, actorId: string, exerciseId: string): Promise<ExerciseDetailView> {
    return this.setStatus(tenantId, actorId, exerciseId, 'active');
  }

  private setStatus(
    tenantId: string,
    actorId: string,
    exerciseId: string,
    target: 'active' | 'archived',
  ): Promise<ExerciseDetailView> {
    return this.db
      .withTenant(tenantId, async (tx) => {
        const exercise = await requireExercise(tx, tenantId, exerciseId, { lock: true });
        // Een platformrij is voor een onderneming alleen-lezen: een schrijfactie is voor haar een onbekende oefening.
        if (exercise.tenantId === null) throw new NotFoundApiException();
        if (exercise.status !== target) {
          await tx.exercise.update({
            where: { tenantId_id: { tenantId, id: exerciseId } },
            data: { status: target },
          });
          await this.audit.log(tx, tenantId, {
            actor: { type: 'user', id: actorId },
            action:
              target === 'archived' ? 'training.exercise.archived' : 'training.exercise.restored',
            target: { type: 'exercise', id: exerciseId },
          });
        }
        return this.detail(tx, tenantId, exerciseId);
      })
      .catch((error: unknown) => {
        throw translateDbError(error);
      });
  }

  // Alternatieven (D-138, D-141) -----------------------------------------------------------------

  alternatives(tenantId: string, exerciseId: string): Promise<{ items: AlternativeView[] }> {
    return this.db.withTenant(tenantId, async (tx) => {
      await requireExercise(tx, tenantId, exerciseId);
      return { items: await this.alternativeViews(tx, exerciseId) };
    });
  }

  /** Vervangt de lijst. Elk alternatief is een actieve oefening van dezelfde onderneming, niet de oefening zelf. */
  replaceAlternatives(
    tenantId: string,
    actorId: string,
    exerciseId: string,
    items: { alternativeExerciseId: string; note?: string | null | undefined }[],
  ): Promise<{ items: AlternativeView[] }> {
    if (items.length > EXERCISE_LIMITS.maxAlternatives) {
      throw new InvalidAlternativeException(
        `Hoogstens ${EXERCISE_LIMITS.maxAlternatives.toString()} alternatieven per oefening.`,
      );
    }
    const ids = items.map((i) => i.alternativeExerciseId);
    if (new Set(ids).size !== ids.length) {
      throw new InvalidAlternativeException('Een alternatief komt dubbel voor.');
    }
    if (ids.includes(exerciseId)) {
      throw new InvalidAlternativeException('Een oefening kan niet haar eigen alternatief zijn.');
    }
    const notes = items.map((i) => {
      const note = i.note === undefined || i.note === null ? null : i.note.trim();
      if (note !== null && note.length > EXERCISE_LIMITS.alternativeNoteMaxLength) {
        throw validationFailed(
          `Een notitie is hoogstens ${EXERCISE_LIMITS.alternativeNoteMaxLength.toString()} tekens.`,
        );
      }
      return note === '' ? null : note;
    });
    return this.db
      .withTenant(tenantId, async (tx) => {
        await requireExercise(tx, tenantId, exerciseId, { writable: true, lock: true });
        if (ids.length > 0) {
          // Eigen onderneming en actief; een onbekend of vreemd id geeft hetzelfde antwoord (geen lek).
          const found = await tx.exercise.count({
            where: { id: { in: ids }, tenantId, status: 'active' },
          });
          if (found !== ids.length) {
            throw new InvalidAlternativeException('Een alternatief is onbekend of gearchiveerd.');
          }
        }
        await tx.exerciseAlternative.deleteMany({ where: { exerciseId, tenantId } });
        if (ids.length > 0) {
          await tx.exerciseAlternative.createMany({
            data: ids.map((alternativeExerciseId, position) => ({
              id: uuidv7(),
              tenantId,
              exerciseId,
              alternativeExerciseId,
              position,
              note: notes[position] ?? null,
              createdBy: actorId,
            })),
          });
        }
        await this.audit.log(tx, tenantId, {
          actor: { type: 'user', id: actorId },
          action: 'training.exercise_alternatives.replaced',
          target: { type: 'exercise', id: exerciseId },
          metadata: { count: ids.length },
        });
        return { items: await this.alternativeViews(tx, exerciseId) };
      })
      .catch((error: unknown) => {
        throw translateDbError(error);
      });
  }

  // Delen ---------------------------------------------------------------------------------------

  private async writeSets(
    tx: TenantTransaction,
    tenantId: string,
    exerciseId: string,
    muscleGroups: { muscleGroup: string; role: string }[] | undefined,
    equipment: string[] | undefined,
    replace = false,
  ): Promise<void> {
    if (muscleGroups !== undefined) {
      if (replace) await tx.exerciseMuscleGroup.deleteMany({ where: { exerciseId, tenantId } });
      if (muscleGroups.length > 0) {
        await tx.exerciseMuscleGroup.createMany({
          data: muscleGroups.map((m) => ({ id: uuidv7(), tenantId, exerciseId, ...m })),
        });
      }
    }
    if (equipment !== undefined) {
      if (replace) await tx.exerciseEquipment.deleteMany({ where: { exerciseId, tenantId } });
      if (equipment.length > 0) {
        await tx.exerciseEquipment.createMany({
          data: equipment.map((code) => ({ id: uuidv7(), tenantId, exerciseId, equipment: code })),
        });
      }
    }
  }

  private async alternativeViews(
    tx: TenantTransaction,
    exerciseId: string,
  ): Promise<AlternativeView[]> {
    const rows = await tx.exerciseAlternative.findMany({
      where: { exerciseId },
      orderBy: [{ position: 'asc' }, { id: 'asc' }],
    });
    const targets = await tx.exercise.findMany({
      where: { id: { in: rows.map((r) => r.alternativeExerciseId) } },
      select: { id: true, name: true, status: true },
    });
    const byId = new Map(targets.map((t) => [t.id, t]));
    return rows.map((r) => ({
      alternativeExerciseId: r.alternativeExerciseId,
      name: byId.get(r.alternativeExerciseId)?.name ?? '',
      status: (byId.get(r.alternativeExerciseId)?.status ?? 'archived') as 'active' | 'archived',
      position: r.position,
      note: r.note,
    }));
  }

  /** Lijstweergave voor een reeks oefeningen: spiergroepen, materiaal en tellingen in vaste, weinige queries. */
  private async views(tx: TenantTransaction, rows: ExerciseRow[]): Promise<ExerciseView[]> {
    const ids = rows.map((r) => r.id);
    if (ids.length === 0) return [];
    const [groups, equipment, media, alternatives] = await Promise.all([
      tx.exerciseMuscleGroup.findMany({
        where: { exerciseId: { in: ids } },
        orderBy: [{ role: 'asc' }, { muscleGroup: 'asc' }],
      }),
      tx.exerciseEquipment.findMany({
        where: { exerciseId: { in: ids } },
        orderBy: { equipment: 'asc' },
      }),
      tx.exerciseMedia.groupBy({
        by: ['exerciseId'],
        where: { exerciseId: { in: ids } },
        _count: { _all: true },
      }),
      tx.exerciseAlternative.groupBy({
        by: ['exerciseId'],
        where: { exerciseId: { in: ids } },
        _count: { _all: true },
      }),
    ]);
    const mediaCount = new Map(media.map((m) => [m.exerciseId, m._count._all]));
    const altCount = new Map(alternatives.map((m) => [m.exerciseId, m._count._all]));
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      instructions: r.instructions,
      status: r.status as 'active' | 'archived',
      archivedAt: r.archivedAt ? r.archivedAt.toISOString() : null,
      scope: r.tenantId === null ? 'platform' : 'tenant',
      muscleGroups: groups
        .filter((g) => g.exerciseId === r.id)
        .map((g) => ({ muscleGroup: g.muscleGroup, role: g.role })),
      equipment: equipment.filter((e) => e.exerciseId === r.id).map((e) => e.equipment),
      mediaCount: mediaCount.get(r.id) ?? 0,
      alternativesCount: altCount.get(r.id) ?? 0,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    }));
  }

  private async detail(
    tx: TenantTransaction,
    tenantId: string,
    exerciseId: string,
  ): Promise<ExerciseDetailView> {
    const exercise = await requireExercise(tx, tenantId, exerciseId);
    const [view] = await this.views(tx, [exercise]);
    if (!view) throw new Error('oefening zonder weergave');
    return {
      ...view,
      media: await this.media.viewsOf(tx, tenantId, exerciseId),
      alternatives: await this.alternativeViews(tx, exerciseId),
    };
  }

  /** Voor de classificatie-endpoint: de vaste lijsten en grenzen (D-139, D-140). */
  classification() {
    return {
      muscleGroups: [...MUSCLE_GROUPS],
      muscleRoles: [...EXERCISE_MUSCLE_ROLES],
      equipment: [...EQUIPMENT],
      media: {
        image: {
          contentTypes: [...EXERCISE_MEDIA_LIMITS.image.mimeTypes],
          maxBytes: EXERCISE_MEDIA_LIMITS.image.maxBytes,
        },
        video: {
          contentTypes: [...EXERCISE_MEDIA_LIMITS.video.mimeTypes],
          maxBytes: EXERCISE_MEDIA_LIMITS.video.maxBytes,
        },
        maxPerExercise: EXERCISE_MEDIA_LIMITS.maxPerExercise,
        captionMaxLength: EXERCISE_LIMITS.mediaCaptionMaxLength,
      },
      limits: {
        nameMaxLength: EXERCISE_LIMITS.nameMaxLength,
        instructionsMaxLength: EXERCISE_LIMITS.instructionsMaxLength,
        maxMuscleGroups: EXERCISE_LIMITS.maxMuscleGroups,
        maxEquipment: EXERCISE_LIMITS.maxEquipment,
        maxAlternatives: EXERCISE_LIMITS.maxAlternatives,
        alternativeNoteMaxLength: EXERCISE_LIMITS.alternativeNoteMaxLength,
      },
    };
  }
}
