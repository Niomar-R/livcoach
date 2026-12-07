import { Inject, Injectable, Logger } from '@nestjs/common';
import { entitlementCacheKey } from '@livcoach/domain';
import type { Redis } from 'ioredis';
import { REDIS } from '../../../infrastructure/tokens.js';

/**
 * Entitlement-cache in Redis, zonder database. De Control Plane maakt de cache ongeldig na een
 * wijziging van abonnement of modules zonder `APP_DATABASE` nodig te hebben (D-061); het lezen en
 * vullen gebeurt in `EntitlementService`.
 */
@Injectable()
export class EntitlementCache {
  private readonly logger = new Logger(EntitlementCache.name);

  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  /** Aanroepen ná het committen van een wijziging. */
  async invalidate(tenantId: string): Promise<void> {
    try {
      await this.redis.del(entitlementCacheKey(tenantId));
    } catch {
      this.logger.warn('entitlement cache could not be invalidated; the outbox relay and TTL will');
    }
  }
}
