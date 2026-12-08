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
import { fromDateOnly, iso, isoOrNull, requireClient, toDateOnly } from './support.js';

export interface PackageView {
  id: string;
  name: string;
  description: string | null;
  priceCents: number;
  currency: string;
  durationDays: number | null;
  status: string;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Wat de klant kreeg: de momentopname van het pakket bij het koppelen (`package*`, prijs, valuta, looptijd). */
export interface ClientPackageView {
  id: string;
  clientId: string;
  packageId: string;
  name: string;
  description: string | null;
  priceCents: number;
  currency: string;
  durationDays: number | null;
  startsOn: string;
  endsOn: string | null;
  status: string;
  endedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Zicht van de klant op de eigen koppeling: alleen wat het pakket voor hem is, geen interne verwijzingen. */
export interface OwnPackageView {
  id: string;
  name: string;
  description: string | null;
  priceCents: number;
  currency: string;
  durationDays: number | null;
  startsOn: string;
  endsOn: string | null;
  status: string;
}

type PackageRow = {
  id: string;
  name: string;
  description: string | null;
  priceCents: bigint;
  currency: string;
  durationDays: number | null;
  status: string;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};
type ClientPackageRow = {
  id: string;
  clientId: string;
  packageId: string;
  packageName: string;
  packageDescription: string | null;
  priceCents: bigint;
  currency: string;
  durationDays: number | null;
  startsOn: Date;
  endsOn: Date | null;
  status: string;
  endedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export const toPackageView = (p: PackageRow): PackageView => ({
  id: p.id,
  name: p.name,
  description: p.description,
  priceCents: Number(p.priceCents),
  currency: p.currency,
  durationDays: p.durationDays,
  status: p.status,
  archivedAt: isoOrNull(p.archivedAt),
  createdAt: iso(p.createdAt),
  updatedAt: iso(p.updatedAt),
});

export const toClientPackageView = (p: ClientPackageRow): ClientPackageView => ({
  id: p.id,
  clientId: p.clientId,
  packageId: p.packageId,
  name: p.packageName,
  description: p.packageDescription,
  priceCents: Number(p.priceCents),
  currency: p.currency,
  durationDays: p.durationDays,
  startsOn: fromDateOnly(p.startsOn) as string,
  endsOn: fromDateOnly(p.endsOn),
  status: p.status,
  endedAt: isoOrNull(p.endedAt),
  createdAt: iso(p.createdAt),
  updatedAt: iso(p.updatedAt),
});

export const toOwnPackageView = (p: ClientPackageRow): OwnPackageView => ({
  id: p.id,
  name: p.packageName,
  description: p.packageDescription,
  priceCents: Number(p.priceCents),
  currency: p.currency,
  durationDays: p.durationDays,
  startsOn: fromDateOnly(p.startsOn) as string,
  endsOn: fromDateOnly(p.endsOn),
  status: p.status,
});

const addDays = (date: string, days: number): string => {
  const d = toDateOnly(date);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/**
 * Pakketten (D-117, module CRM): definitie (`coaching_packages`) en koppeling aan een klant (`client_packages`).
 * Alleen personeel met `crm.packages.*` definieert en koppelt; de klant ziet zijn eigen koppelingen alleen-lezen en
 * sluit nooit zelf iets af (D-008). Een koppeling bewaart een momentopname van naam, prijs, valuta en looptijd (de
 * database-trigger `client_packages_guard` legt ze vast en maakt ze onveranderlijk): een latere prijswijziging van
 * het pakket verandert niets van wat de klant kreeg. Er wordt niets fysiek verwijderd (archiveren, afsluiten).
 */
@Injectable()
export class PackageService {
  constructor(
    @Inject(APP_DATABASE) private readonly db: AppDatabase,
    private readonly idempotency: IdempotencyService,
    private readonly audit: AuditService,
  ) {}

  create(
    tenantId: string,
    actorId: string,
    input: {
      name: string;
      description?: string | undefined;
      priceCents: number;
      currency?: string | undefined;
      durationDays?: number | undefined;
    },
    idem: IdempotencyContext | undefined,
  ): Promise<IdempotentResult<PackageView>> {
    return this.idempotency.runInTenant(this.db, tenantId, actorId, idem, async (tx) => {
      const pkg = await tx.coachingPackage.create({
        data: {
          id: uuidv7(),
          tenantId,
          name: input.name.trim(),
          description: input.description?.trim() || null,
          priceCents: BigInt(input.priceCents),
          currency: input.currency ?? 'EUR',
          durationDays: input.durationDays ?? null,
          createdBy: actorId,
        },
      });
      await this.audit.log(tx, tenantId, {
        actor: { type: 'user', id: actorId },
        action: 'crm.package.created',
        target: { type: 'package', id: pkg.id },
        metadata: { priceCents: input.priceCents, currency: pkg.currency },
      });
      return toPackageView(pkg);
    });
  }

  list(tenantId: string, query: PageQueryDto & { archived?: boolean | undefined }) {
    const where = {
      tenantId,
      ...(query.archived ? { status: 'archived' } : { status: 'active' }),
    };
    return this.db.withTenant(tenantId, async (tx): Promise<Page<PackageView>> => {
      const page = await paginate(
        query,
        (args) => tx.coachingPackage.findMany({ ...args, where, orderBy: { id: 'desc' } }),
        () => tx.coachingPackage.count({ where }),
      );
      return { ...page, items: page.items.map(toPackageView) };
    });
  }

  get(tenantId: string, packageId: string): Promise<PackageView> {
    return this.db.withTenant(tenantId, async (tx) => {
      const pkg = await tx.coachingPackage.findFirst({ where: { id: packageId, tenantId } });
      if (!pkg) throw new NotFoundApiException();
      return toPackageView(pkg);
    });
  }

  update(
    tenantId: string,
    actorId: string,
    packageId: string,
    input: {
      name?: string | undefined;
      description?: string | null | undefined;
      priceCents?: number | undefined;
      currency?: string | undefined;
      durationDays?: number | null | undefined;
      archived?: boolean | undefined;
    },
  ): Promise<PackageView> {
    return this.db.withTenant(tenantId, async (tx) => {
      const existing = await tx.coachingPackage.findFirst({ where: { id: packageId, tenantId } });
      if (!existing) throw new NotFoundApiException();
      const pkg = await tx.coachingPackage.update({
        where: { tenantId_id: { tenantId, id: packageId } },
        data: {
          ...(input.name !== undefined ? { name: input.name.trim() } : {}),
          ...(input.description !== undefined
            ? { description: input.description?.trim() || null }
            : {}),
          ...(input.priceCents !== undefined ? { priceCents: BigInt(input.priceCents) } : {}),
          ...(input.currency !== undefined ? { currency: input.currency } : {}),
          ...(input.durationDays !== undefined ? { durationDays: input.durationDays } : {}),
          ...(input.archived !== undefined
            ? input.archived
              ? { status: 'archived', archivedAt: existing.archivedAt ?? new Date() }
              : { status: 'active', archivedAt: null }
            : {}),
        },
      });
      await this.audit.log(tx, tenantId, {
        actor: { type: 'user', id: actorId },
        action: 'crm.package.updated',
        target: { type: 'package', id: packageId },
        metadata: {
          fields: Object.keys(input).filter(
            (k) => (input as Record<string, unknown>)[k] !== undefined,
          ),
        },
      });
      return toPackageView(pkg);
    });
  }

  // Koppelingen ------------------------------------------------------------------------------

  link(
    tenantId: string,
    actorId: string,
    clientId: string,
    input: { packageId: string; startsOn: string; endsOn?: string | undefined },
    idem: IdempotencyContext | undefined,
  ): Promise<IdempotentResult<ClientPackageView>> {
    return this.idempotency
      .runInTenant(this.db, tenantId, actorId, idem, async (tx) => {
        await requireClient(tx, tenantId, clientId, { writable: true });
        // Het pakket moet bij dezelfde onderneming horen (RLS plus tenantId): anders 404, nooit een lek.
        const pkg = await tx.coachingPackage.findFirst({
          where: { id: input.packageId, tenantId },
        });
        if (!pkg) throw new NotFoundApiException();
        if (pkg.status !== 'active') {
          throw new ConflictApiException(
            'package_archived',
            'Een gearchiveerd pakket is niet te koppelen.',
          );
        }
        const endsOn =
          input.endsOn ??
          (pkg.durationDays !== null ? addDays(input.startsOn, pkg.durationDays) : null);
        if (endsOn !== null && endsOn < input.startsOn) {
          throw new BadRequestApiException(
            'invalid_period',
            'De einddatum ligt voor de startdatum.',
          );
        }
        // De momentopname hieronder wordt door de database-trigger overschreven met de actuele waarden.
        const link = await tx.clientPackage.create({
          data: {
            id: uuidv7(),
            tenantId,
            clientId,
            packageId: pkg.id,
            packageName: pkg.name,
            packageDescription: pkg.description,
            priceCents: pkg.priceCents,
            currency: pkg.currency,
            durationDays: pkg.durationDays,
            startsOn: toDateOnly(input.startsOn),
            endsOn: endsOn === null ? null : toDateOnly(endsOn),
            createdBy: actorId,
          },
        });
        await this.audit.log(tx, tenantId, {
          actor: { type: 'user', id: actorId },
          action: 'crm.client_package.linked',
          target: { type: 'client', id: clientId },
          metadata: { clientPackageId: link.id, packageId: pkg.id },
        });
        return toClientPackageView(link);
      })
      .catch((error: unknown) => {
        if (error instanceof Error && /gearchiveerd/u.test(error.message)) {
          throw new ConflictApiException(
            'package_archived',
            'Een gearchiveerd pakket is niet te koppelen.',
          );
        }
        throw error;
      });
  }

  listForClient(tenantId: string, clientId: string): Promise<ClientPackageView[]> {
    return this.db.withTenant(tenantId, async (tx) => {
      await requireClient(tx, tenantId, clientId);
      const rows = await tx.clientPackage.findMany({
        where: { tenantId, clientId },
        orderBy: { id: 'desc' },
      });
      return rows.map(toClientPackageView);
    });
  }

  updateLink(
    tenantId: string,
    actorId: string,
    clientId: string,
    clientPackageId: string,
    input: {
      startsOn?: string | undefined;
      endsOn?: string | null | undefined;
      status?: 'ended' | 'cancelled' | undefined;
    },
  ): Promise<ClientPackageView> {
    return this.db.withTenant(tenantId, async (tx) => {
      await requireClient(tx, tenantId, clientId, { writable: true });
      const existing = await tx.clientPackage.findFirst({
        where: { id: clientPackageId, tenantId, clientId },
      });
      if (!existing) throw new NotFoundApiException();
      if (existing.status !== 'active') {
        throw new ConflictApiException(
          'client_package_closed',
          'Een afgesloten koppeling is niet meer te wijzigen.',
        );
      }
      const startsOn = input.startsOn ?? (fromDateOnly(existing.startsOn) as string);
      const endsOn = input.endsOn !== undefined ? input.endsOn : fromDateOnly(existing.endsOn);
      if (endsOn !== null && endsOn < startsOn) {
        throw new BadRequestApiException('invalid_period', 'De einddatum ligt voor de startdatum.');
      }
      const link = await tx.clientPackage.update({
        where: { tenantId_id: { tenantId, id: clientPackageId } },
        data: {
          ...(input.startsOn !== undefined ? { startsOn: toDateOnly(input.startsOn) } : {}),
          ...(input.endsOn !== undefined
            ? { endsOn: input.endsOn === null ? null : toDateOnly(input.endsOn) }
            : {}),
          ...(input.status !== undefined ? { status: input.status, endedAt: new Date() } : {}),
        },
      });
      await this.audit.log(tx, tenantId, {
        actor: { type: 'user', id: actorId },
        action: 'crm.client_package.updated',
        target: { type: 'client', id: clientId },
        metadata: {
          clientPackageId,
          fields: Object.keys(input).filter(
            (k) => (input as Record<string, unknown>)[k] !== undefined,
          ),
        },
      });
      return toClientPackageView(link);
    });
  }

  /** De eigen koppelingen van een klantaccount (alleen-lezen); het dossier volgt uit de sessie. */
  listOwn(tenantId: string, clientId: string): Promise<OwnPackageView[]> {
    return this.db.withTenant(tenantId, async (tx) => {
      const rows = await tx.clientPackage.findMany({
        where: { tenantId, clientId },
        orderBy: { id: 'desc' },
      });
      return rows.map(toOwnPackageView);
    });
  }
}
