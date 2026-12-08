import { Inject, Injectable } from '@nestjs/common';
import type { AppDatabase } from '@livcoach/database';
import { APP_DATABASE } from '../../../infrastructure/tokens.js';
import { AuditService } from '../../audit/public/audit.service.js';
import { ClientDirectory } from '../../crm/public/client-directory.js';
import type {
  ClientAppointmentsExport,
  ClientAppointmentsPort,
} from '../public/client-appointments-port.js';

/** Export van de afspraken van één klant (D-124); geen endpoint. Wissen staat hier bewust niet (zie de poort). */
@Injectable()
export class SchedulingPrivacyService implements ClientAppointmentsPort {
  constructor(
    @Inject(APP_DATABASE) private readonly db: AppDatabase,
    private readonly audit: AuditService,
    private readonly clients: ClientDirectory,
  ) {}

  exportClient(tenantId: string, clientId: string): Promise<ClientAppointmentsExport> {
    return this.db.withTenant(tenantId, async (tx) => {
      await this.clients.require(tx, tenantId, clientId);
      const rows = await tx.appointment.findMany({
        where: { tenantId, clientId },
        orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      });
      await this.audit.log(tx, tenantId, {
        actor: { type: 'system' },
        action: 'scheduling.client.exported',
        target: { type: 'client', id: clientId },
      });
      return {
        clientId,
        exportedAt: new Date().toISOString(),
        appointments: rows.map((a) => ({
          id: a.id,
          trainerUserId: a.trainerUserId,
          startsAt: a.startsAt.toISOString(),
          endsAt: a.endsAt.toISOString(),
          status: a.status,
          title: a.title,
          location: a.location,
          isOnline: a.isOnline,
          notes: a.notes,
          cancelledAt: a.cancelledAt?.toISOString() ?? null,
          completedAt: a.completedAt?.toISOString() ?? null,
          createdAt: a.createdAt.toISOString(),
        })),
      };
    });
  }
}
