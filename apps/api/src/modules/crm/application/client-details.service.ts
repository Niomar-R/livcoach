import { Inject, Injectable } from '@nestjs/common';
import type { AppDatabase } from '@livcoach/database';
import { NotFoundApiException } from '../../../common/api-exception.js';
import { APP_DATABASE } from '../../../infrastructure/tokens.js';
import { AuditService } from '../../audit/public/audit.service.js';
import { fromDateOnly, iso, isoOrNull, requireClient, toDateOnly } from './support.js';

export interface GoalView {
  id: string;
  description: string;
  targetDate: string | null;
  status: string;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PreferenceView {
  key: string;
  value: string;
  updatedAt: string;
}

export interface NoteView {
  id: string;
  authorUserId: string;
  body: string;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export const toGoalView = (g: {
  id: string;
  description: string;
  targetDate: Date | null;
  status: string;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}): GoalView => ({
  id: g.id,
  description: g.description,
  targetDate: fromDateOnly(g.targetDate),
  status: g.status,
  archivedAt: isoOrNull(g.archivedAt),
  createdAt: iso(g.createdAt),
  updatedAt: iso(g.updatedAt),
});

const toNoteView = (n: {
  id: string;
  authorUserId: string;
  body: string;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}): NoteView => ({
  id: n.id,
  authorUserId: n.authorUserId,
  body: n.body,
  archivedAt: isoOrNull(n.archivedAt),
  createdAt: iso(n.createdAt),
  updatedAt: iso(n.updatedAt),
});

/**
 * Doelen, voorkeuren en coachnotities van een klantdossier. Notities zijn uitsluitend voor personeel met
 * `crm.notes.*` (CL-04): er bestaat geen klantroute naar `client_notes`. Niets wordt fysiek verwijderd
 * (archiveren), behalve een voorkeur (geen historie).
 */
@Injectable()
export class ClientDetailsService {
  constructor(
    @Inject(APP_DATABASE) private readonly db: AppDatabase,
    private readonly audit: AuditService,
  ) {}

  // Doelen -----------------------------------------------------------------------------------

  listGoals(tenantId: string, clientId: string, includeArchived = false): Promise<GoalView[]> {
    return this.db.withTenant(tenantId, async (tx) => {
      await requireClient(tx, tenantId, clientId);
      const rows = await tx.clientGoal.findMany({
        where: { tenantId, clientId, ...(includeArchived ? {} : { archivedAt: null }) },
        orderBy: { id: 'asc' },
      });
      return rows.map(toGoalView);
    });
  }

  createGoal(
    tenantId: string,
    actorId: string,
    clientId: string,
    input: { description: string; targetDate?: string | undefined },
  ): Promise<GoalView> {
    return this.db.withTenant(tenantId, async (tx) => {
      await requireClient(tx, tenantId, clientId, { writable: true });
      const goal = await tx.clientGoal.create({
        data: {
          tenantId,
          clientId,
          description: input.description.trim(),
          targetDate: input.targetDate ? toDateOnly(input.targetDate) : null,
          createdBy: actorId,
        },
      });
      await this.audit.log(tx, tenantId, {
        actor: { type: 'user', id: actorId },
        action: 'crm.goal.created',
        target: { type: 'client', id: clientId },
        metadata: { goalId: goal.id },
      });
      return toGoalView(goal);
    });
  }

  updateGoal(
    tenantId: string,
    actorId: string,
    clientId: string,
    goalId: string,
    input: {
      description?: string | undefined;
      targetDate?: string | null | undefined;
      status?: 'open' | 'achieved' | 'abandoned' | undefined;
      archived?: boolean | undefined;
    },
  ): Promise<GoalView> {
    return this.db.withTenant(tenantId, async (tx) => {
      await requireClient(tx, tenantId, clientId, { writable: true });
      const existing = await tx.clientGoal.findFirst({ where: { id: goalId, tenantId, clientId } });
      if (!existing) throw new NotFoundApiException();
      const goal = await tx.clientGoal.update({
        where: { tenantId_id: { tenantId, id: goalId } },
        data: {
          ...(input.description !== undefined ? { description: input.description.trim() } : {}),
          ...(input.targetDate !== undefined
            ? { targetDate: input.targetDate === null ? null : toDateOnly(input.targetDate) }
            : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.archived !== undefined
            ? { archivedAt: input.archived ? (existing.archivedAt ?? new Date()) : null }
            : {}),
        },
      });
      await this.audit.log(tx, tenantId, {
        actor: { type: 'user', id: actorId },
        action: 'crm.goal.updated',
        target: { type: 'client', id: clientId },
        metadata: {
          goalId,
          fields: Object.keys(input).filter(
            (k) => (input as Record<string, unknown>)[k] !== undefined,
          ),
        },
      });
      return toGoalView(goal);
    });
  }

  // Voorkeuren -------------------------------------------------------------------------------

  listPreferences(tenantId: string, clientId: string): Promise<PreferenceView[]> {
    return this.db.withTenant(tenantId, async (tx) => {
      await requireClient(tx, tenantId, clientId);
      const rows = await tx.clientPreference.findMany({
        where: { tenantId, clientId },
        orderBy: { key: 'asc' },
      });
      return rows.map((r) => ({ key: r.key, value: r.value, updatedAt: iso(r.updatedAt) }));
    });
  }

  setPreference(
    tenantId: string,
    actorId: string,
    clientId: string,
    key: string,
    value: string,
  ): Promise<PreferenceView> {
    return this.db.withTenant(tenantId, async (tx) => {
      await requireClient(tx, tenantId, clientId, { writable: true });
      const row = await tx.clientPreference.upsert({
        where: { tenantId_clientId_key: { tenantId, clientId, key } },
        create: { tenantId, clientId, key, value },
        update: { value },
      });
      await this.audit.log(tx, tenantId, {
        actor: { type: 'user', id: actorId },
        action: 'crm.preference.set',
        target: { type: 'client', id: clientId },
        metadata: { key },
      });
      return { key: row.key, value: row.value, updatedAt: iso(row.updatedAt) };
    });
  }

  removePreference(
    tenantId: string,
    actorId: string,
    clientId: string,
    key: string,
  ): Promise<void> {
    return this.db.withTenant(tenantId, async (tx) => {
      await requireClient(tx, tenantId, clientId, { writable: true });
      const removed = await tx.clientPreference.deleteMany({ where: { tenantId, clientId, key } });
      if (removed.count !== 1) throw new NotFoundApiException();
      await this.audit.log(tx, tenantId, {
        actor: { type: 'user', id: actorId },
        action: 'crm.preference.removed',
        target: { type: 'client', id: clientId },
        metadata: { key },
      });
    });
  }

  // Coachnotities ----------------------------------------------------------------------------

  /** Notities lezen wordt vastgelegd (gevoelig onderdeel). */
  listNotes(
    tenantId: string,
    actorId: string,
    clientId: string,
    includeArchived = false,
  ): Promise<NoteView[]> {
    return this.db.withTenant(tenantId, async (tx) => {
      await requireClient(tx, tenantId, clientId);
      const rows = await tx.clientNote.findMany({
        where: { tenantId, clientId, ...(includeArchived ? {} : { archivedAt: null }) },
        orderBy: { id: 'desc' },
        take: 500,
      });
      await this.audit.log(tx, tenantId, {
        actor: { type: 'user', id: actorId },
        action: 'crm.notes.viewed',
        target: { type: 'client', id: clientId },
        metadata: { count: rows.length },
      });
      return rows.map(toNoteView);
    });
  }

  createNote(tenantId: string, actorId: string, clientId: string, body: string): Promise<NoteView> {
    return this.db.withTenant(tenantId, async (tx) => {
      await requireClient(tx, tenantId, clientId, { writable: true });
      const note = await tx.clientNote.create({
        data: { tenantId, clientId, authorUserId: actorId, body: body.trim() },
      });
      await this.audit.log(tx, tenantId, {
        actor: { type: 'user', id: actorId },
        action: 'crm.note.created',
        target: { type: 'client', id: clientId },
        metadata: { noteId: note.id },
      });
      return toNoteView(note);
    });
  }

  updateNote(
    tenantId: string,
    actorId: string,
    clientId: string,
    noteId: string,
    input: { body?: string | undefined; archived?: boolean | undefined },
  ): Promise<NoteView> {
    return this.db.withTenant(tenantId, async (tx) => {
      await requireClient(tx, tenantId, clientId, { writable: true });
      const existing = await tx.clientNote.findFirst({ where: { id: noteId, tenantId, clientId } });
      if (!existing) throw new NotFoundApiException();
      const note = await tx.clientNote.update({
        where: { tenantId_id: { tenantId, id: noteId } },
        data: {
          ...(input.body !== undefined ? { body: input.body.trim() } : {}),
          ...(input.archived !== undefined
            ? { archivedAt: input.archived ? (existing.archivedAt ?? new Date()) : null }
            : {}),
        },
      });
      await this.audit.log(tx, tenantId, {
        actor: { type: 'user', id: actorId },
        action: 'crm.note.updated',
        target: { type: 'client', id: clientId },
        metadata: { noteId, edited: input.body !== undefined, archived: input.archived },
      });
      return toNoteView(note);
    });
  }
}
