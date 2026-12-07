import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from '../generated/client.js';
import { assertTenantId } from './tenant-id.js';

/** Transactieclient binnen `withTenant`: zonder `$transaction`, `$connect` en `$disconnect`. */
export type TenantTransaction = Prisma.TransactionClient;

export interface TenantLookupResult {
  id: string;
  name: string;
  status: 'pending' | 'active' | 'suspended' | 'closed';
  primaryColor: string | null;
  /** Huidig, beschikbaar logobestand (`file_assets.id`); `null` als er geen is. */
  logoFileId: string | null;
}

/** Gegevens om het logo uit de privé-opslag te lezen (`lookup_tenant_logo`). */
export interface TenantLogoLookupResult {
  storageKey: string;
  mimeType: string;
  sizeBytes: number;
  checksum: string | null;
}

export type TenantLookupKey = { slug: string } | { loginCode: string };

/** Uitnodiging die nog bruikbaar is, opgezocht op token-hash vóór het inloggen. */
export interface InvitationLookupResult {
  invitationId: string;
  tenantId: string;
  tenantName: string;
  tenantStatus: TenantLookupResult['status'];
  primaryColor: string | null;
  logoFileId: string | null;
  email: string;
  roleKey: string;
  expiresAt: Date;
}

export interface WithTenantOptions {
  /** Maximale wachttijd op een vrije verbinding (ms). */
  maxWait?: number;
  /** Maximale duur van de transactie (ms). */
  timeout?: number;
}

/**
 * Databasetoegang van de applicatierol (`livcoach_app`).
 *
 * Bewust géén `PrismaClient` in de publieke API: tenantwerk is alleen mogelijk via `withTenant`,
 * dat elke bewerking in een transactie plaatst met `app.tenant_id` lokaal gezet. Zonder context
 * geeft RLS toch geen rijen terug (DATABASE_DESIGN.md §3.2); dit voorkomt bovendien dat een module
 * per ongeluk buiten een transactie werkt.
 */
export interface AppDatabase {
  /**
   * Voert `fn` uit in één transactie met `set_config('app.tenant_id', <id>, true)` als eerste
   * statement. De waarde komt uit de geverifieerde sessie (of de job-payload), nooit uit
   * clientinvoer. Context is transactiegebonden en dus veilig met connection pooling.
   */
  withTenant<T>(
    tenantId: string,
    fn: (tx: TenantTransaction) => Promise<T>,
    options?: WithTenantOptions,
  ): Promise<T>;
  /**
   * Opzoeken van een onderneming vóór het inloggen (slug of ondernemingscode) via de
   * SECURITY DEFINER-functie. Geeft alleen id, naam, status en primaire kleur terug.
   */
  lookupTenant(key: TenantLookupKey): Promise<TenantLookupResult | null>;
  /**
   * Opzoeken van een nog bruikbare uitnodiging op token-hash (SECURITY DEFINER-functie). Alleen
   * de velden die de uitnodigingspagina toont; niets voor een verlopen, ingetrokken of
   * geaccepteerde uitnodiging.
   */
  lookupInvitation(tokenHash: string): Promise<InvitationLookupResult | null>;
  /**
   * Opzoeken van het logo van een onderneming voor levering (vóór en na het inloggen) via de
   * SECURITY DEFINER-functie `lookup_tenant_logo`: alleen als `fileId` het huidige, beschikbare logo
   * van die onderneming is. Geeft nooit een ander bestand terug.
   */
  lookupTenantLogo(tenantId: string, fileId: string): Promise<TenantLogoLookupResult | null>;
  disconnect(): Promise<void>;
}

interface InvitationRow {
  invitation_id: string;
  tenant_id: string;
  tenant_name: string;
  tenant_status: TenantLookupResult['status'];
  primary_color: string | null;
  logo_file_id: string | null;
  email: string;
  role_key: string;
  expires_at: Date;
}

interface LookupRow {
  id: string;
  name: string;
  status: TenantLookupResult['status'];
  primary_color: string | null;
  logo_file_id: string | null;
}

interface LogoRow {
  storage_key: string;
  mime_type: string;
  size_bytes: number;
  checksum: string | null;
}

function requireUrl(url: string | undefined, name: string): string {
  if (!url) throw new Error(`${name} is not set`);
  return url;
}

export function createAppDatabase(
  connectionString: string | undefined = process.env.DATABASE_URL_APP,
): AppDatabase {
  const adapter = new PrismaPg({
    connectionString: requireUrl(connectionString, 'DATABASE_URL_APP'),
  });
  const prisma = new PrismaClient({ adapter });

  return {
    async withTenant(tenantId, fn, options) {
      assertTenantId(tenantId);
      return prisma.$transaction(async (tx) => {
        // Derde argument `true`: alleen voor deze transactie. Nooit een sessie-`SET`.
        await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
        return fn(tx);
      }, options);
    },

    async lookupTenant(key) {
      const rows =
        'slug' in key
          ? await prisma.$queryRaw<LookupRow[]>`SELECT * FROM lookup_tenant_by_slug(${key.slug})`
          : await prisma.$queryRaw<
              LookupRow[]
            >`SELECT * FROM lookup_tenant_by_login_code(${key.loginCode})`;
      const row = rows[0];
      return row
        ? {
            id: row.id,
            name: row.name,
            status: row.status,
            primaryColor: row.primary_color,
            logoFileId: row.logo_file_id,
          }
        : null;
    },

    async lookupInvitation(tokenHash) {
      const rows = await prisma.$queryRaw<
        InvitationRow[]
      >`SELECT * FROM lookup_invitation_by_token_hash(${tokenHash})`;
      const r = rows[0];
      return r
        ? {
            invitationId: r.invitation_id,
            tenantId: r.tenant_id,
            tenantName: r.tenant_name,
            tenantStatus: r.tenant_status,
            primaryColor: r.primary_color,
            logoFileId: r.logo_file_id,
            email: r.email,
            roleKey: r.role_key,
            expiresAt: r.expires_at,
          }
        : null;
    },

    async lookupTenantLogo(tenantId, fileId) {
      assertTenantId(tenantId);
      assertTenantId(fileId);
      const rows = await prisma.$queryRaw<
        LogoRow[]
      >`SELECT * FROM lookup_tenant_logo(${tenantId}::uuid, ${fileId}::uuid)`;
      const r = rows[0];
      return r
        ? {
            storageKey: r.storage_key,
            mimeType: r.mime_type,
            sizeBytes: r.size_bytes,
            checksum: r.checksum,
          }
        : null;
    },

    disconnect: () => prisma.$disconnect(),
  };
}
