import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { AppDatabase, TenantTransaction } from '@livcoach/database';
import {
  CONSENT_DEFINITIONS,
  REQUIRED_CONSENT_TYPES,
  currentConsentVersion,
  isConsentType,
} from '@livcoach/domain';
import { ConflictApiException, NotFoundApiException } from '../../../common/api-exception.js';
import {
  type IdempotencyContext,
  IdempotencyService,
  type IdempotentResult,
} from '../../../infrastructure/idempotency.js';
import { APP_DATABASE } from '../../../infrastructure/tokens.js';
import {
  type ClientInvitationView,
  InvitationService,
} from '../../identity/application/invitation.service.js';
import {
  type AcceptedConsentInput,
  type InvitationAcceptContext,
  type InvitationAcceptHook,
  InvitationHookRegistry,
} from '../../identity/public/invitation-hooks.js';
import { ConsentRequiredException, ConsentService } from './consent.service.js';
import { requireClient } from './support.js';

/**
 * Klantuitnodiging (D-068, IDENTITY_ACCESS.md §6): de trainer nodigt vanuit het dossier uit (rol `client`, met
 * `client_id`); bij accepteren legt CRM, in dezelfde transactie als het aanmaken van het account, het account vast
 * in `clients.user_id` en de vereiste toestemmingen in `client_consents`. Zonder die toestemmingen ontstaat er
 * geen account. CRM meldt zich hiervoor aan bij Identity als haak voor de rol `client` (geen kringverwijzing).
 */
@Injectable()
export class ClientInvitationService implements InvitationAcceptHook, OnModuleInit {
  readonly roleKey = 'client';

  constructor(
    @Inject(APP_DATABASE) private readonly db: AppDatabase,
    private readonly invitations: InvitationService,
    private readonly idempotency: IdempotencyService,
    private readonly consents: ConsentService,
    private readonly registry: InvitationHookRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  // Haak van Identity ------------------------------------------------------------------------

  consentOffer() {
    return CONSENT_DEFINITIONS;
  }

  assertConsents(given: readonly AcceptedConsentInput[]): void {
    const accepted = new Set(
      given
        .filter((c) => isConsentType(c.type) && c.version === currentConsentVersion(c.type))
        .map((c) => c.type),
    );
    const missing = REQUIRED_CONSENT_TYPES.filter((t) => !accepted.has(t));
    if (missing.length > 0) throw new ConsentRequiredException([...missing]);
  }

  async onAccepted(tx: TenantTransaction, ctx: InvitationAcceptContext): Promise<void> {
    if (!ctx.clientId) throw new NotFoundApiException();
    const client = await tx.client.findFirst({
      where: { id: ctx.clientId, tenantId: ctx.tenantId },
    });
    if (!client || client.archivedAt) throw new NotFoundApiException();
    if (client.userId)
      throw new ConflictApiException('client_has_account', 'Deze klant heeft al een account.');
    const linked = await tx.client.updateMany({
      where: { id: client.id, tenantId: ctx.tenantId, userId: null },
      data: { userId: ctx.userId },
    });
    if (linked.count !== 1)
      throw new ConflictApiException('client_has_account', 'Deze klant heeft al een account.');
    // Alle meegestuurde (en geldige) toestemmingen; de vereiste zijn al gecontroleerd in `assertConsents`.
    for (const c of ctx.consents) {
      if (!isConsentType(c.type) || c.version !== currentConsentVersion(c.type)) continue;
      await this.consents.recordInTx(tx, ctx.tenantId, client.id, {
        type: c.type,
        version: c.version,
        source: 'invitation_accept',
        recordedBy: ctx.userId,
        ip: ctx.ip,
      });
    }
  }

  // Door de trainer --------------------------------------------------------------------------

  list(tenantId: string, clientId: string): Promise<ClientInvitationView[]> {
    return this.db.withTenant(tenantId, async (tx) => {
      await requireClient(tx, tenantId, clientId);
      return this.invitations.listForClient(tx, tenantId, clientId);
    });
  }

  /** Uitnodigen of opnieuw uitnodigen: elke nieuwe uitnodiging trekt de openstaande voor dit adres in. */
  invite(
    tenantId: string,
    actorId: string,
    clientId: string,
    idem: IdempotencyContext | undefined,
  ): Promise<IdempotentResult<ClientInvitationView>> {
    return this.idempotency.runInTenant(this.db, tenantId, actorId, idem, (tx) =>
      this.inviteInTx(tx, tenantId, actorId, clientId, undefined),
    );
  }

  resend(
    tenantId: string,
    actorId: string,
    clientId: string,
    invitationId: string,
  ): Promise<ClientInvitationView> {
    return this.db.withTenant(tenantId, async (tx) => {
      const known = (await this.invitations.listForClient(tx, tenantId, clientId)).some(
        (i) => i.id === invitationId,
      );
      if (!known) throw new NotFoundApiException();
      return this.inviteInTx(tx, tenantId, actorId, clientId, invitationId);
    });
  }

  private async inviteInTx(
    tx: TenantTransaction,
    tenantId: string,
    actorId: string,
    clientId: string,
    resendOf: string | undefined,
  ): Promise<ClientInvitationView> {
    const client = await requireClient(tx, tenantId, clientId, { writable: true });
    if (client.userId)
      throw new ConflictApiException('client_has_account', 'Deze klant heeft al een account.');
    const created = await this.invitations.createInTx(tx, {
      tenantId,
      email: client.email,
      roleKey: 'client',
      clientId,
      invitedBy: actorId,
      metadata: { clientId, ...(resendOf ? { resendOf } : {}) },
    });
    return {
      id: created.invitationId,
      email: client.email,
      status: 'pending',
      expiresAt: created.expiresAt.toISOString(),
      createdAt: new Date().toISOString(),
    };
  }

  revoke(tenantId: string, actorId: string, clientId: string, invitationId: string): Promise<void> {
    return this.db.withTenant(tenantId, async (tx) => {
      await requireClient(tx, tenantId, clientId);
      const result = await this.invitations.revokeForClient(
        tx,
        tenantId,
        clientId,
        invitationId,
        actorId,
      );
      if (result === 'not_found') throw new NotFoundApiException();
      if (result === 'not_open') {
        throw new ConflictApiException(
          'invitation_not_open',
          'Deze uitnodiging staat niet meer open.',
        );
      }
    });
  }
}
