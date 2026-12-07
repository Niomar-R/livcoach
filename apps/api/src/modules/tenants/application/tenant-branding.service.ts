import { Inject, Injectable } from '@nestjs/common';
import type { AppDatabase } from '@livcoach/database';
import { NotFoundApiException } from '../../../common/api-exception.js';
import { brandingForDisplay, logoPath } from '../../../common/branding.js';
import { APP_DATABASE } from '../../../infrastructure/tokens.js';
import type { TenantBranding } from './branding.service.js';

/**
 * Leest de eigen branding van een ingelogde tenantgebruiker, in de eigen tenantcontext (rol
 * livcoach_app). Bewust los van `BrandingService`, dat alleen de Control Plane gebruikt.
 */
@Injectable()
export class TenantBrandingService {
  constructor(@Inject(APP_DATABASE) private readonly appDb: AppDatabase) {}

  /** Branding van de eigen onderneming; `tenantId` komt uit de geverifieerde sessie. */
  async getForTenant(tenantId: string): Promise<TenantBranding> {
    return this.appDb.withTenant(tenantId, async (tx) => {
      const tenant = await tx.tenant.findUnique({
        where: { id: tenantId },
        select: {
          name: true,
          branding: { select: { primaryColor: true, logoFileId: true } },
        },
      });
      if (!tenant) throw new NotFoundApiException();
      return {
        tenantId,
        name: tenant.name,
        branding: brandingForDisplay(tenant.branding?.primaryColor),
        // Alleen een logo dat nog steeds beschikbaar is; zelfde controle als de levering.
        logoUrl: await this.deliverableLogoPath(tenantId, tenant.branding?.logoFileId),
      };
    });
  }

  /** Pad van het logo als het bestand daadwerkelijk te leveren is (beschikbaar, onderneming niet gesloten). */
  async deliverableLogoPath(
    tenantId: string,
    fileId: string | null | undefined,
  ): Promise<string | null> {
    if (!fileId) return null;
    return (await this.appDb.lookupTenantLogo(tenantId, fileId))
      ? logoPath(tenantId, fileId)
      : null;
  }
}
