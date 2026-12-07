import { RateLimitedException } from '../../../common/api-exception.js';
import type { RateLimitRule } from '../../../config/app-config.js';
import type { RateLimiter } from '../../../infrastructure/rate-limiter.js';
import type { AuditService } from '../../audit/public/audit.service.js';

/** Telt een poging en gooit 429 met Retry-After bij overschrijding. Legt de overschrijding vast. */
export async function enforceRateLimit(
  limiter: RateLimiter,
  audit: AuditService,
  scope: string,
  identifier: string,
  rule: RateLimitRule,
  context: { tenantId?: string; ip?: string | null },
): Promise<void> {
  const result = await limiter.hit(scope, identifier, rule);
  if (result.allowed) return;
  // Alleen wanneer de onderneming bekend is: zonder geldige tenant is er geen rij mogelijk (FK).
  // Het IP staat in de gebeurtenis, het account (e-mailadres) niet.
  if (context.tenantId) {
    await audit.securityEventDetached(context.tenantId, {
      eventType: 'rate_limited',
      ip: context.ip ?? null,
      metadata: { scope },
    });
  }
  throw new RateLimitedException(result.retryAfterSeconds);
}
