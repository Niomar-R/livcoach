import { Inject, Injectable } from '@nestjs/common';
import type { AppDatabase } from '@livcoach/database';
import { NotFoundApiException } from '../../../common/api-exception.js';
import { APP_DATABASE } from '../../../infrastructure/tokens.js';
import { type GoalView, toGoalView } from './client-details.service.js';
import { type ProfileView, toProfileView } from './client.service.js';
import type { ClientRow } from './support.js';

export interface OwnDossierView {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string | null;
  intakeAvailable: boolean;
  profile: ProfileView | null;
  goals: GoalView[];
}

/**
 * Object-policy voor de rol klant (laag 5, IDENTITY_ACCESS.md §7.1): de klant is bepaald door de geverifieerde
 * sessie (`clients.user_id = sessiegebruiker`), nooit door een id uit het verzoek. Een klant ziet zijn naam en
 * contactgegevens, profiel en doelen; nooit coachnotities, voorkeuren, status, statusgeschiedenis of
 * uitnodigingen. Intake, documenten en toestemmingen volgen hun eigen regels (zie de betreffende services).
 */
@Injectable()
export class SelfService {
  constructor(@Inject(APP_DATABASE) private readonly db: AppDatabase) {}

  /** Het eigen, niet-gearchiveerde dossier; anders 404 (ook voor personeel zonder dossier). */
  ownClient(tenantId: string, userId: string): Promise<ClientRow> {
    return this.db.withTenant(tenantId, async (tx) => {
      const client = await tx.client.findFirst({ where: { tenantId, userId } });
      if (!client || client.archivedAt) throw new NotFoundApiException();
      return client;
    });
  }

  async me(tenantId: string, userId: string): Promise<OwnDossierView> {
    return this.db.withTenant(tenantId, async (tx) => {
      const client = await tx.client.findFirst({ where: { tenantId, userId } });
      if (!client || client.archivedAt) throw new NotFoundApiException();
      const profile = await tx.clientProfile.findFirst({
        where: { tenantId, clientId: client.id },
      });
      const goals = await tx.clientGoal.findMany({
        where: { tenantId, clientId: client.id, archivedAt: null },
        orderBy: { id: 'asc' },
      });
      return {
        id: client.id,
        firstName: client.firstName,
        lastName: client.lastName,
        email: client.email,
        phone: client.phone,
        intakeAvailable: client.intakeOpenForClient,
        profile: profile ? toProfileView(profile) : null,
        goals: goals.map(toGoalView),
      };
    });
  }
}
