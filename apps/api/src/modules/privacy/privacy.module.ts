import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { CrmModule } from '../crm/crm.module.js';
import { FilesModule } from '../files/files.module.js';
import { SchedulingModule } from '../scheduling/scheduling.module.js';
import { PrivacyController } from './api/privacy.controller.js';
import { DeletionService } from './application/deletion.service.js';
import { ExportRunner } from './application/export-runner.js';
import { ExportService } from './application/export.service.js';

/**
 * Module Privacy (P2.5, D-124, D-136): inzage (export) en verwijdering van klantgegevens. Orkestreert via de publieke
 * interfaces van CRM (`ClientDataPort`, `ClientDirectory`), Scheduling (`ClientAppointmentsPort`) en Files; raakt geen
 * tabel van een andere module aan. De eigen tabellen zijn `data_export_jobs`, `data_deletion_jobs` en
 * `data_erasure_ledger`. Het fysiek wissen draait in `services/workers` (rol `livcoach_worker`), nooit in de API.
 */
@Module({
  imports: [AuditModule, CrmModule, FilesModule, SchedulingModule],
  controllers: [PrivacyController],
  providers: [ExportService, ExportRunner, DeletionService],
})
export class PrivacyModule {}
