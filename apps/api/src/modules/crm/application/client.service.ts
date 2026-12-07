import { Inject, Injectable } from '@nestjs/common';
import type { AppDatabase } from '@livcoach/database';
import { type ClientStatus, normalizeEmail, uuidv7 } from '@livcoach/domain';
import { ConflictApiException } from '../../../common/api-exception.js';
import { type Page, type PageQueryDto, paginate } from '../../../common/pagination.js';
import {
  type IdempotencyContext,
  IdempotencyService,
  type IdempotentResult,
} from '../../../infrastructure/idempotency.js';
import { APP_DATABASE } from '../../../infrastructure/tokens.js';
import { AuditService } from '../../audit/public/audit.service.js';
import { InvitationService } from '../../identity/application/invitation.service.js';
import {
  type ClientRow,
  fromDateOnly,
  isUniqueViolation,
  iso,
  isoOrNull,
  requireClient,
  setActor,
  toDateOnly,
} from './support.js';

export interface ProfileInput {
  dateOfBirth?: string | null;
  sex?: string | null;
  heightCm?: number | null;
  addressLine?: string | null;
  postalCode?: string | null;
  city?: string | null;
  country?: string | null;
}

export interface ProfileView {
  dateOfBirth: string | null;
  sex: string | null;
  heightCm: number | null;
  addressLine: string | null;
  postalCode: string | null;
  city: string | null;
  country: string | null;
  updatedAt: string;
}

export interface ClientView {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string | null;
  status: string;
  hasAccount: boolean;
  intakeOpenForClient: boolean;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ClientDetailView extends ClientView {
  profile: ProfileView | null;
}

export interface StatusHistoryView {
  id: string;
  fromStatus: string | null;
  toStatus: string;
  changedBy: string | null;
  changedAt: string;
}

export class EmailTakenException extends ConflictApiException {
  constructor() {
    super('client_email_taken', 'Er bestaat al een klant met dit e-mailadres.');
  }
}

export const toClientView = (c: ClientRow): ClientView => ({
  id: c.id,
  firstName: c.firstName,
  lastName: c.lastName,
  email: c.email,
  phone: c.phone,
  status: c.status,
  hasAccount: c.userId !== null,
  intakeOpenForClient: c.intakeOpenForClient,
  archivedAt: isoOrNull(c.archivedAt),
  createdAt: iso(c.createdAt),
  updatedAt: iso(c.updatedAt),
});

export const toProfileView = (p: {
  dateOfBirth: Date | null;
  sex: string | null;
  heightCm: { toString(): string } | null;
  addressLine: string | null;
  postalCode: string | null;
  city: string | null;
  country: string | null;
  updatedAt: Date;
}): ProfileView => ({
  dateOfBirth: fromDateOnly(p.dateOfBirth),
  sex: p.sex,
  heightCm: p.heightCm === null ? null : Number(p.heightCm.toString()),
  addressLine: p.addressLine,
  postalCode: p.postalCode,
  city: p.city,
  country: p.country,
  updatedAt: iso(p.updatedAt),
});

const profileData = (input: ProfileInput) => ({
  ...(input.dateOfBirth !== undefined
    ? { dateOfBirth: input.dateOfBirth === null ? null : toDateOnly(input.dateOfBirth) }
    : {}),
  ...(input.sex !== undefined ? { sex: input.sex } : {}),
  ...(input.heightCm !== undefined ? { heightCm: input.heightCm } : {}),
  ...(input.addressLine !== undefined ? { addressLine: input.addressLine } : {}),
  ...(input.postalCode !== undefined ? { postalCode: input.postalCode } : {}),
  ...(input.city !== undefined ? { city: input.city } : {}),
  ...(input.country !== undefined ? { country: input.country } : {}),
});

export interface ListClientsQuery extends PageQueryDto {
  q?: string | undefined;
  status?: ClientStatus | undefined;
  archived?: boolean | undefined;
}

/**
 * Klantdossiers (basis, profiel, status, archiveren). Elk dossier hoort bij een onderneming (RLS); een id van
 * een andere onderneming is 404. De statusgeschiedenis wordt door een database-trigger vastgelegd; de service
 * zet daarvoor de handelende gebruiker (`setActor`). Het dossier wordt nooit fysiek verwijderd (archiveren).
 */
@Injectable()
export class ClientService {
  constructor(
    @Inject(APP_DATABASE) private readonly db: AppDatabase,
    private readonly idempotency: IdempotencyService,
    private readonly audit: AuditService,
    private readonly invitations: InvitationService,
  ) {}

  create(
    tenantId: string,
    actorId: string,
    input: {
      firstName: string;
      lastName: string;
      email: string;
      phone?: string | undefined;
      status?: ClientStatus | undefined;
      profile?: ProfileInput | undefined;
    },
    idem: IdempotencyContext | undefined,
  ): Promise<IdempotentResult<ClientDetailView>> {
    return this.idempotency
      .runInTenant(this.db, tenantId, actorId, idem, async (tx) => {
        await setActor(tx, actorId);
        const id = uuidv7();
        const client = await tx.client.create({
          data: {
            id,
            tenantId,
            firstName: input.firstName.trim(),
            lastName: input.lastName.trim(),
            email: input.email.trim(),
            emailNormalized: normalizeEmail(input.email),
            phone: input.phone?.trim() || null,
            status: input.status ?? 'prospect',
            createdBy: actorId,
          },
        });
        const profile = input.profile
          ? await tx.clientProfile.create({
              data: { tenantId, clientId: id, ...profileData(input.profile) },
            })
          : null;
        await this.audit.log(tx, tenantId, {
          actor: { type: 'user', id: actorId },
          action: 'crm.client.created',
          target: { type: 'client', id },
          metadata: { status: client.status, withProfile: profile !== null },
        });
        return { ...toClientView(client), profile: profile ? toProfileView(profile) : null };
      })
      .catch((error: unknown) => {
        if (isUniqueViolation(error)) throw new EmailTakenException();
        throw error;
      });
  }

  list(tenantId: string, query: ListClientsQuery): Promise<Page<ClientView>> {
    const tokens = (query.q ?? '')
      .trim()
      .split(/\s+/u)
      .filter((t) => t !== '')
      .slice(0, 5);
    const where = {
      tenantId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.archived ? { archivedAt: { not: null } } : { archivedAt: null }),
      // Elk zoekwoord moet in de voor- of achternaam (of het e-mailadres) voorkomen, zonder hoofdletters.
      ...(tokens.length > 0
        ? {
            AND: tokens.map((t) => ({
              OR: [
                { firstName: { contains: t, mode: 'insensitive' as const } },
                { lastName: { contains: t, mode: 'insensitive' as const } },
                { emailNormalized: { contains: t.toLowerCase() } },
              ],
            })),
          }
        : {}),
    };
    return this.db.withTenant(tenantId, async (tx) => {
      const page = await paginate(
        query,
        (args) => tx.client.findMany({ ...args, where, orderBy: { id: 'desc' } }),
        () => tx.client.count({ where }),
      );
      return { ...page, items: page.items.map(toClientView) };
    });
  }

  /** Dossier met profiel; het inzien wordt vastgelegd (SECURITY_PRIVACY.md §6). */
  get(tenantId: string, actorId: string, clientId: string): Promise<ClientDetailView> {
    return this.db.withTenant(tenantId, async (tx) => {
      const client = await requireClient(tx, tenantId, clientId);
      const profile = await tx.clientProfile.findFirst({ where: { tenantId, clientId } });
      await this.audit.log(tx, tenantId, {
        actor: { type: 'user', id: actorId },
        action: 'crm.client.viewed',
        target: { type: 'client', id: clientId },
      });
      return { ...toClientView(client), profile: profile ? toProfileView(profile) : null };
    });
  }

  async update(
    tenantId: string,
    actorId: string,
    clientId: string,
    input: {
      firstName?: string | undefined;
      lastName?: string | undefined;
      email?: string | undefined;
      phone?: string | null | undefined;
      intakeOpenForClient?: boolean | undefined;
    },
  ): Promise<ClientView> {
    try {
      return await this.db.withTenant(tenantId, async (tx) => {
        const current = await requireClient(tx, tenantId, clientId, { writable: true });
        const emailChanged =
          input.email !== undefined && normalizeEmail(input.email) !== current.emailNormalized;
        const updated = await tx.client.update({
          where: { tenantId_id: { tenantId, id: clientId } },
          data: {
            ...(input.firstName !== undefined ? { firstName: input.firstName.trim() } : {}),
            ...(input.lastName !== undefined ? { lastName: input.lastName.trim() } : {}),
            ...(input.email !== undefined
              ? { email: input.email.trim(), emailNormalized: normalizeEmail(input.email) }
              : {}),
            ...(input.phone !== undefined ? { phone: input.phone?.trim() || null } : {}),
            ...(input.intakeOpenForClient !== undefined
              ? { intakeOpenForClient: input.intakeOpenForClient }
              : {}),
          },
        });
        // Een openstaande uitnodiging hoort bij het oude e-mailadres: intrekken, de trainer nodigt opnieuw uit.
        const revoked = emailChanged
          ? await this.invitations.revokeOpenForClient(tx, tenantId, clientId)
          : 0;
        await this.audit.log(tx, tenantId, {
          actor: { type: 'user', id: actorId },
          action: 'crm.client.updated',
          target: { type: 'client', id: clientId },
          metadata: {
            fields: Object.keys(input).filter(
              (k) => (input as Record<string, unknown>)[k] !== undefined,
            ),
            invitationsRevoked: revoked,
          },
        });
        return toClientView(updated);
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new EmailTakenException();
      throw error;
    }
  }

  setStatus(
    tenantId: string,
    actorId: string,
    clientId: string,
    status: ClientStatus,
  ): Promise<ClientView> {
    return this.db.withTenant(tenantId, async (tx) => {
      const current = await requireClient(tx, tenantId, clientId, { writable: true });
      if (current.status === status) return toClientView(current);
      await setActor(tx, actorId);
      const updated = await tx.client.update({
        where: { tenantId_id: { tenantId, id: clientId } },
        data: { status },
      });
      await this.audit.log(tx, tenantId, {
        actor: { type: 'user', id: actorId },
        action: 'crm.client.status_changed',
        target: { type: 'client', id: clientId },
        metadata: { from: current.status, to: status },
      });
      return toClientView(updated);
    });
  }

  archive(tenantId: string, actorId: string, clientId: string): Promise<ClientView> {
    return this.db.withTenant(tenantId, async (tx) => {
      const current = await requireClient(tx, tenantId, clientId);
      if (current.archivedAt) return toClientView(current);
      const updated = await tx.client.update({
        where: { tenantId_id: { tenantId, id: clientId } },
        data: { archivedAt: new Date() },
      });
      const revoked = await this.invitations.revokeOpenForClient(tx, tenantId, clientId);
      await this.audit.log(tx, tenantId, {
        actor: { type: 'user', id: actorId },
        action: 'crm.client.archived',
        target: { type: 'client', id: clientId },
        metadata: { invitationsRevoked: revoked },
      });
      return toClientView(updated);
    });
  }

  restore(tenantId: string, actorId: string, clientId: string): Promise<ClientView> {
    return this.db.withTenant(tenantId, async (tx) => {
      const current = await requireClient(tx, tenantId, clientId);
      if (!current.archivedAt) return toClientView(current);
      const updated = await tx.client.update({
        where: { tenantId_id: { tenantId, id: clientId } },
        data: { archivedAt: null },
      });
      await this.audit.log(tx, tenantId, {
        actor: { type: 'user', id: actorId },
        action: 'crm.client.restored',
        target: { type: 'client', id: clientId },
      });
      return toClientView(updated);
    });
  }

  upsertProfile(
    tenantId: string,
    actorId: string,
    clientId: string,
    input: ProfileInput,
  ): Promise<ProfileView> {
    return this.db.withTenant(tenantId, async (tx) => {
      await requireClient(tx, tenantId, clientId, { writable: true });
      const data = profileData(input);
      const profile = await tx.clientProfile.upsert({
        where: { tenantId_clientId: { tenantId, clientId } },
        create: { tenantId, clientId, ...data },
        update: data,
      });
      await this.audit.log(tx, tenantId, {
        actor: { type: 'user', id: actorId },
        action: 'crm.client.profile_updated',
        target: { type: 'client', id: clientId },
        metadata: { fields: Object.keys(data) },
      });
      return toProfileView(profile);
    });
  }

  statusHistory(tenantId: string, clientId: string): Promise<StatusHistoryView[]> {
    return this.db.withTenant(tenantId, async (tx) => {
      await requireClient(tx, tenantId, clientId);
      const rows = await tx.clientStatusHistory.findMany({
        where: { tenantId, clientId },
        orderBy: [{ changedAt: 'asc' }, { id: 'asc' }],
      });
      return rows.map((r) => ({
        id: r.id,
        fromStatus: r.fromStatus,
        toStatus: r.toStatus,
        changedBy: r.changedBy,
        changedAt: iso(r.changedAt),
      }));
    });
  }
}
