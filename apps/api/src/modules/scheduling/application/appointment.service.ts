import { Inject, Injectable } from '@nestjs/common';
import type { AppDatabase } from '@livcoach/database';
import { uuidv7 } from '@livcoach/domain';
import {
  BadRequestApiException,
  ConflictApiException,
  NotFoundApiException,
} from '../../../common/api-exception.js';
import { type Page, type PageQueryDto, paginate } from '../../../common/pagination.js';
import {
  type IdempotencyContext,
  IdempotencyService,
  type IdempotentResult,
} from '../../../infrastructure/idempotency.js';
import { APP_DATABASE } from '../../../infrastructure/tokens.js';
import { AuditService } from '../../audit/public/audit.service.js';
import { ClientDirectory } from '../../crm/public/client-directory.js';
import { IdentityService } from '../../identity/application/identity.service.js';

export interface AppointmentView {
  id: string;
  clientId: string;
  clientName: string | null;
  trainerUserId: string;
  startsAt: string;
  endsAt: string;
  status: string;
  title: string | null;
  location: string | null;
  isOnline: boolean;
  notes: string | null;
  cancelledAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Wat de klant ziet: geen interne notitie, geen trainer-id, geen beschikbaarheid. */
export interface OwnAppointmentView {
  id: string;
  startsAt: string;
  endsAt: string;
  status: string;
  title: string | null;
  location: string | null;
  isOnline: boolean;
}

export type AppointmentRow = {
  id: string;
  clientId: string;
  trainerUserId: string;
  startsAt: Date;
  endsAt: Date;
  status: string;
  title: string | null;
  location: string | null;
  isOnline: boolean;
  notes: string | null;
  cancelledAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

const opt = (d: Date | null) => (d ? d.toISOString() : null);

export const toAppointmentView = (
  a: AppointmentRow,
  clientName: string | null,
): AppointmentView => ({
  id: a.id,
  clientId: a.clientId,
  clientName,
  trainerUserId: a.trainerUserId,
  startsAt: a.startsAt.toISOString(),
  endsAt: a.endsAt.toISOString(),
  status: a.status,
  title: a.title,
  location: a.location,
  isOnline: a.isOnline,
  notes: a.notes,
  cancelledAt: opt(a.cancelledAt),
  completedAt: opt(a.completedAt),
  createdAt: a.createdAt.toISOString(),
  updatedAt: a.updatedAt.toISOString(),
});

export const toOwnAppointmentView = (a: AppointmentRow): OwnAppointmentView => ({
  id: a.id,
  startsAt: a.startsAt.toISOString(),
  endsAt: a.endsAt.toISOString(),
  status: a.status,
  title: a.title,
  location: a.location,
  isOnline: a.isOnline,
});

const MAX_DURATION_MS = 24 * 3600 * 1000;

function assertPeriod(startsAt: Date, endsAt: Date): void {
  if (!(endsAt > startsAt)) {
    throw new BadRequestApiException('invalid_period', 'Het einde ligt niet na het begin.');
  }
  if (endsAt.getTime() - startsAt.getTime() > MAX_DURATION_MS) {
    throw new BadRequestApiException('invalid_period', 'Een afspraak duurt hoogstens 24 uur.');
  }
}

export class AppointmentOverlapException extends ConflictApiException {
  constructor(kind: 'client' | 'other') {
    super(
      'appointment_overlap',
      kind === 'client'
        ? 'De klant heeft op dit tijdstip al een afspraak.'
        : 'Er is op dit tijdstip al een afspraak.',
    );
  }
}

/**
 * Herkent een uitsluitingsconstraint (SQLSTATE 23P01), ook als de driver de fout inpakt. Alleen
 * `appointments_client_no_overlap` geeft de klantmelding; een andere 23P01 krijgt een neutrale melding.
 * Een trainer mag overlappen (D-135); daar bestaat geen constraint meer voor.
 */
function overlapOf(error: unknown): 'client' | 'other' | null {
  const seen = new Set<unknown>();
  let text = '';
  const walk = (e: unknown, depth: number) => {
    if (!e || typeof e !== 'object' || seen.has(e) || depth > 6) return;
    seen.add(e);
    text += ` ${JSON.stringify(e, Object.getOwnPropertyNames(e))}`;
    walk((e as { cause?: unknown }).cause, depth + 1);
  };
  walk(error, 0);
  if (text.includes('appointments_client_no_overlap')) return 'client';
  return text.includes('23P01') ? 'other' : null;
}

export class AppointmentClosedException extends ConflictApiException {
  constructor() {
    super('appointment_closed', 'Een afgeronde of geannuleerde afspraak is niet meer te wijzigen.');
  }
}

export interface ListAppointmentsQuery extends PageQueryDto {
  from?: string | undefined;
  to?: string | undefined;
  clientId?: string | undefined;
  trainerUserId?: string | undefined;
  status?: 'planned' | 'completed' | 'cancelled' | undefined;
}

/**
 * Afspraken (D-114, module Scheduling): alleen personeel met `scheduling.appointments.write` maakt, wijzigt,
 * annuleert en rondt af; de klant ziet de eigen afspraken alleen-lezen en kan niets boeken, verzetten of
 * annuleren (D-008). De overlapregel (een klant niet twee afspraken tegelijk; een trainer mag wel) staat als
 * uitsluitingsconstraint in de database, dus ook gelijktijdige aanvragen kunnen haar niet omzeilen; de service
 * vertaalt de overtreding naar 409 `appointment_overlap`. Een dossier of afspraak van een andere onderneming
 * is 404. Niets wordt fysiek verwijderd (annuleren).
 */
@Injectable()
export class AppointmentService {
  constructor(
    @Inject(APP_DATABASE) private readonly db: AppDatabase,
    private readonly idempotency: IdempotencyService,
    private readonly audit: AuditService,
    private readonly clients: ClientDirectory,
    private readonly identity: IdentityService,
  ) {}

  create(
    tenantId: string,
    actorId: string,
    input: {
      clientId: string;
      startsAt: string;
      endsAt: string;
      trainerUserId?: string | undefined;
      title?: string | undefined;
      location?: string | undefined;
      isOnline?: boolean | undefined;
      notes?: string | undefined;
    },
    idem: IdempotencyContext | undefined,
  ): Promise<IdempotentResult<AppointmentView>> {
    const startsAt = new Date(input.startsAt);
    const endsAt = new Date(input.endsAt);
    assertPeriod(startsAt, endsAt);
    return this.idempotency
      .runInTenant(this.db, tenantId, actorId, idem, async (tx) => {
        const client = await this.clients.require(tx, tenantId, input.clientId, { writable: true });
        const trainerUserId = input.trainerUserId ?? actorId;
        // De trainer komt uit de eigen onderneming en is personeel; anders bestaat hij voor de aanroeper niet.
        if (!(await this.identity.isActiveStaff(tx, tenantId, trainerUserId))) {
          throw new NotFoundApiException();
        }
        const row = await tx.appointment.create({
          data: {
            id: uuidv7(),
            tenantId,
            clientId: client.id,
            trainerUserId,
            startsAt,
            endsAt,
            title: input.title?.trim() || null,
            location: input.location?.trim() || null,
            isOnline: input.isOnline ?? false,
            notes: input.notes?.trim() || null,
            createdBy: actorId,
          },
        });
        await this.audit.log(tx, tenantId, {
          actor: { type: 'user', id: actorId },
          action: 'scheduling.appointment.created',
          target: { type: 'appointment', id: row.id },
          metadata: { clientId: client.id, trainerUserId },
        });
        return toAppointmentView(row, `${client.firstName} ${client.lastName}`);
      })
      .catch((error: unknown) => {
        const overlap = overlapOf(error);
        if (overlap) throw new AppointmentOverlapException(overlap);
        throw error;
      });
  }

  list(tenantId: string, query: ListAppointmentsQuery): Promise<Page<AppointmentView>> {
    const from = query.from ? new Date(query.from) : undefined;
    const to = query.to ? new Date(query.to) : undefined;
    if (from && to && to <= from) {
      throw new BadRequestApiException('invalid_period', '`to` moet na `from` liggen.');
    }
    const where = {
      tenantId,
      ...(from ? { endsAt: { gt: from } } : {}),
      ...(to ? { startsAt: { lt: to } } : {}),
      ...(query.clientId ? { clientId: query.clientId } : {}),
      ...(query.trainerUserId ? { trainerUserId: query.trainerUserId } : {}),
      ...(query.status ? { status: query.status } : {}),
    };
    return this.db.withTenant(tenantId, async (tx) => {
      const page = await paginate(
        query,
        (args) =>
          tx.appointment.findMany({
            ...args,
            where,
            orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
          }),
        () => tx.appointment.count({ where }),
      );
      const names = await this.clients.names(tx, tenantId, [
        ...new Set(page.items.map((a) => a.clientId)),
      ]);
      return {
        ...page,
        items: page.items.map((a) => toAppointmentView(a, names.get(a.clientId) ?? null)),
      };
    });
  }

  get(tenantId: string, appointmentId: string): Promise<AppointmentView> {
    return this.db.withTenant(tenantId, async (tx) => {
      const row = await tx.appointment.findFirst({ where: { id: appointmentId, tenantId } });
      if (!row) throw new NotFoundApiException();
      const names = await this.clients.names(tx, tenantId, [row.clientId]);
      return toAppointmentView(row, names.get(row.clientId) ?? null);
    });
  }

  update(
    tenantId: string,
    actorId: string,
    appointmentId: string,
    input: {
      startsAt?: string | undefined;
      endsAt?: string | undefined;
      trainerUserId?: string | undefined;
      title?: string | null | undefined;
      location?: string | null | undefined;
      isOnline?: boolean | undefined;
      notes?: string | null | undefined;
    },
  ): Promise<AppointmentView> {
    return this.db
      .withTenant(tenantId, async (tx) => {
        const existing = await tx.appointment.findFirst({ where: { id: appointmentId, tenantId } });
        if (!existing) throw new NotFoundApiException();
        const onlyNotes = Object.entries(input).every(([k, v]) => v === undefined || k === 'notes');
        if (existing.status !== 'planned' && !onlyNotes) throw new AppointmentClosedException();
        const client = await this.clients.require(tx, tenantId, existing.clientId, {
          writable: true,
        });
        const startsAt = input.startsAt ? new Date(input.startsAt) : existing.startsAt;
        const endsAt = input.endsAt ? new Date(input.endsAt) : existing.endsAt;
        assertPeriod(startsAt, endsAt);
        if (
          input.trainerUserId !== undefined &&
          input.trainerUserId !== existing.trainerUserId &&
          !(await this.identity.isActiveStaff(tx, tenantId, input.trainerUserId))
        ) {
          throw new NotFoundApiException();
        }
        const row = await tx.appointment.update({
          where: { tenantId_id: { tenantId, id: appointmentId } },
          data: {
            ...(input.startsAt !== undefined ? { startsAt } : {}),
            ...(input.endsAt !== undefined ? { endsAt } : {}),
            ...(input.trainerUserId !== undefined ? { trainerUserId: input.trainerUserId } : {}),
            ...(input.title !== undefined ? { title: input.title?.trim() || null } : {}),
            ...(input.location !== undefined ? { location: input.location?.trim() || null } : {}),
            ...(input.isOnline !== undefined ? { isOnline: input.isOnline } : {}),
            ...(input.notes !== undefined ? { notes: input.notes?.trim() || null } : {}),
          },
        });
        await this.audit.log(tx, tenantId, {
          actor: { type: 'user', id: actorId },
          action: 'scheduling.appointment.updated',
          target: { type: 'appointment', id: appointmentId },
          metadata: {
            clientId: row.clientId,
            fields: Object.keys(input).filter(
              (k) => (input as Record<string, unknown>)[k] !== undefined,
            ),
          },
        });
        return toAppointmentView(row, `${client.firstName} ${client.lastName}`);
      })
      .catch((error: unknown) => {
        const overlap = overlapOf(error);
        if (overlap) throw new AppointmentOverlapException(overlap);
        throw error;
      });
  }

  /** `planned` -> `cancelled` of `completed`, eenmalig. Afronden kan pas als de afspraak is begonnen. */
  transition(
    tenantId: string,
    actorId: string,
    appointmentId: string,
    to: 'cancelled' | 'completed',
  ): Promise<AppointmentView> {
    return this.db.withTenant(tenantId, async (tx) => {
      const existing = await tx.appointment.findFirst({ where: { id: appointmentId, tenantId } });
      if (!existing) throw new NotFoundApiException();
      if (existing.status !== 'planned') throw new AppointmentClosedException();
      if (to === 'completed' && existing.startsAt > new Date()) {
        throw new ConflictApiException(
          'appointment_not_started',
          'Een afspraak in de toekomst is niet af te ronden; annuleer of wacht.',
        );
      }
      const now = new Date();
      const row = await tx.appointment.update({
        where: { tenantId_id: { tenantId, id: appointmentId } },
        data:
          to === 'cancelled' ? { status: to, cancelledAt: now } : { status: to, completedAt: now },
      });
      await this.audit.log(tx, tenantId, {
        actor: { type: 'user', id: actorId },
        action: `scheduling.appointment.${to}`,
        target: { type: 'appointment', id: appointmentId },
        metadata: { clientId: row.clientId },
      });
      const names = await this.clients.names(tx, tenantId, [row.clientId]);
      return toAppointmentView(row, names.get(row.clientId) ?? null);
    });
  }

  /** De eigen afspraken van een klantaccount; het dossier volgt uit de sessie, nooit uit invoer. */
  listOwn(
    tenantId: string,
    userId: string,
    query: PageQueryDto & { from?: string | undefined; to?: string | undefined },
  ): Promise<Page<OwnAppointmentView>> {
    return this.db.withTenant(tenantId, async (tx) => {
      const client = await this.clients.ownClient(tx, tenantId, userId);
      const where = {
        tenantId,
        clientId: client.id,
        ...(query.from ? { endsAt: { gt: new Date(query.from) } } : {}),
        ...(query.to ? { startsAt: { lt: new Date(query.to) } } : {}),
      };
      const page = await paginate(
        query,
        (args) =>
          tx.appointment.findMany({
            ...args,
            where,
            orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
          }),
        () => tx.appointment.count({ where }),
      );
      return { ...page, items: page.items.map(toOwnAppointmentView) };
    });
  }
}
