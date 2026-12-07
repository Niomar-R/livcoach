import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from '../generated/client.js';
import { assertTenantId } from './tenant-id.js';

/** Transactieclient van de platformrol, zonder `$transaction`, `$connect` en `$disconnect`. */
export type PlatformTransaction = Prisma.TransactionClient;

/**
 * Databasetoegang van de platformrol (`livcoach_platform`), alleen voor de Control Plane (D-061).
 *
 * Deze rol heeft per migratie expliciete grants op de beheergegevens van ondernemingen
 * (`tenants`, `tenant_settings`, `tenant_branding`, accounts, platformbeheerders, audit) en op geen enkele
 * dossiertabel. Er is geen tenantcontext: de platform-policies laten alle ondernemingen toe.
 * Alles loopt in een transactie; de ruwe client wordt niet blootgesteld.
 */
export interface PlatformDatabase {
  transaction<T>(fn: (tx: PlatformTransaction) => Promise<T>): Promise<T>;
  /**
   * Maakt de systeemrollen (owner, trainer, client) van een nieuwe onderneming aan; idempotent.
   * Alleen de platformrol mag dit: de functie schrijft voor een willekeurige tenant_id.
   */
  createSystemRoles(tenantId: string): Promise<void>;
  /** Zoals `createSystemRoles`, maar binnen een lopende platformtransactie (aanmaken van een onderneming). */
  createSystemRolesIn(tx: PlatformTransaction, tenantId: string): Promise<void>;
  /**
   * Nodigt de eerste eigenaar uit binnen een lopende platformtransactie: een uitnodiging voor de
   * systeemrol `owner` plus het mail-event, via een SECURITY DEFINER-functie (de platformrol heeft
   * geen grants op `tenant_invitations` en `outbox_events`). `eventPayload` bevat het al
   * versleutelde geheim (zie `OutboxWriter.buildPayload`); het token zelf komt hier alleen als hash.
   */
  provisionOwnerInvitation(tx: PlatformTransaction, input: OwnerInvitationInput): Promise<void>;
  /**
   * Schrijft het outbox-event `subscriptions.entitlement.changed` voor een onderneming in de
   * lopende platformtransactie (SECURITY DEFINER-functie).
   */
  emitEntitlementChanged(tx: PlatformTransaction, tenantId: string): Promise<void>;
  /**
   * Zet een wachtwoordherstel in gang (SECURITY DEFINER-functie `platform_start_password_reset`): een
   * token-hash voor een actief account van een actieve onderneming, vervallen van eerdere tokens en
   * het mail-event. De functie weigert (check_violation) als onderneming of account niet actief is.
   */
  startPasswordReset(tx: PlatformTransaction, input: PasswordResetInput): Promise<void>;
  disconnect(): Promise<void>;
}

export interface PasswordResetInput {
  tenantId: string;
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  eventPayload: Record<string, unknown>;
}

export interface OwnerInvitationInput {
  tenantId: string;
  invitationId: string;
  email: string;
  tokenHash: string;
  expiresAt: Date;
  eventPayload: Record<string, unknown>;
}

export function createPlatformDatabase(
  connectionString: string | undefined = process.env.DATABASE_URL_PLATFORM,
): PlatformDatabase {
  if (!connectionString) throw new Error('DATABASE_URL_PLATFORM is not set');
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  return {
    transaction: (fn) => prisma.$transaction(fn),
    async createSystemRoles(tenantId) {
      assertTenantId(tenantId);
      await prisma.$executeRaw`SELECT create_system_roles(${tenantId}::uuid)`;
    },
    async createSystemRolesIn(tx, tenantId) {
      assertTenantId(tenantId);
      await tx.$executeRaw`SELECT create_system_roles(${tenantId}::uuid)`;
    },
    async provisionOwnerInvitation(tx, input) {
      assertTenantId(input.tenantId);
      assertTenantId(input.invitationId);
      await tx.$executeRaw`SELECT provision_owner_invitation(
        ${input.tenantId}::uuid, ${input.invitationId}::uuid, ${input.email}, ${input.tokenHash},
        ${input.expiresAt}::timestamptz, ${JSON.stringify(input.eventPayload)}::jsonb)`;
    },
    async emitEntitlementChanged(tx, tenantId) {
      assertTenantId(tenantId);
      await tx.$executeRaw`SELECT emit_entitlement_changed(${tenantId}::uuid)`;
    },
    async startPasswordReset(tx, input) {
      assertTenantId(input.tenantId);
      assertTenantId(input.userId);
      await tx.$executeRaw`SELECT platform_start_password_reset(
        ${input.tenantId}::uuid, ${input.userId}::uuid, ${input.tokenHash},
        ${input.expiresAt}::timestamptz, ${JSON.stringify(input.eventPayload)}::jsonb)`;
    },
    disconnect: () => prisma.$disconnect(),
  };
}
