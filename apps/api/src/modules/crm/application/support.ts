import type { TenantTransaction } from '@livcoach/database';
import { ConflictApiException, NotFoundApiException } from '../../../common/api-exception.js';

/**
 * Zet de handelende gebruiker transactielokaal (`app.actor_id`), zodat de database-trigger op `clients` de
 * statusgeschiedenis met de juiste gebruiker vult. Pooling-veilig (derde argument `true`); nooit een sessie-SET.
 */
export async function setActor(tx: TenantTransaction, userId: string): Promise<void> {
  await tx.$executeRaw`SELECT set_config('app.actor_id', ${userId}, true)`;
}

export class ClientArchivedException extends ConflictApiException {
  constructor() {
    super('client_archived', 'Dit dossier is gearchiveerd; herstel het eerst om het te wijzigen.');
  }
}

export interface ClientRow {
  id: string;
  userId: string | null;
  status: string;
  firstName: string;
  lastName: string;
  email: string;
  emailNormalized: string;
  phone: string | null;
  intakeOpenForClient: boolean;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Het dossier van de aanroeper binnen de eigen onderneming. Een dossier van een andere onderneming bestaat
 * voor de aanroeper niet (RLS plus `tenantId` in de query): 404, nooit 403 (IDENTITY_ACCESS.md §7.1).
 * `writable` weigert een gearchiveerd dossier met 409.
 */
export async function requireClient(
  tx: TenantTransaction,
  tenantId: string,
  clientId: string,
  options: { writable?: boolean } = {},
): Promise<ClientRow> {
  const client = await tx.client.findFirst({ where: { id: clientId, tenantId } });
  if (!client) throw new NotFoundApiException();
  if (options.writable && client.archivedAt) throw new ClientArchivedException();
  return client;
}

/** Datum zonder tijd (`YYYY-MM-DD`) naar een `Date` op UTC-middernacht en terug. */
export const toDateOnly = (value: string): Date => new Date(`${value}T00:00:00.000Z`);
export const fromDateOnly = (value: Date | null): string | null =>
  value ? value.toISOString().slice(0, 10) : null;

export const iso = (value: Date): string => value.toISOString();
export const isoOrNull = (value: Date | null): string | null =>
  value ? value.toISOString() : null;

export function isUniqueViolation(error: unknown, ...fields: string[]): boolean {
  const e = error as { code?: string; meta?: { target?: unknown } };
  if (e.code !== 'P2002') return false;
  if (fields.length === 0) return true;
  const target = JSON.stringify(e.meta?.target ?? '');
  return fields.some((f) => target.includes(f));
}
