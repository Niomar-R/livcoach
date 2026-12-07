import { Inject, Injectable, Logger } from '@nestjs/common';
import type { AppDatabase, TenantTransaction } from '@livcoach/database';
import { APP_DATABASE } from '../../../infrastructure/tokens.js';

/**
 * Publieke interface van de module Audit (D-124): de enige manier waarop andere modules
 * `audit_logs` en `security_events` schrijven. Alleen toevoegen; de database weigert UPDATE en DELETE.
 * Wachtwoorden, tokens en dossierinhoud horen nooit in `metadata`: waarden onder sleutels die daar
 * op lijken worden hier als vangnet weggelaten.
 */
export type ActorType = 'user' | 'platform_admin' | 'system';

export interface AuditEntry {
  actor: { type: ActorType; id?: string | null };
  action: string;
  target?: { type: string; id?: string | null };
  metadata?: Record<string, unknown>;
  ip?: string | null;
  requestId?: string | null;
}

export interface SecurityEventEntry {
  eventType: string;
  actor?: { type: ActorType; id?: string | null };
  ip?: string | null;
  metadata?: Record<string, unknown>;
}

/** Elke transactieclient (tenant of platform) die de twee auditmodellen kent. */
export type AuditTransaction = Pick<TenantTransaction, 'auditLog' | 'securityEvent'>;

const FORBIDDEN_KEY = /pass(word)?|token|secret|hash|authorization|cookie|otp|totp/i;

export function sanitizeMetadata(value: unknown, depth = 0): unknown {
  if (depth > 4) return '[truncated]';
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => sanitizeMetadata(v, depth + 1));
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([key]) => !FORBIDDEN_KEY.test(key))
        .map(([key, v]) => [key, sanitizeMetadata(v, depth + 1)]),
    );
  }
  return value;
}

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(@Inject(APP_DATABASE) private readonly db: AppDatabase) {}

  /** Schrijft een auditregel in de lopende transactie. `tenantId` null alleen via de platformrol. */
  async log(tx: AuditTransaction, tenantId: string | null, entry: AuditEntry): Promise<void> {
    await tx.auditLog.create({
      data: {
        tenantId,
        actorType: entry.actor.type,
        actorId: entry.actor.id ?? null,
        action: entry.action,
        targetType: entry.target?.type ?? null,
        targetId: entry.target?.id ?? null,
        metadata: sanitizeMetadata(entry.metadata ?? {}) as object,
        ip: entry.ip ?? null,
        requestId: entry.requestId ?? null,
      },
    });
  }

  async securityEvent(
    tx: AuditTransaction,
    tenantId: string | null,
    entry: SecurityEventEntry,
  ): Promise<void> {
    await tx.securityEvent.create({
      data: {
        tenantId,
        eventType: entry.eventType,
        actorType: entry.actor?.type ?? null,
        userId: entry.actor?.type === 'user' ? (entry.actor.id ?? null) : null,
        ip: entry.ip ?? null,
        metadata: sanitizeMetadata(entry.metadata ?? {}) as object,
      },
    });
  }

  /**
   * Beveiligingsgebeurtenis in een eigen transactie, voor plekken waar de hoofdtransactie terugrolt
   * of niet bestaat (mislukte login, rate limit). Best effort: een fout (bijvoorbeeld een onbekende
   * onderneming) wordt gelogd zonder gegevens van de gebruiker en breekt het verzoek niet.
   */
  async securityEventDetached(tenantId: string, entry: SecurityEventEntry): Promise<void> {
    try {
      await this.db.withTenant(tenantId, (tx) => this.securityEvent(tx, tenantId, entry));
    } catch {
      this.logger.warn(`security event ${entry.eventType} could not be recorded`);
    }
  }
}
