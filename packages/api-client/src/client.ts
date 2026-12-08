import { CookieTransport, enc, type ClientOptions } from './transport.js';
import type {
  AuditLogEntry,
  AuditQuery,
  BrandingPreview,
  CreatePlanInput,
  CreateTenantInput,
  Dashboard,
  FileStatusResult,
  ListTenantsQuery,
  LogoState,
  LogoUploadInput,
  LoginResult,
  ModuleKey,
  Page,
  PageQuery,
  Plan,
  PlatformMe,
  PlatformUser,
  SecurityEventEntry,
  SecurityEventsQuery,
  Subscription,
  SubscriptionStatus,
  TenantBranding,
  TenantCreated,
  TenantDetail,
  TenantListItem,
  TenantStatusResult,
  UpdatePlanInput,
  UploadRegistered,
} from './types.js';

export type PlatformClientOptions = ClientOptions;

const PLATFORM_PROFILE = {
  csrfCookies: ['__Host-lc_pcsrf', 'lc_pcsrf'],
  refreshPath: '/api/v1/platform/auth/refresh',
  lastRefreshKey: 'lc.platform.lastRefresh',
  lockName: 'lc-platform-refresh',
};

/**
 * Typed client voor de Control Plane (cookiemodus, IDENTITY_ACCESS.md §14). De tokens staan in
 * HttpOnly-cookies en zijn voor JavaScript onzichtbaar; de client leest alleen het CSRF-cookie en stuurt
 * dat mee als `X-CSRF-Token` op wijzigende verzoeken. Bij 401 probeert hij één keer de sessie te
 * verversen en het verzoek te herhalen; lukt dat niet, dan meldt hij `onSessionExpired`.
 *
 * Verversen draait nooit parallel: binnen een tabblad is het één vlucht (`inFlight`), tussen tabbladen
 * serialiseert een Web Lock het. Het verversingstoken roteert en hergebruik trekt de sessie in; een
 * tweede tabblad dat net verversd heeft hoeft dus niet nogmaals (`refreshGraceMs`).
 */
export class PlatformClient extends CookieTransport {
  constructor(options: PlatformClientOptions = {}) {
    super(options, PLATFORM_PROFILE);
  }

  /** Inloggen met wachtwoord en TOTP. Zet de cookies; de body bevat alleen de beheerder. */
  async login(input: { email: string; password: string; totp: string }): Promise<LoginResult> {
    const result = await this.request<LoginResult>('POST', '/api/v1/platform/auth/login', {
      body: input,
      retry: false,
    });
    this.markRefreshed(this.now());
    return result;
  }

  async logout(): Promise<void> {
    await this.request<void>('POST', '/api/v1/platform/auth/logout', { body: {}, retry: false });
    // Een volgende sessie begint zonder 'recent ververst'-aanname.
    this.markRefreshed(0);
  }

  me(): Promise<PlatformMe> {
    return this.request('GET', '/api/v1/platform/auth/me');
  }

  // --- overzicht -----------------------------------------------------------------------------

  dashboard(): Promise<Dashboard> {
    return this.request('GET', '/api/v1/platform/dashboard');
  }

  // --- ondernemingen -------------------------------------------------------------------------

  listTenants(query: ListTenantsQuery = {}): Promise<Page<TenantListItem>> {
    return this.request('GET', '/api/v1/platform/tenants', { query: { ...query } });
  }

  getTenant(tenantId: string): Promise<TenantDetail> {
    return this.request('GET', `/api/v1/platform/tenants/${enc(tenantId)}`);
  }

  /** Vraagt om een `Idempotency-Key`: dezelfde sleutel bij een herhaling geeft hetzelfde antwoord. */
  createTenant(input: CreateTenantInput, idempotencyKey: string): Promise<TenantCreated> {
    return this.request('POST', '/api/v1/platform/tenants', {
      body: input,
      headers: { 'Idempotency-Key': idempotencyKey },
    });
  }

  changeTenantStatus(
    tenantId: string,
    action: 'activate' | 'block' | 'close',
  ): Promise<TenantStatusResult> {
    return this.request('POST', `/api/v1/platform/tenants/${enc(tenantId)}/${action}`, {
      body: {},
    });
  }

  // --- huisstijl -----------------------------------------------------------------------------

  previewBranding(primaryColor: string): Promise<BrandingPreview> {
    return this.request('POST', '/api/v1/platform/branding/preview', { body: { primaryColor } });
  }

  setPrimaryColor(tenantId: string, primaryColor: string): Promise<TenantBranding> {
    return this.request('PUT', `/api/v1/platform/tenants/${enc(tenantId)}/branding`, {
      body: { primaryColor },
    });
  }

  // --- logo ----------------------------------------------------------------------------------

  registerLogoUpload(tenantId: string, input: LogoUploadInput): Promise<UploadRegistered> {
    return this.request('POST', `/api/v1/platform/tenants/${enc(tenantId)}/logo/uploads`, {
      body: input,
    });
  }

  /** Meldt de upload als voltooid; de controle (virus, type, afmetingen) loopt asynchroon. */
  completeLogoUpload(tenantId: string, fileId: string): Promise<FileStatusResult> {
    return this.request(
      'POST',
      `/api/v1/platform/tenants/${enc(tenantId)}/logo/uploads/${enc(fileId)}/complete`,
      { body: {} },
    );
  }

  getLogoUploadStatus(tenantId: string, fileId: string): Promise<FileStatusResult> {
    return this.request(
      'GET',
      `/api/v1/platform/tenants/${enc(tenantId)}/logo/uploads/${enc(fileId)}`,
    );
  }

  setLogo(tenantId: string, fileId: string): Promise<LogoState> {
    return this.request('PUT', `/api/v1/platform/tenants/${enc(tenantId)}/logo`, {
      body: { fileId },
    });
  }

  removeLogo(tenantId: string): Promise<void> {
    return this.request('DELETE', `/api/v1/platform/tenants/${enc(tenantId)}/logo`);
  }

  // --- abonnementen --------------------------------------------------------------------------

  listPlans(query: PageQuery = {}): Promise<Page<Plan>> {
    return this.request('GET', '/api/v1/platform/subscription-plans', { query: { ...query } });
  }

  createPlan(input: CreatePlanInput): Promise<Plan> {
    return this.request('POST', '/api/v1/platform/subscription-plans', { body: input });
  }

  updatePlan(id: string, input: UpdatePlanInput): Promise<Plan> {
    return this.request('PATCH', `/api/v1/platform/subscription-plans/${enc(id)}`, { body: input });
  }

  assignPlan(
    tenantId: string,
    input: { planId: string; status?: SubscriptionStatus },
  ): Promise<Subscription> {
    return this.request('PUT', `/api/v1/platform/tenants/${enc(tenantId)}/subscription`, {
      body: input,
    });
  }

  setEntitlements(
    tenantId: string,
    modules: { key: ModuleKey; enabledByPlan: boolean }[],
  ): Promise<Subscription> {
    return this.request('PUT', `/api/v1/platform/tenants/${enc(tenantId)}/entitlements`, {
      body: { modules },
    });
  }

  // --- accounts ------------------------------------------------------------------------------

  listUsers(
    tenantId: string,
    query: PageQuery & { status?: 'active' | 'deactivated' } = {},
  ): Promise<Page<PlatformUser>> {
    return this.request('GET', `/api/v1/platform/tenants/${enc(tenantId)}/users`, {
      query: { ...query },
    });
  }

  blockUser(tenantId: string, userId: string): Promise<{ sessionsRevoked: number }> {
    return this.request(
      'POST',
      `/api/v1/platform/tenants/${enc(tenantId)}/users/${enc(userId)}/block`,
      { body: {} },
    );
  }

  unblockUser(tenantId: string, userId: string): Promise<{ sessionsRevoked: number }> {
    return this.request(
      'POST',
      `/api/v1/platform/tenants/${enc(tenantId)}/users/${enc(userId)}/unblock`,
      { body: {} },
    );
  }

  startPasswordReset(tenantId: string, userId: string): Promise<void> {
    return this.request(
      'POST',
      `/api/v1/platform/tenants/${enc(tenantId)}/users/${enc(userId)}/password-reset`,
      { body: {} },
    );
  }

  // --- logboeken -----------------------------------------------------------------------------

  listAuditLogs(query: AuditQuery = {}): Promise<Page<AuditLogEntry>> {
    return this.request('GET', '/api/v1/platform/audit-logs', { query: { ...query } });
  }

  listSecurityEvents(query: SecurityEventsQuery = {}): Promise<Page<SecurityEventEntry>> {
    return this.request('GET', '/api/v1/platform/security-events', { query: { ...query } });
  }
}
