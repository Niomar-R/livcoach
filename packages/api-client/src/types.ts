/**
 * Typen van de Control Plane-API (`/api/v1/platform`). Handmatig onderhouden en consistent met de
 * OpenAPI-specificatie van de API: de integratietest `openapi.int.test.ts` controleert dat elk pad uit
 * `API_OPERATIONS` in de specificatie voorkomt. Datums komen als ISO 8601-tekst over de lijn.
 */
export type TenantStatus = 'pending' | 'active' | 'suspended' | 'closed';
export type SubscriptionStatus = 'trialing' | 'active' | 'canceled';
export type ModuleKey =
  | 'crm'
  | 'training'
  | 'nutrition'
  | 'progress'
  | 'communication'
  | 'scheduling'
  | 'finance'
  | 'integrations';

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
  total?: number;
}

export interface PageQuery {
  limit?: number;
  cursor?: string;
  includeTotal?: boolean;
}

export interface Branding {
  primaryColor: string;
  /** Cachesleutel: verandert bij een andere kleur of nieuwe afleidingsregels. */
  version: string;
  derivationVersion: number;
  tokens: Record<string, string>;
}

export interface ContrastReport {
  primaryOnSurface: number;
  onPrimaryOnPrimary: number;
  onPrimaryOnHover: number;
  onPrimaryOnPressed: number;
  brandTextOnSurface: number;
  brandTextOnSubtle: number;
  focusOnSurface: number;
}

export interface BrandingPreview {
  valid: boolean;
  primaryColor: string;
  branding?: Branding;
  report?: ContrastReport;
  problem?: { contrast: number; required: number; suggestion: string };
}

export interface PlatformMe {
  adminId: string;
  email: string;
  sessionId: string;
}

export interface LoginResult {
  admin: { id: string; email: string };
  expiresIn: number;
}

export interface Dashboard {
  tenants: { pending: number; active: number; suspended: number; closed: number; total: number };
}

export interface TenantSummary {
  id: string;
  name: string;
  slug: string;
  loginCode: string;
  status: TenantStatus;
  createdAt: string;
}

export interface TenantListItem extends TenantSummary {
  planName: string | null;
}

export interface ModuleStatus {
  key: ModuleKey;
  enabled: boolean;
  allowedByPlan: boolean;
  enabledByTenant: boolean;
}

export interface TenantDetail extends TenantSummary {
  primaryColor: string | null;
  branding: Branding | null;
  /** Relatief pad van het huidige logo, of `null` zonder logo. */
  logoUrl: string | null;
  logoFileId: string | null;
  planId: string | null;
  planName: string | null;
  subscriptionStatus: SubscriptionStatus | null;
  modules: ModuleStatus[];
  accountCount: number;
}

export interface ListTenantsQuery extends PageQuery {
  status?: TenantStatus;
  search?: string;
}

export interface CreateTenantInput {
  name: string;
  slug: string;
  loginCode?: string;
  primaryColor: string;
  planId: string;
  ownerEmail: string;
}

export interface TenantCreated {
  tenant: TenantSummary;
  primaryColor: string;
  planId: string;
  ownerInvitation: { id: string; expiresAt: string };
}

export interface TenantStatusResult extends TenantSummary {
  sessionsRevoked: number;
}

export interface TenantBranding {
  tenantId: string;
  name: string;
  branding: Branding | null;
}

export interface Plan {
  id: string;
  name: string;
  priceCents: number | null;
  currency: string;
  billingPeriod: 'monthly' | 'yearly' | null;
  includedModules: ModuleKey[];
  limits: unknown;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreatePlanInput {
  name: string;
  includedModules: ModuleKey[];
  priceCents?: number;
  currency?: string;
  billingPeriod?: 'monthly' | 'yearly';
  isActive?: boolean;
}

export interface UpdatePlanInput {
  name?: string;
  priceCents?: number | null;
  currency?: string;
  billingPeriod?: 'monthly' | 'yearly' | null;
  includedModules?: ModuleKey[];
  isActive?: boolean;
}

export interface Subscription {
  tenantId: string;
  planId: string;
  planName: string;
  status: SubscriptionStatus;
  modules: ModuleStatus[];
}

export interface PlatformUser {
  id: string;
  email: string;
  status: string;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface AuditLogEntry {
  id: string;
  tenantId: string | null;
  actorType: string;
  actorId: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  metadata: unknown;
  ip: string | null;
  occurredAt: string;
}

export interface SecurityEventEntry {
  id: string;
  tenantId: string | null;
  eventType: string;
  actorType: string | null;
  userId: string | null;
  ip: string | null;
  metadata: unknown;
  occurredAt: string;
}

export interface AuditQuery extends PageQuery {
  tenantId?: string;
  action?: string;
  actorType?: 'user' | 'platform_admin' | 'system';
  /** ISO 8601, inclusief. */
  from?: string;
  /** ISO 8601, exclusief. */
  to?: string;
}

export interface SecurityEventsQuery extends PageQuery {
  tenantId?: string;
  eventType?: string;
  from?: string;
  to?: string;
}

export type FileStatus = 'pending_upload' | 'scanning' | 'available' | 'rejected' | 'deleted';

export interface LogoUploadInput {
  filename: string;
  contentType: 'image/png' | 'image/jpeg' | 'image/webp';
  sizeBytes: number;
}

export interface UploadTarget {
  url: string;
  method: 'PUT';
  /** Headers die exact zo mee moeten (ze zitten in de handtekening). */
  headers: Record<string, string>;
  expiresAt: string;
}

export interface UploadRegistered {
  fileId: string;
  upload: UploadTarget;
}

export interface FileStatusResult {
  id: string;
  status: FileStatus;
  purpose: string;
  mimeType: string;
  sizeBytes: number;
  originalName: string | null;
  scanResult: string | null;
  createdAt: string;
}

export interface LogoState {
  fileId: string | null;
  url: string | null;
}
