import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { AppDatabase, TenantTransaction } from '@livcoach/database';
import { normalizeEmail, uuidv7 } from '@livcoach/domain';
import { ApiException, NotFoundApiException } from '../../../common/api-exception.js';
import type { AppConfig } from '../../../config/app-config.js';
import { OutboxWriter } from '../../../infrastructure/outbox-writer.js';
import { RateLimiter } from '../../../infrastructure/rate-limiter.js';
import { APP_CONFIG, APP_DATABASE } from '../../../infrastructure/tokens.js';
import { AuditService } from '../../audit/public/audit.service.js';
import { type BrandingDto, brandingForDisplay, logoPath } from '../../../common/branding.js';
import { PasswordHasher } from '../infrastructure/password-hasher.js';
import { PasswordPolicy } from '../infrastructure/password-policy.js';
import { hashSecret, newSecret, TokenService } from '../infrastructure/tokens.js';
import { WeakPasswordException } from './auth.service.js';
import { enforceRateLimit } from './rate-limit.helper.js';
import type { ClientInfo } from './session.service.js';

export interface InvitationPreview {
  tenantId: string;
  tenantName: string;
  primaryColor: string | null;
  /** Afgeleide tokens (D-126); `null` = platformthema. */
  branding: BrandingDto | null;
  logoUrl: string | null;
  email: string;
  expiresAt: Date;
}

export class AccountExistsException extends ApiException {
  constructor() {
    super(HttpStatus.CONFLICT, 'account_exists', 'Er bestaat al een account met dit e-mailadres.');
  }
}

export interface CreateInvitationInput {
  tenantId: string;
  email: string;
  roleKey: 'owner' | 'trainer' | 'client';
  /** Dossier waar het account na accepteren aan wordt gekoppeld (P2); nog zonder FK. */
  clientId?: string;
  /** `null` bij uitnodigen vanuit de Control Plane. */
  invitedBy?: string | null;
  /** Extra velden voor de auditregel (bijvoorbeeld `resendOf`). */
  metadata?: Record<string, unknown>;
}

/** Uitnodigen en accepteren (IDENTITY_ACCESS.md §6, D-068). Geen zelfregistratie. */
@Injectable()
export class InvitationService {
  constructor(
    @Inject(APP_DATABASE) private readonly db: AppDatabase,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly hasher: PasswordHasher,
    private readonly policy: PasswordPolicy,
    private readonly tokens: TokenService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxWriter,
    private readonly limiter: RateLimiter,
  ) {}

  /**
   * Maakt een uitnodiging en legt de mail vast in de outbox (zelfde transactie). Het token wordt
   * alleen versleuteld in de outbox bewaard en verlaat de database pas via de mailworker.
   * Een eerdere openstaande uitnodiging voor hetzelfde adres wordt ingetrokken (opnieuw versturen).
   */
  async create(input: CreateInvitationInput): Promise<{ invitationId: string; expiresAt: Date }> {
    return this.db.withTenant(input.tenantId, (tx) => this.createInTx(tx, input));
  }

  /** Zoals `create`, in een lopende tenanttransactie (bijvoorbeeld samen met een Idempotency-Key). */
  async createInTx(
    tx: TenantTransaction,
    input: CreateInvitationInput,
  ): Promise<{ invitationId: string; expiresAt: Date }> {
    const { tenantId } = input;
    const email = normalizeEmail(input.email);
    const secret = newSecret();
    const invitationId = uuidv7();
    const expiresAt = new Date(Date.now() + this.config.auth.invitationTtlSeconds * 1000);

    const tenant = await tx.tenant.findUnique({ where: { id: tenantId }, select: { name: true } });
    const role = await tx.role.findUnique({
      where: { tenantId_key: { tenantId, key: input.roleKey } },
      select: { id: true },
    });
    const existing = await tx.user.findUnique({
      where: { tenantId_emailNormalized: { tenantId, emailNormalized: email } },
      select: { id: true },
    });
    if (!tenant || !role) throw new NotFoundApiException();
    if (existing) throw new AccountExistsException();

    await tx.tenantInvitation.updateMany({
      where: { tenantId, emailNormalized: email, acceptedAt: null, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await tx.tenantInvitation.create({
      data: {
        id: invitationId,
        tenantId,
        email: input.email.trim(),
        emailNormalized: email,
        roleId: role.id,
        clientId: input.clientId ?? null,
        tokenHash: hashSecret(secret),
        invitedBy: input.invitedBy ?? null,
        expiresAt,
      },
    });
    await this.outbox.add(tx, {
      tenantId,
      eventType: 'identity.invitation.created',
      payload: { template: 'invitation', invitationId },
      secret: {
        to: input.email.trim(),
        token: secret,
        tenantName: tenant.name,
        expiresAt: expiresAt.toISOString(),
      },
    });
    await this.audit.log(tx, tenantId, {
      actor: input.invitedBy ? { type: 'user', id: input.invitedBy } : { type: 'system' },
      action: 'user.invited',
      target: { type: 'invitation', id: invitationId },
      metadata: { roleKey: input.roleKey, ...(input.metadata ?? {}) },
    });
    return { invitationId, expiresAt };
  }

  /**
   * Bereidt de uitnodiging van de eerste eigenaar voor (Control Plane): id, token-hash, vervaldatum
   * en het versleutelde mail-event. De platformrol schrijft die via een database-functie in dezelfde
   * transactie als het aanmaken van de onderneming (`PlatformDatabase.provisionOwnerInvitation`);
   * het token zelf verlaat dit proces alleen in de versleutelde outbox-payload.
   */
  prepareOwnerInvitation(input: { tenantName: string; email: string }): {
    invitationId: string;
    email: string;
    tokenHash: string;
    expiresAt: Date;
    eventPayload: Record<string, unknown>;
  } {
    const secret = newSecret();
    const invitationId = uuidv7();
    const expiresAt = new Date(Date.now() + this.config.auth.invitationTtlSeconds * 1000);
    const email = input.email.trim();
    return {
      invitationId,
      email,
      tokenHash: hashSecret(secret),
      expiresAt,
      eventPayload: this.outbox.buildPayload({
        payload: { template: 'invitation', invitationId },
        secret: {
          to: email,
          token: secret,
          tenantName: input.tenantName,
          expiresAt: expiresAt.toISOString(),
        },
      }),
    };
  }

  /** Opzoeken vóór het inloggen. Verlopen, ingetrokken, gebruikt of onbekend: allemaal 404, zonder info. */
  async lookup(token: string, client: ClientInfo): Promise<InvitationPreview> {
    await enforceRateLimit(
      this.limiter,
      this.audit,
      'invitation-ip',
      client.ip ?? 'unknown',
      this.config.rateLimits.lookupIp,
      {},
    );
    const invitation = await this.find(token);
    if (!invitation) throw new NotFoundApiException();
    return {
      tenantId: invitation.tenantId,
      tenantName: invitation.tenantName,
      primaryColor: invitation.primaryColor,
      branding: brandingForDisplay(invitation.primaryColor),
      logoUrl: logoPath(invitation.tenantId, invitation.logoFileId),
      email: invitation.email,
      expiresAt: invitation.expiresAt,
    };
  }

  private async find(token: string) {
    if (!this.tokens.isInvitationToken(token)) return null;
    const invitation = await this.db.lookupInvitation(hashSecret(token));
    return invitation?.tenantStatus === 'active' ? invitation : null;
  }

  /** Accepteren: eenmalig, atomair. Maakt het account met rol aan; daarna logt de klant in. */
  async accept(
    input: { token: string; password: string },
    client: ClientInfo,
  ): Promise<{ tenantId: string }> {
    await enforceRateLimit(
      this.limiter,
      this.audit,
      'accept-ip',
      client.ip ?? 'unknown',
      this.config.rateLimits.acceptIp,
      {},
    );
    const invitation = await this.find(input.token);
    if (!invitation) throw new NotFoundApiException();

    const violations = this.policy.check(input.password, invitation.email);
    if (violations.length > 0) throw new WeakPasswordException(violations);
    const passwordHash = await this.hasher.hash(input.password);
    const { tenantId } = invitation;
    const tokenHash = hashSecret(input.token);

    await this.db.withTenant(tenantId, async (tx) => {
      const claimed = await tx.tenantInvitation.updateMany({
        where: {
          tenantId,
          id: invitation.invitationId,
          tokenHash,
          acceptedAt: null,
          revokedAt: null,
          expiresAt: { gt: new Date() },
        },
        data: { acceptedAt: new Date() },
      });
      if (claimed.count !== 1) throw new NotFoundApiException();
      const row = await tx.tenantInvitation.findUniqueOrThrow({
        where: { tenantId_id: { tenantId, id: invitation.invitationId } },
        select: { email: true, emailNormalized: true, roleId: true },
      });
      const existing = await tx.user.findUnique({
        where: { tenantId_emailNormalized: { tenantId, emailNormalized: row.emailNormalized } },
        select: { id: true },
      });
      if (existing) throw new AccountExistsException();

      const userId = uuidv7();
      await tx.user.create({
        data: {
          id: userId,
          tenantId,
          email: row.email,
          emailNormalized: row.emailNormalized,
          passwordHash,
        },
      });
      await tx.userRole.create({ data: { tenantId, userId, roleId: row.roleId } });
      await this.audit.log(tx, tenantId, {
        actor: { type: 'user', id: userId },
        action: 'user.invitation.accepted',
        target: { type: 'user', id: userId },
        ip: client.ip,
        metadata: { invitationId: invitation.invitationId, roleKey: invitation.roleKey },
      });
    });
    return { tenantId };
  }
}
