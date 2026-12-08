import { Inject, Injectable } from '@nestjs/common';
import type { AppDatabase, TenantTransaction } from '@livcoach/database';
import { NotFoundApiException } from '../../../common/api-exception.js';
import { APP_DATABASE } from '../../../infrastructure/tokens.js';
import { requireClient } from '../application/support.js';

/** Het minimale dossier dat andere modules (Scheduling) nodig hebben: geen contactgegevens, geen status. */
export interface ClientRef {
  id: string;
  firstName: string;
  lastName: string;
  archivedAt: Date | null;
}

/**
 * Publieke interface van CRM voor andere modules. Een module die iets aan een klant koppelt, raakt `clients` niet
 * rechtstreeks aan maar vraagt CRM. Een dossier van een andere onderneming bestaat niet: 404 (laag 5).
 */
@Injectable()
export class ClientDirectory {
  constructor(@Inject(APP_DATABASE) private readonly db: AppDatabase) {}

  /** Het dossier in de lopende tenanttransactie; `writable` weigert een gearchiveerd dossier met 409. */
  async require(
    tx: TenantTransaction,
    tenantId: string,
    clientId: string,
    options: { writable?: boolean } = {},
  ): Promise<ClientRef> {
    const c = await requireClient(tx, tenantId, clientId, options);
    return { id: c.id, firstName: c.firstName, lastName: c.lastName, archivedAt: c.archivedAt };
  }

  /** Het eigen, niet-gearchiveerde dossier van een klantaccount (volgt uit de sessie); anders 404. */
  async ownClient(tx: TenantTransaction, tenantId: string, userId: string): Promise<ClientRef> {
    const c = await tx.client.findFirst({ where: { tenantId, userId } });
    if (!c || c.archivedAt) throw new NotFoundApiException();
    return { id: c.id, firstName: c.firstName, lastName: c.lastName, archivedAt: c.archivedAt };
  }

  /** Voor lijsten met naam: weergavenamen van een aantal dossiers in de eigen onderneming. */
  async names(
    tx: TenantTransaction,
    tenantId: string,
    clientIds: string[],
  ): Promise<Map<string, string>> {
    const rows = await tx.client.findMany({
      where: { tenantId, id: { in: clientIds } },
      select: { id: true, firstName: true, lastName: true },
    });
    return new Map(rows.map((r) => [r.id, `${r.firstName} ${r.lastName}`]));
  }
}
