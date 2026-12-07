import { randomInt } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { PlatformDatabase, PlatformTransaction } from '@livcoach/database';
import { uuidv7 } from '@livcoach/domain';
import {
  ApiException,
  ConflictApiException,
  NotFoundApiException,
  UnprocessableApiException,
} from '../../../common/api-exception.js';
import {
  type BrandingDto,
  brandingForDisplay,
  logoPath,
  requireValidBranding,
} from '../../../common/branding.js';
import { type Page, type PageQueryDto, paginate } from '../../../common/pagination.js';
import {
  type IdempotencyContext,
  IdempotencyService,
  type IdempotentResult,
} from '../../../infrastructure/idempotency.js';
import { PLATFORM_DATABASE } from '../../../infrastructure/tokens.js';
import { AuditService } from '../../audit/public/audit.service.js';
import { OwnerInvitationService } from '../../identity/application/owner-invitation.service.js';
import { EntitlementCache } from '../../subscriptions/application/entitlement-cache.js';
import {
  type ModuleStatus,
  toModuleStatuses,
} from '../../subscriptions/application/entitlement.service.js';
import { PlatformSubscriptionService } from '../../subscriptions/application/platform-subscription.service.js';

export type TenantStatus = 'pending' | 'active' | 'suspended' | 'closed';

export interface TenantSummary {
  id: string;
  name: string;
  slug: string;
  loginCode: string;
  status: string;
  createdAt: string;
}

export interface TenantCreated {
  tenant: TenantSummary;
  primaryColor: string;
  planId: string;
  ownerInvitation: { id: string; expiresAt: string };
}

export interface TenantDetail extends TenantSummary {
  primaryColor: string | null;
  /** Afgeleide tokens van de huidige kleur; `null` als er geen (geldige) kleur is. */
  branding: BrandingDto | null;
  /** Relatief pad van het gekoppelde logo, of `null`. */
  logoUrl: string | null;
  logoFileId: string | null;
  planId: string | null;
  planName: string | null;
  subscriptionStatus: string | null;
  modules: ModuleStatus[];
  accountCount: number;
}

export interface CreateTenantInput {
  name: string;
  slug: string;
  loginCode?: string | undefined;
  primaryColor: string;
  planId: string;
  ownerEmail: string;
}

type Action = 'activate' | 'block' | 'close';

const ALLOWED_FROM: Record<Action, TenantStatus[]> = {
  activate: ['pending', 'suspended'],
  block: ['pending', 'active'],
  close: ['pending', 'active', 'suspended'],
};
const TARGET: Record<Action, TenantStatus> = {
  activate: 'active',
  block: 'suspended',
  close: 'closed',
};

/** Alfabet zonder verwarrende tekens (0/O, 1/I) voor de ondernemingscode. */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const generateLoginCode = (): string =>
  Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');

const summary = (t: {
  id: string;
  name: string;
  slug: string;
  loginCode: string;
  status: string;
  createdAt: Date;
}): TenantSummary => ({
  id: t.id,
  name: t.name,
  slug: t.slug,
  loginCode: t.loginCode,
  status: t.status,
  createdAt: t.createdAt.toISOString(),
});

export class TenantConflictException extends ConflictApiException {
  constructor(code: 'slug_taken' | 'login_code_taken') {
    super(
      code,
      code === 'slug_taken'
        ? 'Deze slug is al in gebruik.'
        : 'Deze ondernemingscode is al in gebruik.',
    );
  }
}

/**
 * Ondernemingen beheren in de Control Plane (platformrol, D-061): aanmaken, inzien, activeren,
 * blokkeren en sluiten. Alles in `audit_logs`; nooit dossiergegevens.
 */
@Injectable()
export class PlatformTenantService {
  constructor(
    @Inject(PLATFORM_DATABASE) private readonly db: PlatformDatabase,
    private readonly idempotency: IdempotencyService,
    private readonly ownerInvitations: OwnerInvitationService,
    private readonly subscriptions: PlatformSubscriptionService,
    private readonly entitlements: EntitlementCache,
    private readonly audit: AuditService,
  ) {}

  /**
   * Maakt in ÉÉN databasetransactie aan: onderneming, huisstijl (primaire kleur), systeemrollen met
   * standaardrechten, abonnement met entitlements en de uitnodiging van de eerste eigenaar (plus het
   * mail-event in de outbox), met de auditregel en de Idempotency-Key. Faalt één stap, dan bestaat er
   * niets. De onderneming start als `active`, zodat de uitnodiging bruikbaar is.
   */
  async create(
    input: CreateTenantInput,
    adminId: string,
    idem: IdempotencyContext | undefined,
  ): Promise<IdempotentResult<TenantCreated>> {
    // Contrast en formaat van de kleur worden vóór alles gecontroleerd (DS-03): 422, niets aangemaakt.
    const brand = requireValidBranding(input.primaryColor);
    const prepared = this.ownerInvitations.prepare({
      tenantName: input.name.trim(),
      email: input.ownerEmail,
    });
    const tenantId = uuidv7();
    let result: IdempotentResult<TenantCreated>;
    try {
      result = await this.idempotency.runInPlatform(this.db, adminId, idem, async (tx) => {
        const plan = await tx.subscriptionPlan.findUnique({ where: { id: input.planId } });
        if (!plan?.isActive) {
          throw new UnprocessableApiException(
            'invalid_plan',
            'Het plan bestaat niet of is niet actief.',
          );
        }
        const loginCode = input.loginCode?.trim() ?? generateLoginCode();
        const taken = await tx.tenant.findFirst({
          where: { OR: [{ slug: input.slug }, { loginCode }] },
          select: { slug: true },
        });
        if (taken)
          throw new TenantConflictException(
            taken.slug === input.slug ? 'slug_taken' : 'login_code_taken',
          );

        const tenant = await tx.tenant.create({
          data: {
            id: tenantId,
            name: input.name.trim(),
            slug: input.slug,
            loginCode,
            status: 'active',
          },
        });
        await tx.tenantBranding.create({ data: { tenantId, primaryColor: brand.primaryColor } });
        await this.db.createSystemRolesIn(tx, tenantId);
        await this.subscriptions.assignPlanIn(tx, tenantId, plan, 'active');
        await this.db.provisionOwnerInvitation(tx, { tenantId, ...prepared });
        await this.audit.log(tx, tenantId, {
          actor: { type: 'platform_admin', id: adminId },
          action: 'platform.tenant.created',
          target: { type: 'tenant', id: tenantId },
          metadata: {
            slug: tenant.slug,
            planId: plan.id,
            ownerInvitationId: prepared.invitationId,
          },
        });
        return {
          tenant: summary(tenant),
          primaryColor: brand.primaryColor,
          planId: plan.id,
          ownerInvitation: {
            id: prepared.invitationId,
            expiresAt: prepared.expiresAt.toISOString(),
          },
        };
      });
    } catch (error) {
      // Een gelijktijdige tweede aanmaak met dezelfde slug of code komt hier uit op de unieke index.
      if ((error as { code?: string }).code === 'P2002') {
        throw new ConflictApiException(
          'tenant_conflict',
          'Slug of ondernemingscode is al in gebruik.',
        );
      }
      throw error;
    }
    if (!result.replayed) await this.entitlements.invalidate(tenantId);
    return result;
  }

  list(
    query: PageQueryDto & { status?: string; search?: string },
  ): Promise<Page<TenantSummary & { planName: string | null }>> {
    const search = query.search?.trim();
    const where = {
      ...(query.status ? { status: query.status } : {}),
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' as const } },
              { slug: { contains: search, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };
    return this.db.transaction(async (tx) => {
      const page = await paginate(
        query,
        (args) =>
          tx.tenant.findMany({
            ...args,
            where,
            orderBy: { id: 'desc' },
            include: { subscription: { select: { plan: { select: { name: true } } } } },
          }),
        () => tx.tenant.count({ where }),
      );
      return {
        ...page,
        items: page.items.map((t) => ({
          ...summary(t),
          planName: t.subscription?.plan.name ?? null,
        })),
      };
    });
  }

  async get(tenantId: string): Promise<TenantDetail> {
    return this.db.transaction(async (tx) => {
      const tenant = await tx.tenant.findUnique({
        where: { id: tenantId },
        include: {
          branding: { select: { primaryColor: true, logoFileId: true } },
          subscription: {
            select: { planId: true, status: true, plan: { select: { name: true } } },
          },
        },
      });
      if (!tenant) throw new NotFoundApiException();
      const rows = await tx.moduleEntitlement.findMany({
        where: { tenantId },
        select: { moduleKey: true, enabledByPlan: true, enabledByTenant: true },
      });
      const accountCount = await tx.user.count({ where: { tenantId } });
      return {
        ...summary(tenant),
        primaryColor: tenant.branding?.primaryColor ?? null,
        branding: brandingForDisplay(tenant.branding?.primaryColor),
        logoFileId: tenant.branding?.logoFileId ?? null,
        logoUrl: logoPath(tenant.id, tenant.branding?.logoFileId),
        planId: tenant.subscription?.planId ?? null,
        planName: tenant.subscription?.plan.name ?? null,
        subscriptionStatus: tenant.subscription?.status ?? null,
        modules: toModuleStatuses(rows),
        accountCount,
      };
    });
  }

  /**
   * Activeren, blokkeren of sluiten. Blokkeren en sluiten trekken alle sessies van de onderneming in
   * (IDENTITY_ACCESS.md §5). Sluiten is definitief. Compare-and-set op de huidige status.
   */
  async changeStatus(
    tenantId: string,
    action: Action,
    adminId: string,
  ): Promise<TenantSummary & { sessionsRevoked: number }> {
    return this.db.transaction(async (tx) => {
      const current = await tx.tenant.findUnique({ where: { id: tenantId } });
      if (!current) throw new NotFoundApiException();
      const target = TARGET[action];
      if (current.status === target) return { ...summary(current), sessionsRevoked: 0 };
      if (!ALLOWED_FROM[action].includes(current.status as TenantStatus)) {
        throw new ApiException(
          HttpStatus.CONFLICT,
          current.status === 'closed' ? 'tenant_closed' : 'invalid_transition',
          `Een onderneming met status ${current.status} kan niet naar ${target}.`,
        );
      }
      const updated = await tx.tenant.updateMany({
        where: { id: tenantId, status: current.status },
        data: { status: target },
      });
      if (updated.count !== 1) {
        throw new ConflictApiException('invalid_transition', 'De status is intussen gewijzigd.');
      }
      const sessionsRevoked =
        action === 'activate' ? 0 : await this.revokeAllSessions(tx, tenantId, action);
      await this.audit.log(tx, tenantId, {
        actor: { type: 'platform_admin', id: adminId },
        action: `platform.tenant.${action === 'activate' ? 'activated' : action === 'block' ? 'blocked' : 'closed'}`,
        target: { type: 'tenant', id: tenantId },
        metadata: { from: current.status, to: target, sessionsRevoked },
      });
      return { ...summary({ ...current, status: target }), sessionsRevoked };
    });
  }

  private async revokeAllSessions(
    tx: PlatformTransaction,
    tenantId: string,
    action: Action,
  ): Promise<number> {
    const result = await tx.userSession.updateMany({
      where: { tenantId, revokedAt: null },
      data: {
        revokedAt: new Date(),
        revokedReason: action === 'close' ? 'tenant_closed' : 'tenant_blocked',
      },
    });
    return result.count;
  }
}
