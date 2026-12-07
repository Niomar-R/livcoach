import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { TenantsModule } from '../tenants/tenants.module.js';
import { FilesController } from './api/files.controller.js';
import { PlatformLogoController, PublicLogoController } from './api/logo.controller.js';
import { FileService } from './application/file.service.js';
import { GrantService } from './application/grant.service.js';
import { LogoDeliveryService } from './application/logo-delivery.service.js';
import { LogoService } from './application/logo.service.js';
import { OBJECT_STORAGE, S3ObjectStorage } from './infrastructure/object-storage.js';

/**
 * Module Files (P2.1): bestandsmetadata, ondertekende up- en download, verleningen en het logo van een
 * onderneming. Hangt af van Access Control (rechten, global) en gebruikt de publieke interface van
 * Identity en Tenants; Tenants kent Files niet (SAAS_ARCHITECTURE.md §2.3).
 */
@Module({
  imports: [AuditModule, IdentityModule, TenantsModule],
  controllers: [FilesController, PlatformLogoController, PublicLogoController],
  providers: [
    FileService,
    GrantService,
    LogoService,
    LogoDeliveryService,
    S3ObjectStorage,
    { provide: OBJECT_STORAGE, useExisting: S3ObjectStorage },
  ],
  exports: [FileService],
})
export class FilesModule {}
