import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { AppDatabase, TenantTransaction } from '@livcoach/database';
import {
  CONSENT_DEFINITIONS,
  type ConsentSource,
  type ConsentType,
  currentConsentVersion,
  isConsentType,
} from '@livcoach/domain';
import {
  ApiException,
  ConflictApiException,
  NotFoundApiException,
  UnprocessableApiException,
} from '../../../common/api-exception.js';
import { OutboxWriter } from '../../../infrastructure/outbox-writer.js';
import { APP_DATABASE } from '../../../infrastructure/tokens.js';
import { AuditService } from '../../audit/public/audit.service.js';
import { iso, isoOrNull, isUniqueViolation, requireClient } from './support.js';

export interface ConsentView {
  id: string;
  consentType: string;
  version: string;
  source: string;
  grantedAt: string;
  withdrawnAt: string | null;
}

export class ConsentRequiredException extends ApiException {
  constructor(missing: string[]) {
    super(
      HttpStatus.UNPROCESSABLE_ENTITY,
      'consent_required',
      'Alle vereiste toestemmingen (met de actuele tekstversie) zijn nodig.',
      { missing },
    );
  }
}

const toView = (c: {
  id: string;
  consentType: string;
  version: string;
  source: string;
  grantedAt: Date;
  withdrawnAt: Date | null;
}): ConsentView => ({
  id: c.id,
  consentType: c.consentType,
  version: c.version,
  source: c.source,
  grantedAt: iso(c.grantedAt),
  withdrawnAt: isoOrNull(c.withdrawnAt),
});

/**
 * Toestemmingen (`client_consents`, SECURITY_PRIVACY.md §2): per soort, met de versie van de tekst, alleen
 * toevoegen; intrekken zet eenmalig `withdrawn_at` (database-trigger). Vastleggen kan alleen met de actuele
 * tekstversie. Een intrekking wordt als outbox-event gemeld (`crm.consent.withdrawn`) zodat latere modules
 * (voortgang, foto's) de betrokken verwerking kunnen stoppen; dat gevolg is nog niet gebouwd.
 */
@Injectable()
export class ConsentService {
  constructor(
    @Inject(APP_DATABASE) private readonly db: AppDatabase,
    private readonly audit: AuditService,
    private readonly outbox: OutboxWriter,
  ) {}

  definitions() {
    return CONSENT_DEFINITIONS.map((d) => ({
      type: d.type,
      version: d.version,
      required: d.requiredForAccount,
      title: d.title,
      text: d.text,
    }));
  }

  /** In een lopende transactie; idempotent: een al geldige toestemming van dezelfde soort blijft staan. */
  async recordInTx(
    tx: TenantTransaction,
    tenantId: string,
    clientId: string,
    input: {
      type: string;
      version: string;
      source: ConsentSource;
      recordedBy: string | null;
      ip?: string | null;
    },
  ): Promise<ConsentView> {
    if (!isConsentType(input.type)) {
      throw new UnprocessableApiException('unknown_consent_type', 'Onbekende soort toestemming.');
    }
    if (input.version !== currentConsentVersion(input.type)) {
      throw new UnprocessableApiException(
        'consent_version_outdated',
        'Deze toestemmingstekst is niet meer actueel; haal de huidige versie op.',
      );
    }
    const active = await tx.clientConsent.findFirst({
      where: { tenantId, clientId, consentType: input.type, withdrawnAt: null },
    });
    if (active) return toView(active);
    const row = await tx.clientConsent.create({
      data: {
        tenantId,
        clientId,
        consentType: input.type,
        version: input.version,
        source: input.source,
        recordedBy: input.recordedBy,
      },
    });
    await this.audit.log(tx, tenantId, {
      actor: input.recordedBy ? { type: 'user', id: input.recordedBy } : { type: 'system' },
      action: 'crm.consent.granted',
      target: { type: 'client', id: clientId },
      ip: input.ip ?? null,
      metadata: {
        consentId: row.id,
        consentType: input.type,
        version: input.version,
        source: input.source,
      },
    });
    return toView(row);
  }

  async record(
    tenantId: string,
    actor: { id: string; source: ConsentSource },
    clientId: string,
    input: { type: string; version: string },
  ): Promise<ConsentView> {
    try {
      return await this.db.withTenant(tenantId, async (tx) => {
        await requireClient(tx, tenantId, clientId, { writable: true });
        return this.recordInTx(tx, tenantId, clientId, {
          ...input,
          source: actor.source,
          recordedBy: actor.id,
        });
      });
    } catch (error) {
      if (isUniqueViolation(error))
        throw new ConflictApiException('consent_exists', 'Deze toestemming is al vastgelegd.');
      throw error;
    }
  }

  list(tenantId: string, clientId: string): Promise<ConsentView[]> {
    return this.db.withTenant(tenantId, async (tx) => {
      await requireClient(tx, tenantId, clientId);
      const rows = await tx.clientConsent.findMany({
        where: { tenantId, clientId },
        orderBy: { id: 'asc' },
      });
      return rows.map(toView);
    });
  }

  withdraw(
    tenantId: string,
    actor: { id: string; self: boolean },
    clientId: string,
    consentId: string,
  ): Promise<ConsentView> {
    return this.db.withTenant(tenantId, async (tx) => {
      await requireClient(tx, tenantId, clientId);
      const existing = await tx.clientConsent.findFirst({
        where: { id: consentId, tenantId, clientId },
      });
      if (!existing) throw new NotFoundApiException();
      if (existing.withdrawnAt) return toView(existing);
      const moved = await tx.clientConsent.updateMany({
        where: { id: consentId, tenantId, clientId, withdrawnAt: null },
        data: { withdrawnAt: new Date(), withdrawnBy: actor.id },
      });
      if (moved.count === 1) {
        await this.audit.log(tx, tenantId, {
          actor: { type: 'user', id: actor.id },
          action: 'crm.consent.withdrawn',
          target: { type: 'client', id: clientId },
          metadata: { consentId, consentType: existing.consentType, self: actor.self },
        });
        await this.outbox.add(tx, {
          tenantId,
          eventType: 'crm.consent.withdrawn',
          payload: { clientId, consentId, consentType: existing.consentType as ConsentType },
        });
      }
      return toView(
        await tx.clientConsent.findUniqueOrThrow({
          where: { tenantId_id: { tenantId, id: consentId } },
        }),
      );
    });
  }
}
