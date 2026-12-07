import { Inject, Injectable } from '@nestjs/common';
import type { PlatformDatabase } from '@livcoach/database';
import {
  ConflictApiException,
  NotFoundApiException,
  UnprocessableApiException,
} from '../../../common/api-exception.js';
import {
  type BrandingDto,
  type BrandingOutcome,
  logoPath,
  deriveBranding,
  requireValidBranding,
} from '../../../common/branding.js';
import { PLATFORM_DATABASE } from '../../../infrastructure/tokens.js';
import { AuditService } from '../../audit/public/audit.service.js';

export interface TenantBranding {
  tenantId: string;
  name: string;
  /** `null`: geen (geldige) huisstijl ingesteld; de client gebruikt het platformthema. */
  branding: BrandingDto | null;
  /** Relatief pad van het logo (`/api/v1/public/tenants/...`); `null`: geen logo. */
  logoUrl: string | null;
}

/**
 * Tenantbranding (D-116, D-119, D-126): de primaire kleur is de enige invoer. De afleiding staat in
 * `@livcoach/design-system`; hier alleen opslag, validatie bij wijzigen en levering. Instellen kan
 * alleen via de Control Plane (platformrol) en deze service gebruikt daarom uitsluitend de platformdatabase
 * (D-061); de tenant leest de eigen branding via `TenantBrandingService`.
 */
@Injectable()
export class BrandingService {
  constructor(
    @Inject(PLATFORM_DATABASE) private readonly platformDb: PlatformDatabase,
    private readonly audit: AuditService,
  ) {}

  /**
   * Koppelt een logobestand (identifier uit Files) aan de onderneming, of ontkoppelt het (`null`).
   * Tenants kent Files niet: de database bewaakt dat het een beschikbaar logobestand van deze
   * onderneming is (FK + trigger `tenant_branding_logo_guard`). Geeft het vorige bestand terug zodat
   * de aanroeper het kan opruimen.
   */
  async setLogoFileId(
    tenantId: string,
    fileId: string | null,
    adminId: string,
  ): Promise<{ previousFileId: string | null }> {
    try {
      return await this.platformDb.transaction(async (tx) => {
        const branding = await tx.tenantBranding.findUnique({
          where: { tenantId },
          select: { logoFileId: true },
        });
        if (!branding) {
          throw new ConflictApiException(
            'branding_missing',
            'Stel eerst een huisstijl in voordat een logo wordt gekoppeld.',
          );
        }
        const previous = branding.logoFileId;
        if (previous !== fileId) {
          await tx.tenantBranding.update({ where: { tenantId }, data: { logoFileId: fileId } });
          await this.audit.log(tx, tenantId, {
            actor: { type: 'platform_admin', id: adminId },
            action: fileId ? 'platform.tenant.logo.set' : 'platform.tenant.logo.removed',
            target: { type: 'tenant', id: tenantId },
            metadata: { from: previous, to: fileId },
          });
        }
        return { previousFileId: previous === fileId ? null : previous };
      });
    } catch (error) {
      // Check-violation van de trigger (geen beschikbaar logo) of FK-fout (ander of onbekend bestand).
      const e = error as { code?: string; message?: string; meta?: { code?: string } };
      if (
        e.code === 'P2003' ||
        e.meta?.code === '23514' ||
        e.meta?.code === '23503' ||
        /beschikbaar logobestand|tenant_branding_tenant_id_logo_file_id_fkey/u.test(e.message ?? '')
      ) {
        throw new UnprocessableApiException(
          'invalid_logo',
          'Dit bestand is geen beschikbaar logo van deze onderneming.',
        );
      }
      throw error;
    }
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
      const logoFileId = (
        await tx.tenantBranding.findUnique({ where: { tenantId }, select: { logoFileId: true } })
      )?.logoFileId;
      return {
        tenantId,
        name: tenant.name,
        branding: next,
        logoUrl: logoPath(tenantId, logoFileId),
      };
    });
  }
}
