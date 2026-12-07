import { Inject, Injectable } from '@nestjs/common';
import { uuidv7 } from '@livcoach/domain';
import type { AppConfig } from '../../../config/app-config.js';
import { OutboxWriter } from '../../../infrastructure/outbox-writer.js';
import { APP_CONFIG } from '../../../infrastructure/tokens.js';
import { hashSecret, newSecret } from '../infrastructure/tokens.js';

/**
 * Bereidt de uitnodiging van de eerste eigenaar voor (Control Plane): id, token-hash, vervaldatum en
 * het versleutelde mail-event. De platformrol schrijft die via een database-functie in dezelfde
 * transactie als het aanmaken van de onderneming (`PlatformDatabase.provisionOwnerInvitation`); het
 * token zelf verlaat dit proces alleen in de versleutelde outbox-payload. Bewust zonder database: de
 * Control Plane gebruikt nooit de applicatiedatabase (D-061).
 */
@Injectable()
export class OwnerInvitationService {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly outbox: OutboxWriter,
  ) {}

  prepare(input: { tenantName: string; email: string }): {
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
}
