import { Inject, Injectable, Logger } from '@nestjs/common';
import type { AppDatabase } from '@livcoach/database';
import type { Redis } from 'ioredis';
import type { AppConfig } from '../../../config/app-config.js';
import { APP_CONFIG, APP_DATABASE, REDIS } from '../../../infrastructure/tokens.js';

const key = (tenantId: string, userId: string) => `perm:${tenantId}:${userId}`;

/**
 * Rechten van een gebruiker (laag 4 van IDENTITY_ACCESS.md §7.1). Het toegangstoken bevat geen
 * rechten (§5): ze worden per request uit de rollen van de gebruiker opgehaald en kort in Redis
 * gecachet. De database is leidend; bij een rolwijziging wordt de cache direct ongeldig gemaakt, en
 * de korte levensduur (standaard 30 s) dekt een gemiste invalidatie of een Redis-storing af.
 */
@Injectable()
export class PermissionService {
  private readonly logger = new Logger(PermissionService.name);

  constructor(
    @Inject(APP_DATABASE) private readonly db: AppDatabase,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async permissionsOf(tenantId: string, userId: string): Promise<ReadonlySet<string>> {
    const cacheKey = key(tenantId, userId);
    try {
      const cached = await this.redis.get(cacheKey);
      if (cached !== null) return new Set(JSON.parse(cached) as string[]);
    } catch {
      this.logger.warn('permission cache unavailable, reading from the database');
    }
    const codes = await this.db.withTenant(tenantId, async (tx) => {
      const rows = await tx.userRole.findMany({
        where: { tenantId, userId },
        select: {
          role: { select: { permissions: { select: { permission: { select: { code: true } } } } } },
        },
      });
      return [
        ...new Set(rows.flatMap((r) => r.role.permissions.map((p) => p.permission.code))),
      ].sort();
    });
    const ttl = this.config.cache.permissionTtlSeconds;
    if (ttl > 0) {
      try {
        await this.redis.set(cacheKey, JSON.stringify(codes), 'EX', ttl);
      } catch {
        // cache is een versnelling, geen vereiste
      }
    }
    return new Set(codes);
  }

  /** Aanroepen ná het committen van een rolwijziging. */
  async invalidateUser(tenantId: string, userId: string): Promise<void> {
    try {
      await this.redis.del(key(tenantId, userId));
    } catch {
      this.logger.warn('permission cache could not be invalidated; the TTL will expire it');
    }
  }
}
