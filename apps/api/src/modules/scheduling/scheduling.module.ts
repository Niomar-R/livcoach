import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { CrmModule } from '../crm/crm.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { AppointmentsController, SchedulingSelfController } from './api/appointments.controller.js';
import { AppointmentService } from './application/appointment.service.js';
import { SchedulingPrivacyService } from './application/scheduling-privacy.service.js';

/**
 * Module Scheduling (P2.3, D-114): interne planning van de trainer en afspraken (`appointments`). Hangt af van CRM
 * (alleen via `ClientDirectory`; de tabel `clients` blijft van CRM), Identity (is de trainer actief personeel) en Audit.
 * Biedt `SchedulingPrivacyService` (export) aan de toekomstige Privacy-module (D-124). Geen herinneringen (P8).
 */
@Module({
  imports: [AuditModule, CrmModule, IdentityModule],
  controllers: [AppointmentsController, SchedulingSelfController],
  providers: [AppointmentService, SchedulingPrivacyService],
  exports: [SchedulingPrivacyService],
})
export class SchedulingModule {}
