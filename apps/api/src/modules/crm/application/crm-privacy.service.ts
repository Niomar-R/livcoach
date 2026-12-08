import { Inject, Injectable } from '@nestjs/common';
import type { AppDatabase } from '@livcoach/database';
import { APP_DATABASE } from '../../../infrastructure/tokens.js';
import { AuditService } from '../../audit/public/audit.service.js';
import type { ClientDataExport, ClientDataPort } from '../public/client-data-port.js';
import { iso, isoOrNull, requireClient, fromDateOnly } from './support.js';

/**
 * Implementatie van `ClientDataPort` (D-124): export van alles wat CRM van één klant bewaart, inclusief
 * notities en antwoorden, voor de Privacy-module (P2.5); geen endpoint. Wissen staat hier bewust niet: een
 * fysieke verwijdering is onomkeerbaar en loopt alleen via het verwijderproces in een worker
 * (`WorkerDatabase.eraseCrmClient`, de database-functie `crm_erase_client`); de API-rol mag die functie niet
 * uitvoeren.
 */
@Injectable()
export class CrmPrivacyService implements ClientDataPort {
  constructor(
    @Inject(APP_DATABASE) private readonly db: AppDatabase,
    private readonly audit: AuditService,
  ) {}

  exportClient(tenantId: string, clientId: string): Promise<ClientDataExport> {
    return this.db.withTenant(tenantId, async (tx) => {
      const client = await requireClient(tx, tenantId, clientId);
      const [profile, goals, preferences, notes, intakes, documents, consents, history, packages] =
        await Promise.all([
          tx.clientProfile.findFirst({ where: { tenantId, clientId } }),
          tx.clientGoal.findMany({ where: { tenantId, clientId }, orderBy: { id: 'asc' } }),
          tx.clientPreference.findMany({ where: { tenantId, clientId }, orderBy: { key: 'asc' } }),
          tx.clientNote.findMany({ where: { tenantId, clientId }, orderBy: { id: 'asc' } }),
          tx.clientIntake.findMany({
            where: { tenantId, clientId },
            orderBy: { id: 'asc' },
            include: { answers: { orderBy: { id: 'asc' } } },
          }),
          tx.clientDocument.findMany({ where: { tenantId, clientId }, orderBy: { id: 'asc' } }),
          tx.clientConsent.findMany({ where: { tenantId, clientId }, orderBy: { id: 'asc' } }),
          tx.clientStatusHistory.findMany({
            where: { tenantId, clientId },
            orderBy: { id: 'asc' },
          }),
          tx.clientPackage.findMany({ where: { tenantId, clientId }, orderBy: { id: 'asc' } }),
        ]);
      await this.audit.log(tx, tenantId, {
        actor: { type: 'system' },
        action: 'crm.client.exported',
        target: { type: 'client', id: clientId },
      });
      return {
        clientId,
        exportedAt: new Date().toISOString(),
        userId: client.userId,
        fileIds: documents.map((d) => d.fileId),
        data: {
          client: {
            id: client.id,
            firstName: client.firstName,
            lastName: client.lastName,
            email: client.email,
            phone: client.phone,
            status: client.status,
            intakeOpenForClient: client.intakeOpenForClient,
            archivedAt: isoOrNull(client.archivedAt),
            createdAt: iso(client.createdAt),
          },
          profile: profile
            ? {
                dateOfBirth: fromDateOnly(profile.dateOfBirth),
                sex: profile.sex,
                heightCm: profile.heightCm === null ? null : Number(profile.heightCm.toString()),
                addressLine: profile.addressLine,
                postalCode: profile.postalCode,
                city: profile.city,
                country: profile.country,
              }
            : null,
          goals: goals.map((g) => ({
            id: g.id,
            description: g.description,
            targetDate: fromDateOnly(g.targetDate),
            status: g.status,
            archivedAt: isoOrNull(g.archivedAt),
            createdAt: iso(g.createdAt),
          })),
          preferences: preferences.map((p) => ({ key: p.key, value: p.value })),
          notes: notes.map((n) => ({
            id: n.id,
            authorUserId: n.authorUserId,
            body: n.body,
            archivedAt: isoOrNull(n.archivedAt),
            createdAt: iso(n.createdAt),
          })),
          intakes: intakes.map((i) => ({
            id: i.id,
            formVersionId: i.formVersionId,
            status: i.status,
            submittedAt: isoOrNull(i.submittedAt),
            reviewedAt: isoOrNull(i.reviewedAt),
            answers: i.answers.map((a) => ({
              questionKey: a.questionKey,
              questionText: a.questionText,
              answerType: a.answerType,
              answer: a.answer,
              answerChoices: a.answerChoices,
            })),
          })),
          documents: documents.map((d) => ({
            id: d.id,
            title: d.title,
            fileId: d.fileId,
            visibleToClient: d.visibleToClient,
            archivedAt: isoOrNull(d.archivedAt),
          })),
          consents: consents.map((c) => ({
            id: c.id,
            consentType: c.consentType,
            version: c.version,
            source: c.source,
            grantedAt: iso(c.grantedAt),
            withdrawnAt: isoOrNull(c.withdrawnAt),
          })),
          statusHistory: history.map((h) => ({
            fromStatus: h.fromStatus,
            toStatus: h.toStatus,
            changedBy: h.changedBy,
            changedAt: iso(h.changedAt),
          })),
          packages: packages.map((p) => ({
            id: p.id,
            packageId: p.packageId,
            name: p.packageName,
            description: p.packageDescription,
            priceCents: Number(p.priceCents),
            currency: p.currency,
            durationDays: p.durationDays,
            startsOn: fromDateOnly(p.startsOn),
            endsOn: fromDateOnly(p.endsOn),
            status: p.status,
            endedAt: isoOrNull(p.endedAt),
            createdAt: iso(p.createdAt),
          })),
        },
      };
    });
  }
}
