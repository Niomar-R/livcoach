import { Inject, Injectable } from '@nestjs/common';
import type { AppDatabase, TenantTransaction } from '@livcoach/database';
import type { IntakeAnswerType } from '@livcoach/domain';
import {
  ConflictApiException,
  NotFoundApiException,
  UnprocessableApiException,
} from '../../../common/api-exception.js';
import { APP_DATABASE } from '../../../infrastructure/tokens.js';
import { AuditService } from '../../audit/public/audit.service.js';
import { type ClientRow, iso, isoOrNull, requireClient } from './support.js';

export interface QuestionInput {
  questionKey: string;
  questionText: string;
  helpText?: string | undefined;
  answerType: IntakeAnswerType;
  options?: string[] | undefined;
  required?: boolean | undefined;
}

export interface QuestionView {
  questionKey: string;
  questionText: string;
  helpText: string | null;
  answerType: string;
  options: string[];
  required: boolean;
  position: number;
}

export interface FormVersionView {
  id: string;
  versionNo: number;
  status: string;
  publishedAt: string | null;
  questions: QuestionView[];
}

export interface FormView {
  id: string;
  name: string;
  description: string | null;
  archivedAt: string | null;
  createdAt: string;
  versions: FormVersionView[];
}

export interface AnswerView {
  questionKey: string;
  questionText: string;
  answerType: string;
  value: string | string[];
}

export interface IntakeView {
  id: string;
  clientId: string;
  formVersionId: string;
  status: string;
  submittedAt: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

export interface IntakeDetailView extends IntakeView {
  questions: QuestionView[];
  answers: AnswerView[];
}

export type AnswerValue = string | number | boolean | string[];

const toQuestionView = (q: {
  questionKey: string;
  questionText: string;
  helpText: string | null;
  answerType: string;
  options: string[];
  required: boolean;
  position: number;
}): QuestionView => ({
  questionKey: q.questionKey,
  questionText: q.questionText,
  helpText: q.helpText,
  answerType: q.answerType,
  options: q.options,
  required: q.required,
  position: q.position,
});

const toIntakeView = (i: {
  id: string;
  clientId: string;
  formVersionId: string;
  status: string;
  submittedAt: Date | null;
  reviewedAt: Date | null;
  createdAt: Date;
}): IntakeView => ({
  id: i.id,
  clientId: i.clientId,
  formVersionId: i.formVersionId,
  status: i.status,
  submittedAt: isoOrNull(i.submittedAt),
  reviewedAt: isoOrNull(i.reviewedAt),
  createdAt: iso(i.createdAt),
});

const invalid = (key: string, why: string) =>
  new UnprocessableApiException('invalid_answer', `Antwoord op '${key}' is ongeldig: ${why}.`);

/** Zet een antwoord om naar de opslagvorm en controleert het tegen de vraag. */
export function normalizeAnswer(
  q: { questionKey: string; answerType: string; options: string[] },
  value: unknown,
): { answer: string | null; choices: string[] } {
  const key = q.questionKey;
  switch (q.answerType) {
    case 'text':
    case 'long_text': {
      if (typeof value !== 'string' || value.trim() === '') throw invalid(key, 'tekst verwacht');
      const max = q.answerType === 'text' ? 500 : 8000;
      if (value.length > max) throw invalid(key, 'te lang');
      return { answer: value.trim(), choices: [] };
    }
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value))
        throw invalid(key, 'getal verwacht');
      return { answer: String(value), choices: [] };
    }
    case 'boolean': {
      if (typeof value !== 'boolean') throw invalid(key, 'ja of nee verwacht');
      return { answer: value ? 'true' : 'false', choices: [] };
    }
    case 'date': {
      if (
        typeof value !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/u.test(value) ||
        Number.isNaN(Date.parse(`${value}T00:00:00Z`))
      ) {
        throw invalid(key, 'datum (JJJJ-MM-DD) verwacht');
      }
      return { answer: value, choices: [] };
    }
    case 'single_choice': {
      if (typeof value !== 'string' || !q.options.includes(value))
        throw invalid(key, 'onbekende optie');
      return { answer: value, choices: [] };
    }
    case 'multi_choice': {
      if (
        !Array.isArray(value) ||
        value.length === 0 ||
        value.length > 50 ||
        !value.every((v) => typeof v === 'string' && q.options.includes(v)) ||
        new Set(value).size !== value.length
      ) {
        throw invalid(key, 'één of meer bekende opties verwacht');
      }
      return { answer: null, choices: value as string[] };
    }
    default:
      throw invalid(key, 'onbekend antwoordtype');
  }
}

/**
 * Intakesjablonen (formulier -> onveranderlijke versies -> vragen) en intakes van klanten. Een ingediende
 * intake wijzigt niet meer (database-trigger); een herintake is een nieuwe rij (IN-03). De vraagtekst wordt
 * bij het antwoord meegeschreven, zodat een later formulier oude antwoorden leesbaar laat.
 */
@Injectable()
export class IntakeService {
  constructor(
    @Inject(APP_DATABASE) private readonly db: AppDatabase,
    private readonly audit: AuditService,
  ) {}

  // Sjablonen --------------------------------------------------------------------------------

  private async loadForm(
    tx: TenantTransaction,
    tenantId: string,
    formId: string,
  ): Promise<FormView> {
    const form = await tx.intakeForm.findFirst({ where: { id: formId, tenantId } });
    if (!form) throw new NotFoundApiException();
    const versions = await tx.intakeFormVersion.findMany({
      where: { tenantId, formId },
      orderBy: { versionNo: 'asc' },
    });
    const questions = await tx.intakeQuestion.findMany({
      where: { tenantId, formVersionId: { in: versions.map((v) => v.id) } },
      orderBy: { position: 'asc' },
    });
    return {
      id: form.id,
      name: form.name,
      description: form.description,
      archivedAt: isoOrNull(form.archivedAt),
      createdAt: iso(form.createdAt),
      versions: versions.map((v) => ({
        id: v.id,
        versionNo: v.versionNo,
        status: v.status,
        publishedAt: isoOrNull(v.publishedAt),
        questions: questions.filter((q) => q.formVersionId === v.id).map(toQuestionView),
      })),
    };
  }

  listForms(tenantId: string, includeArchived: boolean): Promise<Omit<FormView, 'versions'>[]> {
    return this.db.withTenant(tenantId, async (tx) => {
      const rows = await tx.intakeForm.findMany({
        where: { tenantId, ...(includeArchived ? {} : { archivedAt: null }) },
        orderBy: { id: 'desc' },
        take: 200,
      });
      return rows.map((f) => ({
        id: f.id,
        name: f.name,
        description: f.description,
        archivedAt: isoOrNull(f.archivedAt),
        createdAt: iso(f.createdAt),
      }));
    });
  }

  getForm(tenantId: string, formId: string): Promise<FormView> {
    return this.db.withTenant(tenantId, (tx) => this.loadForm(tx, tenantId, formId));
  }

  createForm(
    tenantId: string,
    actorId: string,
    input: { name: string; description?: string | undefined },
  ): Promise<FormView> {
    return this.db.withTenant(tenantId, async (tx) => {
      const form = await tx.intakeForm.create({
        data: {
          tenantId,
          name: input.name.trim(),
          description: input.description?.trim() || null,
          createdBy: actorId,
        },
      });
      await tx.intakeFormVersion.create({
        data: { tenantId, formId: form.id, versionNo: 1, createdBy: actorId },
      });
      await this.audit.log(tx, tenantId, {
        actor: { type: 'user', id: actorId },
        action: 'crm.intake_form.created',
        target: { type: 'intake_form', id: form.id },
      });
      return this.loadForm(tx, tenantId, form.id);
    });
  }

  archiveForm(tenantId: string, actorId: string, formId: string): Promise<void> {
    return this.db.withTenant(tenantId, async (tx) => {
      const r = await tx.intakeForm.updateMany({
        where: { id: formId, tenantId, archivedAt: null },
        data: { archivedAt: new Date() },
      });
      if (r.count === 0) {
        const exists = await tx.intakeForm.findFirst({ where: { id: formId, tenantId } });
        if (!exists) throw new NotFoundApiException();
        return;
      }
      await this.audit.log(tx, tenantId, {
        actor: { type: 'user', id: actorId },
        action: 'crm.intake_form.archived',
        target: { type: 'intake_form', id: formId },
      });
    });
  }

  /** Nieuwe conceptversie, met de vragen van de laatste versie als startpunt. */
  createVersion(tenantId: string, actorId: string, formId: string): Promise<FormView> {
    return this.db.withTenant(tenantId, async (tx) => {
      const form = await this.loadForm(tx, tenantId, formId);
      if (form.archivedAt)
        throw new ConflictApiException('form_archived', 'Dit formulier is gearchiveerd.');
      if (form.versions.some((v) => v.status === 'draft')) {
        throw new ConflictApiException('draft_exists', 'Er is al een conceptversie.');
      }
      const last = form.versions.at(-1);
      const version = await tx.intakeFormVersion.create({
        data: { tenantId, formId, versionNo: (last?.versionNo ?? 0) + 1, createdBy: actorId },
      });
      if (last && last.questions.length > 0) {
        await tx.intakeQuestion.createMany({
          data: last.questions.map((q) => ({
            tenantId,
            formVersionId: version.id,
            questionKey: q.questionKey,
            questionText: q.questionText,
            helpText: q.helpText,
            answerType: q.answerType,
            options: q.options,
            required: q.required,
            position: q.position,
          })),
        });
      }
      await this.audit.log(tx, tenantId, {
        actor: { type: 'user', id: actorId },
        action: 'crm.intake_form.version_created',
        target: { type: 'intake_form', id: formId },
        metadata: { versionId: version.id },
      });
      return this.loadForm(tx, tenantId, formId);
    });
  }

  private async draftVersion(
    tx: TenantTransaction,
    tenantId: string,
    formId: string,
    versionId: string,
  ) {
    const v = await tx.intakeFormVersion.findFirst({ where: { id: versionId, tenantId, formId } });
    if (!v) throw new NotFoundApiException();
    if (v.status !== 'draft') {
      throw new ConflictApiException(
        'version_published',
        'Een gepubliceerde versie is onveranderlijk.',
      );
    }
    return v;
  }

  setQuestions(
    tenantId: string,
    actorId: string,
    formId: string,
    versionId: string,
    questions: QuestionInput[],
  ): Promise<FormView> {
    const keys = new Set(questions.map((q) => q.questionKey));
    if (keys.size !== questions.length) {
      throw new UnprocessableApiException(
        'duplicate_question_key',
        'Elke vraag heeft een eigen sleutel.',
      );
    }
    for (const q of questions) {
      const choice = q.answerType === 'single_choice' || q.answerType === 'multi_choice';
      const opts = q.options ?? [];
      if (choice && (opts.length < 2 || opts.length > 50 || new Set(opts).size !== opts.length)) {
        throw new UnprocessableApiException(
          'invalid_options',
          `Vraag '${q.questionKey}': 2 tot 50 unieke opties.`,
        );
      }
      if (!choice && opts.length > 0) {
        throw new UnprocessableApiException(
          'invalid_options',
          `Vraag '${q.questionKey}': geen opties toegestaan.`,
        );
      }
    }
    return this.db.withTenant(tenantId, async (tx) => {
      await this.draftVersion(tx, tenantId, formId, versionId);
      await tx.intakeQuestion.deleteMany({ where: { tenantId, formVersionId: versionId } });
      await tx.intakeQuestion.createMany({
        data: questions.map((q, position) => ({
          tenantId,
          formVersionId: versionId,
          questionKey: q.questionKey,
          questionText: q.questionText.trim(),
          helpText: q.helpText?.trim() || null,
          answerType: q.answerType,
          options: q.options ?? [],
          required: q.required ?? false,
          position,
        })),
      });
      await this.audit.log(tx, tenantId, {
        actor: { type: 'user', id: actorId },
        action: 'crm.intake_form.questions_set',
        target: { type: 'intake_form', id: formId },
        metadata: { versionId, count: questions.length },
      });
      return this.loadForm(tx, tenantId, formId);
    });
  }

  publishVersion(
    tenantId: string,
    actorId: string,
    formId: string,
    versionId: string,
  ): Promise<FormView> {
    return this.db.withTenant(tenantId, async (tx) => {
      await this.draftVersion(tx, tenantId, formId, versionId);
      const count = await tx.intakeQuestion.count({
        where: { tenantId, formVersionId: versionId },
      });
      if (count === 0) {
        throw new UnprocessableApiException(
          'no_questions',
          'Een formulier zonder vragen is niet te publiceren.',
        );
      }
      await tx.intakeFormVersion.update({
        where: { tenantId_id: { tenantId, id: versionId } },
        data: { status: 'published', publishedAt: new Date() },
      });
      await this.audit.log(tx, tenantId, {
        actor: { type: 'user', id: actorId },
        action: 'crm.intake_form.version_published',
        target: { type: 'intake_form', id: formId },
        metadata: { versionId },
      });
      return this.loadForm(tx, tenantId, formId);
    });
  }

  // Intakes van een klant --------------------------------------------------------------------

  /** Staff: alle intakes van de klant. `viewer.self`: alleen als de trainer de intake heeft opengezet. */
  async list(
    tenantId: string,
    clientId: string,
    viewer: { self: boolean },
    preloaded?: ClientRow,
  ): Promise<IntakeView[]> {
    return this.db.withTenant(tenantId, async (tx) => {
      const client = preloaded ?? (await requireClient(tx, tenantId, clientId));
      if (viewer.self && !client.intakeOpenForClient) return [];
      const rows = await tx.clientIntake.findMany({
        where: { tenantId, clientId },
        orderBy: { id: 'desc' },
      });
      return rows.map(toIntakeView);
    });
  }

  start(
    tenantId: string,
    actorId: string,
    clientId: string,
    formVersionId: string,
  ): Promise<IntakeView> {
    return this.db.withTenant(tenantId, async (tx) => {
      await requireClient(tx, tenantId, clientId, { writable: true });
      const version = await tx.intakeFormVersion.findFirst({
        where: { id: formVersionId, tenantId },
      });
      if (!version || version.status !== 'published') {
        throw new UnprocessableApiException(
          'form_version_not_published',
          'Kies een gepubliceerde formulierversie.',
        );
      }
      const intake = await tx.clientIntake.create({
        data: { tenantId, clientId, formVersionId, createdBy: actorId },
      });
      await this.audit.log(tx, tenantId, {
        actor: { type: 'user', id: actorId },
        action: 'crm.intake.started',
        target: { type: 'client', id: clientId },
        metadata: { intakeId: intake.id, formVersionId },
      });
      return toIntakeView(intake);
    });
  }

  private async loadIntake(
    tx: TenantTransaction,
    tenantId: string,
    clientId: string,
    intakeId: string,
    viewer: { self: boolean },
  ) {
    const client = await requireClient(tx, tenantId, clientId);
    if (viewer.self && !client.intakeOpenForClient) throw new NotFoundApiException();
    const intake = await tx.clientIntake.findFirst({ where: { id: intakeId, tenantId, clientId } });
    if (!intake) throw new NotFoundApiException();
    return intake;
  }

  /** Intake met vragen en antwoorden. Het inzien van antwoorden (gezondheidsgegevens) wordt vastgelegd (IN-05). */
  get(
    tenantId: string,
    actor: { id: string; self: boolean },
    clientId: string,
    intakeId: string,
  ): Promise<IntakeDetailView> {
    return this.db.withTenant(tenantId, async (tx) => {
      const intake = await this.loadIntake(tx, tenantId, clientId, intakeId, actor);
      const questions = await tx.intakeQuestion.findMany({
        where: { tenantId, formVersionId: intake.formVersionId },
        orderBy: { position: 'asc' },
      });
      const answers = await tx.intakeAnswer.findMany({
        where: { tenantId, intakeId },
        orderBy: { id: 'asc' },
      });
      await this.audit.log(tx, tenantId, {
        actor: { type: 'user', id: actor.id },
        action: 'crm.intake.viewed',
        target: { type: 'client', id: clientId },
        metadata: { intakeId, self: actor.self, answers: answers.length },
      });
      return {
        ...toIntakeView(intake),
        questions: questions.map(toQuestionView),
        answers: answers.map((a) => ({
          questionKey: a.questionKey,
          questionText: a.questionText,
          answerType: a.answerType,
          value: a.answerType === 'multi_choice' ? a.answerChoices : (a.answer ?? ''),
        })),
      };
    });
  }

  saveAnswers(
    tenantId: string,
    actor: { id: string; self: boolean },
    clientId: string,
    intakeId: string,
    answers: { questionKey: string; value: AnswerValue }[],
  ): Promise<{ saved: number }> {
    if (new Set(answers.map((a) => a.questionKey)).size !== answers.length) {
      throw new UnprocessableApiException(
        'duplicate_answer',
        'Elke vraag mag maar één keer voorkomen.',
      );
    }
    return this.db.withTenant(tenantId, async (tx) => {
      const intake = await this.loadIntake(tx, tenantId, clientId, intakeId, actor);
      if (intake.status !== 'draft') {
        throw new ConflictApiException(
          'intake_not_editable',
          'Een ingediende intake wijzigt niet meer.',
        );
      }
      const questions = await tx.intakeQuestion.findMany({
        where: { tenantId, formVersionId: intake.formVersionId },
      });
      const byKey = new Map(questions.map((q) => [q.questionKey, q]));
      for (const a of answers) {
        const q = byKey.get(a.questionKey);
        if (!q)
          throw new UnprocessableApiException(
            'unknown_question',
            `Onbekende vraag '${a.questionKey}'.`,
          );
        const { answer, choices } = normalizeAnswer(q, a.value);
        await tx.intakeAnswer.upsert({
          where: {
            tenantId_intakeId_questionKey: { tenantId, intakeId, questionKey: q.questionKey },
          },
          create: {
            tenantId,
            intakeId,
            questionKey: q.questionKey,
            questionText: q.questionText,
            answerType: q.answerType,
            answer,
            answerChoices: choices,
            answeredBy: actor.id,
          },
          update: { answer, answerChoices: choices, answeredBy: actor.id },
        });
      }
      await this.audit.log(tx, tenantId, {
        actor: { type: 'user', id: actor.id },
        action: 'crm.intake.answers_saved',
        target: { type: 'client', id: clientId },
        metadata: { intakeId, count: answers.length, self: actor.self },
      });
      return { saved: answers.length };
    });
  }

  submit(
    tenantId: string,
    actor: { id: string; self: boolean },
    clientId: string,
    intakeId: string,
  ): Promise<IntakeView> {
    return this.db.withTenant(tenantId, async (tx) => {
      const intake = await this.loadIntake(tx, tenantId, clientId, intakeId, actor);
      if (intake.status !== 'draft') {
        throw new ConflictApiException('intake_not_editable', 'Deze intake is al ingediend.');
      }
      const required = await tx.intakeQuestion.findMany({
        where: { tenantId, formVersionId: intake.formVersionId, required: true },
        select: { questionKey: true },
      });
      const answered = new Set(
        (
          await tx.intakeAnswer.findMany({
            where: { tenantId, intakeId },
            select: { questionKey: true },
          })
        ).map((a) => a.questionKey),
      );
      const missing = required.map((q) => q.questionKey).filter((k) => !answered.has(k));
      if (missing.length > 0) {
        throw new UnprocessableApiException(
          'required_answers_missing',
          `Verplichte vragen zonder antwoord: ${missing.join(', ')}.`,
        );
      }
      const moved = await tx.clientIntake.updateMany({
        where: { id: intakeId, tenantId, status: 'draft' },
        data: { status: 'submitted', submittedAt: new Date(), submittedBy: actor.id },
      });
      if (moved.count !== 1)
        throw new ConflictApiException('intake_not_editable', 'Deze intake is al ingediend.');
      await this.audit.log(tx, tenantId, {
        actor: { type: 'user', id: actor.id },
        action: 'crm.intake.submitted',
        target: { type: 'client', id: clientId },
        metadata: { intakeId, self: actor.self },
      });
      return toIntakeView(
        await tx.clientIntake.findUniqueOrThrow({
          where: { tenantId_id: { tenantId, id: intakeId } },
        }),
      );
    });
  }

  /** Trainer rondt een ingediende intake af (beoordeeld). */
  complete(
    tenantId: string,
    actorId: string,
    clientId: string,
    intakeId: string,
  ): Promise<IntakeView> {
    return this.db.withTenant(tenantId, async (tx) => {
      const intake = await this.loadIntake(tx, tenantId, clientId, intakeId, { self: false });
      if (intake.status === 'completed') return toIntakeView(intake);
      if (intake.status !== 'submitted') {
        throw new ConflictApiException(
          'intake_not_submitted',
          'Alleen een ingediende intake is af te ronden.',
        );
      }
      const moved = await tx.clientIntake.updateMany({
        where: { id: intakeId, tenantId, status: 'submitted' },
        data: { status: 'completed', reviewedAt: new Date(), reviewedBy: actorId },
      });
      if (moved.count !== 1)
        throw new ConflictApiException(
          'intake_not_submitted',
          'Alleen een ingediende intake is af te ronden.',
        );
      await this.audit.log(tx, tenantId, {
        actor: { type: 'user', id: actorId },
        action: 'crm.intake.completed',
        target: { type: 'client', id: clientId },
        metadata: { intakeId },
      });
      return toIntakeView(
        await tx.clientIntake.findUniqueOrThrow({
          where: { tenantId_id: { tenantId, id: intakeId } },
        }),
      );
    });
  }
}
