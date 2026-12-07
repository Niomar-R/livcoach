import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from '../generated/client.js';

/** Transactieclient van de platformrol, zonder `$transaction`, `$connect` en `$disconnect`. */
export type PlatformTransaction = Prisma.TransactionClient;

/**
 * Databasetoegang van de platformrol (`livcoach_platform`), alleen voor de Control Plane (D-061).
 *
 * Deze rol heeft per migratie expliciete grants op de beheergegevens van ondernemingen
 * (`tenants`, `tenant_settings`, `tenant_branding`, later o.a. abonnementen) en op geen enkele
 * dossiertabel. Er is geen tenantcontext: de platform-policies laten alle ondernemingen toe.
 * Alles loopt in een transactie; de ruwe client wordt niet blootgesteld.
 */
export interface PlatformDatabase {
  transaction<T>(fn: (tx: PlatformTransaction) => Promise<T>): Promise<T>;
  disconnect(): Promise<void>;
}

export function createPlatformDatabase(
  connectionString: string | undefined = process.env.DATABASE_URL_PLATFORM,
): PlatformDatabase {
  if (!connectionString) throw new Error('DATABASE_URL_PLATFORM is not set');
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  return {
    transaction: (fn) => prisma.$transaction(fn),
    disconnect: () => prisma.$disconnect(),
  };
}
