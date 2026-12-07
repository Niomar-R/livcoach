import { Injectable } from '@nestjs/common';
import type { TenantTransaction } from '@livcoach/database';
import type { ConsentDefinition } from '@livcoach/domain';

/** Toestemming zoals de uitgenodigde die bij het accepteren meestuurt. */
export interface AcceptedConsentInput {
  type: string;
  version: string;
}

export interface InvitationAcceptContext {
  tenantId: string;
  invitationId: string;
  userId: string;
  /** Dossier waar de uitnodiging bij hoort (alleen klantuitnodigingen); `null` als er geen is. */
  clientId: string | null;
  consents: readonly AcceptedConsentInput[];
  ip: string | null;
}

/**
 * Haak voor een module die bij het accepteren van een uitnodiging voor een bepaalde rol iets moet vastleggen
 * (CRM: klantaccount koppelen en toestemmingen). Identity kent CRM niet (geen kringverwijzing); CRM meldt zich
 * aan bij `InvitationHookRegistry`. Een rol zonder haak wordt gewoon geaccepteerd, behalve de rol `client`:
 * zonder haak (CRM niet geladen) is die uitnodiging niet te accepteren (faalt dicht).
 */
export interface InvitationAcceptHook {
  readonly roleKey: string;
  /** De toestemmingen die de uitgenodigde te zien krijgt (en die hij moet geven als ze vereist zijn). */
  consentOffer(): readonly ConsentDefinition[];
  /** Vóór het aanmaken van het account; gooit een fout als de meegestuurde toestemmingen niet volstaan. */
  assertConsents(consents: readonly AcceptedConsentInput[]): void;
  /** In dezelfde transactie als het aanmaken van het account en de rol. Een fout rolt alles terug. */
  onAccepted(tx: TenantTransaction, ctx: InvitationAcceptContext): Promise<void>;
}

@Injectable()
export class InvitationHookRegistry {
  private readonly hooks = new Map<string, InvitationAcceptHook>();

  register(hook: InvitationAcceptHook): void {
    this.hooks.set(hook.roleKey, hook);
  }

  forRole(roleKey: string): InvitationAcceptHook | undefined {
    return this.hooks.get(roleKey);
  }
}
