import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { FilesModule } from '../files/files.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { ClientsController } from './api/clients.controller.js';
import { CrmFormsController } from './api/forms.controller.js';
import { PackagesController } from './api/packages.controller.js';
import { CrmSelfController } from './api/self.controller.js';
import { ClientDetailsService } from './application/client-details.service.js';
import { ClientInvitationService } from './application/client-invitation.service.js';
import { ClientService } from './application/client.service.js';
import { ConsentService } from './application/consent.service.js';
import { CrmPrivacyService } from './application/crm-privacy.service.js';
import { DocumentService } from './application/document.service.js';
import { IntakeService } from './application/intake.service.js';
import { PackageService } from './application/package.service.js';
import { SelfService } from './application/self.service.js';
import { ClientDirectory } from './public/client-directory.js';

/**
 * Module CRM (P2.2): klantdossiers, intake, doelen, notities, documenten, voorkeuren, toestemmingen en
 * statusgeschiedenis, plus pakketten en hun koppeling aan klanten (P2.3, D-117). Hangt af van Files (documenten), Identity (uitnodigen; CRM meldt zich aan als haak bij
 * het accepteren van een klantuitnodiging) en Audit. Biedt `CrmPrivacyService` (export en wissen) aan de
 * toekomstige Privacy-module (D-124).
 */
@Module({
  imports: [AuditModule, FilesModule, IdentityModule],
  controllers: [ClientsController, CrmFormsController, CrmSelfController, PackagesController],
  providers: [
    ClientService,
    ClientDetailsService,
    IntakeService,
    DocumentService,
    ConsentService,
    ClientInvitationService,
    SelfService,
    PackageService,
    ClientDirectory,
    CrmPrivacyService,
  ],
  exports: [CrmPrivacyService, ClientDirectory],
})
export class CrmModule {}
