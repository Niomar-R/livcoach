import type { Readable } from 'node:stream';
import { Inject, Injectable } from '@nestjs/common';
import type { AppDatabase } from '@livcoach/database';
import { NotFoundApiException } from '../../../common/api-exception.js';
import type { AppConfig } from '../../../config/app-config.js';
import { RateLimiter } from '../../../infrastructure/rate-limiter.js';
import { APP_CONFIG, APP_DATABASE } from '../../../infrastructure/tokens.js';
import { AuditService } from '../../audit/public/audit.service.js';
import { enforceRateLimit } from '../../identity/application/rate-limit.helper.js';
import { OBJECT_STORAGE, type ObjectStoragePort } from '../infrastructure/object-storage.js';

export interface LogoDelivery {
  mimeType: string;
  sizeBytes: number;
  etag: string;
  /** `null` bij een ongewijzigde versie (304): de inhoud hoeft niet te worden gelezen. */
  body: Readable | null;
}

/**
 * Publieke levering van het logo (vóór en na het inloggen), via de API als proxy. Een logo is
 * bedoeld om op het inlogscherm te staan en is dus geen geheim, maar het wordt alleen geleverd als
 * `fileId` het HUIDIGE, beschikbare (schoon gescande) logo van die onderneming is; elk ander bestand,
 * ook in dezelfde onderneming, geeft 404. De opslag blijft privé en nergens ontstaat een openbare
 * bucket of URL (D-030). Het bestand-id in het pad maakt de respons per versie onveranderlijk
 * cachebaar (zie de controller).
 */
@Injectable()
export class LogoDeliveryService {
  constructor(
    @Inject(APP_DATABASE) private readonly db: AppDatabase,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStoragePort,
    private readonly limiter: RateLimiter,
    private readonly audit: AuditService,
  ) {}

  async deliver(
    tenantId: string,
    fileId: string,
    ip: string | null,
    ifNoneMatch: string | undefined,
  ): Promise<LogoDelivery> {
    await enforceRateLimit(
      this.limiter,
      this.audit,
      'logo-ip',
      ip ?? 'unknown',
      this.config.rateLimits.logoIp,
      {},
    );
    const logo = await this.db.lookupTenantLogo(tenantId, fileId);
    if (!logo?.checksum) throw new NotFoundApiException();
    const etag = `"${logo.checksum}"`;
    if (ifNoneMatch && ifNoneMatch.split(',').some((v) => v.trim() === etag)) {
      return { mimeType: logo.mimeType, sizeBytes: logo.sizeBytes, etag, body: null };
    }
    return {
      mimeType: logo.mimeType,
      sizeBytes: logo.sizeBytes,
      etag,
      body: await this.storage.read(logo.storageKey),
    };
  }
}
