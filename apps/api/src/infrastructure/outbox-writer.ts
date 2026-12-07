import { Inject, Injectable } from '@nestjs/common';
import type { TenantTransaction } from '@livcoach/database';
import { sealSecret } from '@livcoach/domain';
import type { AppConfig } from '../config/app-config.js';
import { APP_CONFIG } from './tokens.js';

/** Context voor de versleuteling van `payload.secret`; de relay/mailworker gebruikt dezelfde. */
export const OUTBOX_SECRET_CONTEXT = 'outbox.v1';

export interface OutboxEventInput {
  tenantId: string;
  /** `<module>.<entiteit>.<actie>` (SAAS_ARCHITECTURE.md §3.2). */
  eventType: string;
  /** Alleen identifiers en niet-gevoelige velden. */
  payload: Record<string, unknown>;
  /**
   * Gevoelige gegevens voor de consument (bijvoorbeeld ontvanger en token voor een mail). Worden
   * versleuteld in `payload.secret` en verdwijnen uit de database zodra het event is verwerkt.
   */
  secret?: Record<string, unknown>;
}

/** Schrijft een outbox-event in dezelfde transactie als de toestandswijziging (D-073). */
@Injectable()
export class OutboxWriter {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  /** Bouwt de payload (met versleuteld geheim) zonder te schrijven; voor events die een database-functie schrijft. */
  buildPayload(event: Pick<OutboxEventInput, 'payload' | 'secret'>): Record<string, unknown> {
    return {
      ...event.payload,
      ...(event.secret
        ? {
            secret: sealSecret(
              JSON.stringify(event.secret),
              this.config.auth.outboxKey,
              OUTBOX_SECRET_CONTEXT,
            ),
          }
        : {}),
    };
  }

  async add(tx: TenantTransaction, event: OutboxEventInput): Promise<void> {
    await tx.outboxEvent.create({
      data: {
        tenantId: event.tenantId,
        eventType: event.eventType,
        payload: this.buildPayload(event) as object,
      },
    });
  }
}
