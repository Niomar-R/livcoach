import { Inject, Injectable } from '@nestjs/common';
import type { PlatformDatabase, PlatformTransaction } from '@livcoach/database';
import { MODULE_KEYS, type ModuleKey } from '@livcoach/domain';
import {
  ConflictApiException,
  NotFoundApiException,
  UnprocessableApiException,
} from '../../../common/api-exception.js';
import { type Page, type PageQueryDto, paginate } from '../../../common/pagination.js';
import { PLATFORM_DATABASE } from '../../../infrastructure/tokens.js';
import { AuditService } from '../../audit/public/audit.service.js';
import { EntitlementCache } from './entitlement-cache.js';
import { type ModuleStatus, toModuleStatuses } from './entitlement.service.js';

export type SubscriptionStatus = 'trialing' | 'active' | 'canceled';

export interface PlanView {
  id: string;
  name: string;
  /** Centen. `null`: nog niet vastgesteld (D-108). */
  priceCents: number | null;
  currency: string;
  billingPeriod: 'monthly' | 'yearly' | null;
  includedModules: ModuleKey[];
  limits: unknown;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface PlanInput {
  name?: string;
  priceCents?: number | null;
  currency?: string;
  billingPeriod?: 'monthly' | 'yearly' | null;
  includedModules?: ModuleKey[];
  limits?: Record<string, unknown>;
  isActive?: boolean;
}

export interface SubscriptionView {
  tenantId: string;
  planId: string;
  planName: string;
  status: SubscriptionStatus;
  modules: ModuleStatus[];
}

interface PlanRow {
  id: string;
  name: string;
  priceCents: bigint | null;
  currency: string;
  billingPeriod: string | null;
  includedModules: string[];
  limits: unknown;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const toPlanView = (p: PlanRow): PlanView => ({
  id: p.id,
  name: p.name,
  priceCents: p.priceCents === null ? null : Number(p.priceCents),
  currency: p.currency,
  billingPeriod: p.billingPeriod as PlanView['billingPeriod'],
  includedModules: p.includedModules as ModuleKey[],
  limits: p.limits,
  isActive: p.isActive,
  createdAt: p.createdAt,
  updatedAt: p.updatedAt,
});

/**
 * Beheer van abonnementsplannen, abonnementen en wat het abonnement toestaat (platformrol, D-061).
 * Elke handeling komt in `audit_logs`; elke wijziging van entitlements schrijft in dezelfde transactie
 * het outbox-event `subscriptions.entitlement.changed` en maakt na de commit de cache ongeldig.
 */
@Injectable()
export class PlatformSubscriptionService {
  constructor(
    @Inject(PLATFORM_DATABASE) private readonly db: PlatformDatabase,
    private readonly entitlements: EntitlementCache,
    private readonly audit: AuditService,
  ) {}

  async listPlans(query: PageQueryDto): Promise<Page<PlanView>> {
    const page = await paginate(
      query,
      (args) =>
        this.db.transaction((tx) =>
          tx.subscriptionPlan.findMany({ ...args, orderBy: { id: 'asc' } }),
        ),
      () => this.db.transaction((tx) => tx.subscriptionPlan.count()),
    );
    return { ...page, items: page.items.map(toPlanView) };
  }

  async createPlan(
    input: Required<Pick<PlanInput, 'name' | 'includedModules'>> & PlanInput,
    adminId: string,
  ): Promise<PlanView> {
    const plan = await this.guardUniqueName(() =>
      this.db.transaction(async (tx) => {
        const created = await tx.subscriptionPlan.create({
          data: {
            name: input.name,
            priceCents: input.priceCents ?? null,
            currency: input.currency ?? 'EUR',
            billingPeriod: input.billingPeriod ?? null,
            includedModules: input.includedModules,
            limits: (input.limits ?? {}) as object,
            isActive: input.isActive ?? true,
          },
        });
        await this.audit.log(tx, null, {
          actor: { type: 'platform_admin', id: adminId },
          action: 'platform.plan.created',
          target: { type: 'subscription_plan', id: created.id },
          metadata: { name: created.name, includedModules: created.includedModules },
        });
        return created;
      }),
    );
    return toPlanView(plan);
  }

  async updatePlan(id: string, input: PlanInput, adminId: string): Promise<PlanView> {
    const plan = await this.guardUniqueName(() =>
      this.db.transaction(async (tx) => {
        const existing = await tx.subscriptionPlan.findUnique({
          where: { id },
          select: { id: true },
        });
        if (!existing) throw new NotFoundApiException();
        const updated = await tx.subscriptionPlan.update({
          where: { id },
          data: {
            ...(input.name === undefined ? {} : { name: input.name }),
            ...(input.priceCents === undefined ? {} : { priceCents: input.priceCents }),
            ...(input.currency === undefined ? {} : { currency: input.currency }),
            ...(input.billingPeriod === undefined ? {} : { billingPeriod: input.billingPeriod }),
            ...(input.includedModules === undefined
              ? {}
              : { includedModules: input.includedModules }),
            ...(input.limits === undefined ? {} : { limits: input.limits as object }),
            ...(input.isActive === undefined ? {} : { isActive: input.isActive }),
          },
        });
        await this.audit.log(tx, null, {
          actor: { type: 'platform_admin', id: adminId },
          action: 'platform.plan.updated',
          target: { type: 'subscription_plan', id },
          metadata: { fields: Object.keys(input) },
        });
        return updated;
      }),
    );
    return toPlanView(plan);
  }

  /** Een naam die al bestaat komt uit op de unieke index (Prisma P2002): 409 in plaats van 500. */
  private async guardUniqueName<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') {
        throw new ConflictApiException('plan_name_taken', 'Er bestaat al een plan met deze naam.');
      }
      throw error;
    }
  }

  /**
   * Wijst een plan toe binnen een lopende platformtransactie (ook gebruikt bij het aanmaken van een
   * onderneming): abonnement bijwerken of aanmaken, `enabled_by_plan` per module vanuit het plan,
   * outbox-event. De uitschakel-vlag van de onderneming blijft ongemoeid. Bij status `canceled`
   * staat het abonnement geen enkele module toe. De aanroeper maakt na de commit de cache ongeldig.
   */
  async assignPlanIn(
    tx: PlatformTransaction,
    tenantId: string,
    plan: { id: string; includedModules: string[] },
    status: SubscriptionStatus,
  ): Promise<void> {
    await tx.subscription.upsert({
      where: { tenantId },
      create: { tenantId, planId: plan.id, status },
      update: { planId: plan.id, status },
    });
    for (const moduleKey of MODULE_KEYS) {
      const enabledByPlan = status !== 'canceled' && plan.includedModules.includes(moduleKey);
      await tx.moduleEntitlement.upsert({
        where: { tenantId_moduleKey: { tenantId, moduleKey } },
        create: { tenantId, moduleKey, enabledByPlan },
        update: { enabledByPlan },
      });
    }
    await this.db.emitEntitlementChanged(tx, tenantId);
  }

  async assignPlan(
    tenantId: string,
    input: { planId: string; status: SubscriptionStatus },
    adminId: string,
  ): Promise<SubscriptionView> {
    const view = await this.db.transaction(async (tx) => {
      const tenant = await tx.tenant.findUnique({ where: { id: tenantId }, select: { id: true } });
      if (!tenant) throw new NotFoundApiException();
      const plan = await tx.subscriptionPlan.findUnique({ where: { id: input.planId } });
      if (!plan?.isActive) {
        throw new UnprocessableApiException(
          'invalid_plan',
          'Het plan bestaat niet of is niet actief.',
        );
      }
      await this.assignPlanIn(tx, tenantId, plan, input.status);
      await this.audit.log(tx, tenantId, {
        actor: { type: 'platform_admin', id: adminId },
        action: 'platform.subscription.assigned',
        target: { type: 'tenant', id: tenantId },
        metadata: { planId: plan.id, planName: plan.name, status: input.status },
      });
      return this.viewIn(tx, tenantId);
    });
    await this.entitlements.invalidate(tenantId);
    return view;
  }

  /** Zet `enabled_by_plan` per module (handmatige uitzondering op het plan) voor één onderneming. */
  async setEntitlements(
    tenantId: string,
    changes: { key: ModuleKey; enabledByPlan: boolean }[],
    adminId: string,
  ): Promise<SubscriptionView> {
    const view = await this.db.transaction(async (tx) => {
      const sub = await tx.subscription.findUnique({ where: { tenantId }, select: { id: true } });
      if (!sub) {
        const tenant = await tx.tenant.findUnique({
          where: { id: tenantId },
          select: { id: true },
        });
        if (!tenant) throw new NotFoundApiException();
        throw new UnprocessableApiException(
          'no_subscription',
          'Wijs eerst een abonnement toe voordat u entitlements instelt.',
        );
      }
      for (const { key, enabledByPlan } of changes) {
        await tx.moduleEntitlement.upsert({
          where: { tenantId_moduleKey: { tenantId, moduleKey: key } },
          create: { tenantId, moduleKey: key, enabledByPlan },
          update: { enabledByPlan },
        });
      }
      await this.db.emitEntitlementChanged(tx, tenantId);
      await this.audit.log(tx, tenantId, {
        actor: { type: 'platform_admin', id: adminId },
        action: 'platform.entitlements.changed',
        target: { type: 'tenant', id: tenantId },
        metadata: { changes },
      });
      return this.viewIn(tx, tenantId);
    });
    await this.entitlements.invalidate(tenantId);
    return view;
  }

  /** Abonnement en modulestatus van een onderneming, binnen een platformtransactie. */
  async viewIn(tx: PlatformTransaction, tenantId: string): Promise<SubscriptionView> {
    const [sub, rows] = await Promise.all([
      tx.subscription.findUnique({
        where: { tenantId },
        select: { planId: true, status: true, plan: { select: { name: true } } },
      }),
      tx.moduleEntitlement.findMany({
        where: { tenantId },
        select: { moduleKey: true, enabledByPlan: true, enabledByTenant: true },
      }),
    ]);
    return {
      tenantId,
      planId: sub?.planId ?? '',
      planName: sub?.plan.name ?? '',
      status: (sub?.status ?? 'canceled') as SubscriptionStatus,
      modules: toModuleStatuses(rows),
    };
  }
}
