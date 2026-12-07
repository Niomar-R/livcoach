import { Inject, Injectable } from '@nestjs/common';
import type { AppDatabase, PlatformDatabase } from '@livcoach/database';
import { NotFoundApiException } from '../../../common/api-exception.js';
import {
  type BrandingDto,
  type BrandingOutcome,
  brandingForDisplay,
  deriveBranding,
  requireValidBranding,
} from '../../../common/branding.js';
import { APP_DATABASE, PLATFORM_DATABASE } from '../../../infrastructure/tokens.js';
import { AuditService } from '../../audit/public/audit.service.js';

export interface TenantBranding {
  tenantId: string;
  name: string;
  /** `null`: geen (geldige) huisstijl ingesteld; de client gebruikt het platformthema. */
  branding: BrandingDto | null;
}

/**
 * Tenantbranding (D-116, D-119, D-126): de primaire kleur is de enige invoer. De afleiding staat in
 * `@livcoach/design-system`; hier alleen opslag, validatie bij wijzigen en levering. Instellen kan
 * alleen via de Control Plane (platformrol); de tenant leest de eigen branding via zijn eigen context.
 */
@Injectable()
export class BrandingService {
  constructor(
    @Inject(APP_DATABASE) private readonly appDb: AppDatabase,
    @Inject(PLATFORM_DATABASE) private readonly platformDb: PlatformDatabase,
    private readonly audit: AuditService,
  ) {}

  /** Branding van de eigen onderneming; `tenantId` komt uit de geverifieerde sessie. */
  async getForTenant(tenantId: string): Promise<TenantBranding> {
    return this.appDb.withTenant(tenantId, async (tx) => {
      const tenant = await tx.tenant.findUnique({
        where: { id: tenantId },
        select: { name: true, branding: { select: { primaryColor: true } } },
      });
      if (!tenant) throw new NotFoundApiException();
      return {
        tenantId,
        name: tenant.name,
        branding: brandingForDisplay(tenant.branding?.primaryColor),
      };
    });
  }

  /** Voorbeeld voor de instelpagina: geen opslag, altijd 200, ook bij een onvoldoende kleur. */
  preview(primaryColor: string): BrandingOutcome {
    return deriveBranding(primaryColor);
  }

  /**
   * Wijzigt de primaire kleur. Een kleur die de contrasteisen niet haalt wordt geweigerd (422 met het
   * berekende contrast en een voorstel) en niet opgeslagen; er wordt nooit stilzwijgend gecorrigeerd.
   */
  async setPrimaryColor(
    tenantId: string,
    primaryColor: string,
    adminId: string,
  ): Promise<TenantBranding> {
    const next = requireValidBranding(primaryColor);
    return this.platformDb.transaction(async (tx) => {
      const tenant = await tx.tenant.findUnique({
        where: { id: tenantId },
        select: { name: true, branding: { select: { primaryColor: true } } },
      });
      if (!tenant) throw new NotFoundApiException();
      const previous = tenant.branding?.primaryColor ?? null;
      await tx.tenantBranding.upsert({
        where: { tenantId },
        create: { tenantId, primaryColor: next.primaryColor },
        update: { primaryColor: next.primaryColor },
      });
      await this.audit.log(tx, tenantId, {
        actor: { type: 'platform_admin', id: adminId },
        action: 'platform.tenant.branding.updated',
        target: { type: 'tenant', id: tenantId },
        metadata: {
          from: previous,
          to: next.primaryColor,
          brandingVersion: next.version,
        },
      });
      return { tenantId, name: tenant.name, branding: next };
    });
  }
}
