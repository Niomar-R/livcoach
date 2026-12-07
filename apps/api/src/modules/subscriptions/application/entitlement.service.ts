import { Inject, Injectable, Logger } from '@nestjs/common';
import type { AppDatabase } from '@livcoach/database';
import {
  ENTITLEMENT_CHANGED_EVENT,
  MODULE_KEYS,
  type ModuleKey,
  entitlementCacheKey,
} from '@livcoach/domain';
import type { Redis } from 'ioredis';
import { ConflictApiException } from '../../../common/api-exception.js';
import type { AppConfig } from '../../../config/app-config.js';
import { OutboxWriter } from '../../../infrastructure/outbox-writer.js';
import { APP_CONFIG, APP_DATABASE, REDIS } from '../../../infrastructure/tokens.js';
import { AuditService } from '../../audit/public/audit.service.js';

/** Toestand van één module voor één onderneming. `enabled` is wat guards en navigatie gebruiken. */
export interface ModuleStatus {
  key: ModuleKey;
  /** Effectief: toegestaan door het abonnement EN niet door de onderneming uitgeschakeld (IDENTITY_ACCESS.md §7.4). */
  enabled: boolean;
  allowedByPlan: boolean;
  enabledByTenant: boolean;
}

/** Zet entitlementrijen om naar de volledige lijst van alle modules; een ontbrekende rij is uitgeschakeld. */
export function toModuleStatuses(
  rows: { moduleKey: string; enabledByPlan: boolean; enabledByTenant: boolean }[],
): ModuleStatus[] {
  const byKey = new Map(rows.map((r) => [r.moduleKey, r]));
  return MODULE_KEYS.map((key) => {
    const row = byKey.get(key);
    const allowedByPlan = row?.enabledByPlan ?? false;
    const enabledByTenant = row?.enabledByTenant ?? true;
    return { key, enabled: allowedByPlan && enabledByTenant, allowedByPlan, enabledByTenant };
  });
}

export class ModuleNotProvisionedException extends ConflictApiException {
  constructor() {
    super('module_not_available', 'Deze module is niet beschikbaar in het abonnement.');
  }
}

/**
 * Module-entitlements (laag 3, SAAS_ARCHITECTURE.md §4.8). De database (`module_entitlements`) is
 * leidend; Redis bewaart het resultaat per onderneming. Ongeldig maken gebeurt (1) direct na een
 * wijziging door de API en (2) door de outbox-relay bij `subscriptions.entitlement.changed`; de
 * korte levensduur (standaard 60 s) is het vangnet voor een gemiste invalidatie of een race.
 */
@Injectable()
export class EntitlementService {
  private readonly logger = new Logger(EntitlementService.name);

  constructor(
    @Inject(APP_DATABASE) private readonly db: AppDatabase,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly outbox: OutboxWriter,
    private readonly audit: AuditService,
  ) {}

  async modulesOf(tenantId: string): Promise<ModuleStatus[]> {
    const cacheKey = entitlementCacheKey(tenantId);
    try {
      const cached = await this.redis.get(cacheKey);
      if (cached !== null) return JSON.parse(cached) as ModuleStatus[];
    } catch {
      this.logger.warn('entitlement cache unavailable, reading from the database');
    }
    const modules = toModuleStatuses(
      await this.db.withTenant(tenantId, (tx) =>
        tx.moduleEntitlement.findMany({
          where: { tenantId },
          select: { moduleKey: true, enabledByPlan: true, enabledByTenant: true },
        }),
      ),
    );
    const ttl = this.config.cache.entitlementTtlSeconds;
    if (ttl > 0) {
      try {
        await this.redis.set(cacheKey, JSON.stringify(modules), 'EX', ttl);
      } catch {
        // cache is een versnelling, geen vereiste
      }
    }
    return modules;
  }

  async isEnabled(tenantId: string, moduleKey: ModuleKey): Promise<boolean> {
    return (await this.modulesOf(tenantId)).some((m) => m.key === moduleKey && m.enabled);
  }

  /** Aanroepen ná het committen van een wijziging. */
  async invalidate(tenantId: string): Promise<void> {
    try {
      await this.redis.del(entitlementCacheKey(tenantId));
    } catch {
      this.logger.warn('entitlement cache could not be invalidated; the outbox relay and TTL will');
    }
  }

  /** De onderneming zet een module aan of uit (D-010). Raakt alleen de eigen vlag, nooit het abonnement. */
  async setTenantFlag(
    tenantId: string,
    moduleKey: ModuleKey,
    enabled: boolean,
    actor: { userId: string; ip?: string | null },
  ): Promise<ModuleStatus> {
    await this.db.withTenant(tenantId, async (tx) => {
      const row = await tx.moduleEntitlement.findUnique({
        where: { tenantId_moduleKey: { tenantId, moduleKey } },
        select: { enabledByTenant: true },
      });
      if (!row) throw new ModuleNotProvisionedException();
      if (row.enabledByTenant === enabled) return;
      await tx.moduleEntitlement.update({
        where: { tenantId_moduleKey: { tenantId, moduleKey } },
        data: { enabledByTenant: enabled },
      });
      await this.outbox.add(tx, {
        tenantId,
        eventType: ENTITLEMENT_CHANGED_EVENT,
        payload: { moduleKey, source: 'tenant' },
      });
      await this.audit.log(tx, tenantId, {
        actor: { type: 'user', id: actor.userId },
        action: enabled ? 'tenant.module.enabled' : 'tenant.module.disabled',
        target: { type: 'module' },
        ip: actor.ip ?? null,
        metadata: { moduleKey },
      });
    });
    await this.invalidate(tenantId);
    const status = (await this.modulesOf(tenantId)).find((m) => m.key === moduleKey);
    return status as ModuleStatus;
  }
}
