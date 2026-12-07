import { ApiError } from './errors.js';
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
  UploadTarget,
} from './types.js';

interface CookieSource {
  cookie: string;
}

interface LockManagerLike {
  request<T>(name: string, callback: () => Promise<T>): Promise<T>;
}

export interface PlatformClientOptions {
  /** Basis-URL zonder `/api/v1`; leeg = zelfde oorsprong (via de proxy van de Control Plane). */
  baseUrl?: string;
  fetch?: typeof fetch;
  /** Namen van het leesbare CSRF-cookie, in volgorde van voorkeur (met en zonder `__Host-`-prefix). */
  csrfCookieNames?: string[];
  /** Waar `document.cookie` vandaan komt; standaard `globalThis.document`. */
  cookies?: () => CookieSource | undefined;
  /** Voor vernieuwen over tabbladen heen (Web Locks API); standaard `navigator.locks`. */
  locks?: () => LockManagerLike | undefined;
  /** Opslag voor het tijdstip van de laatste verversing (tabbladen delen die); standaard `localStorage`. */
  storage?: () =>
    { getItem(k: string): string | null; setItem(k: string, v: string): void } | undefined;
  /** Wordt aangeroepen als de sessie niet te herstellen is (verlopen, ingetrokken). */
  onSessionExpired?: () => void;
  /** Minimale tijd tussen twee verversingen van dezelfde sessie, in ms. */
  refreshGraceMs?: number;
  now?: () => number;
}

const DEFAULT_CSRF_COOKIES = ['__Host-lc_pcsrf', 'lc_pcsrf'];
const LAST_REFRESH_KEY = 'lc.platform.lastRefresh';
const LOCK_NAME = 'lc-platform-refresh';

type Query = Record<string, string | number | boolean | undefined>;

function toQuery(query: Query | undefined): string {
  if (!query) return '';
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== '') params.set(key, String(value));
  }
  const text = params.toString();
  return text ? `?${text}` : '';
}

const enc = encodeURIComponent;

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
export class PlatformClient {
  private readonly baseUrl: string;
  private readonly doFetch: typeof fetch;
  private inFlight: Promise<boolean> | null = null;
  private readonly graceMs: number;

  constructor(private readonly options: PlatformClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? '').replace(/\/$/u, '');
    this.doFetch = options.fetch ?? ((...args) => globalThis.fetch(...args));
    this.graceMs = options.refreshGraceMs ?? 10_000;
  }

  // --- transport -----------------------------------------------------------------------------

  private csrfToken(): string | undefined {
    const source = this.options.cookies?.() ?? (globalThis as { document?: CookieSource }).document;
    const header = source?.cookie ?? '';
    const names = this.options.csrfCookieNames ?? DEFAULT_CSRF_COOKIES;
    for (const name of names) {
      for (const part of header.split(';')) {
        const pair = part.trim();
        if (pair.startsWith(`${name}=`)) return pair.slice(name.length + 1);
      }
    }
    return undefined;
  }

  private async send(
    method: string,
    path: string,
    body: unknown,
    extra: Record<string, string> = {},
  ): Promise<Response> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'X-Auth-Mode': 'cookie',
      ...extra,
    };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (method !== 'GET' && method !== 'HEAD') {
      const csrf = this.csrfToken();
      if (csrf) headers['X-CSRF-Token'] = csrf;
    }
    try {
      return await this.doFetch(`${this.baseUrl}${path}`, {
        method,
        headers,
        credentials: 'same-origin',
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      throw new ApiError(0, 'network_error', 'De server is niet bereikbaar. Probeer het opnieuw.');
    }
  }

  private async parseError(res: Response): Promise<ApiError> {
    let code = 'http_error';
    let message = `Het verzoek is mislukt (${res.status.toString()}).`;
    let details: unknown;
    try {
      const body = (await res.json()) as { code?: string; message?: string; details?: unknown };
      if (typeof body.code === 'string') code = body.code;
      if (typeof body.message === 'string') message = body.message;
      details = body.details;
    } catch {
      // geen JSON: de standaardmelding blijft
    }
    return new ApiError(res.status, code, message, details);
  }

  private async request<T>(
    method: string,
    path: string,
    options: {
      body?: unknown;
      query?: Query;
      headers?: Record<string, string>;
      retry?: boolean;
    } = {},
  ): Promise<T> {
    const url = `${path}${toQuery(options.query)}`;
    const res = await this.send(method, url, options.body, options.headers);
    if (res.status === 401 && options.retry !== false) {
      if (await this.refresh()) {
        const again = await this.send(method, url, options.body, options.headers);
        // Ook na een geslaagde (of door een ander tabblad gedane) verversing nog 401: de sessie is weg.
        if (again.status === 401) this.options.onSessionExpired?.();
        return this.finish<T>(again);
      }
      this.options.onSessionExpired?.();
      throw await this.parseError(res);
    }
    return this.finish<T>(res);
  }

  private async finish<T>(res: Response): Promise<T> {
    if (!res.ok) throw await this.parseError(res);
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  // --- sessie --------------------------------------------------------------------------------

  /** Ververst de sessie. `true` als de sessie door is of net door een ander tabblad is ververst. */
  refresh(): Promise<boolean> {
    this.inFlight ??= this.refreshExclusive().finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  private async refreshExclusive(): Promise<boolean> {
    const locks =
      this.options.locks?.() ??
      (globalThis as { navigator?: { locks?: LockManagerLike } }).navigator?.locks;
    const run = (): Promise<boolean> => this.refreshOnce();
    return locks ? locks.request(LOCK_NAME, run) : run();
  }

  private async refreshOnce(): Promise<boolean> {
    const now = this.options.now ?? Date.now;
    const store =
      this.options.storage?.() ??
      (globalThis as { localStorage?: ReturnType<NonNullable<PlatformClientOptions['storage']>> })
        .localStorage;
    // Een ander tabblad kan de sessie net hebben ververst (wij wachtten op het slot): niet nogmaals,
    // want hergebruik van het roterende token zou de sessie intrekken.
    const last = Number(store?.getItem(LAST_REFRESH_KEY) ?? 0);
    if (last > 0 && now() - last < this.graceMs) return true;
    const res = await this.send('POST', '/api/v1/platform/auth/refresh', {});
    if (res.ok) {
      store?.setItem(LAST_REFRESH_KEY, String(now()));
      return true;
    }
    store?.setItem(LAST_REFRESH_KEY, '0');
    return false;
  }

  /** Inloggen met wachtwoord en TOTP. Zet de cookies; de body bevat alleen de beheerder. */
  async login(input: { email: string; password: string; totp: string }): Promise<LoginResult> {
    const result = await this.request<LoginResult>('POST', '/api/v1/platform/auth/login', {
      body: input,
      retry: false,
    });
    const store =
      this.options.storage?.() ??
      (globalThis as { localStorage?: { setItem(k: string, v: string): void } }).localStorage;
    store?.setItem(LAST_REFRESH_KEY, String((this.options.now ?? Date.now)()));
    return result;
  }

  async logout(): Promise<void> {
    await this.request<void>('POST', '/api/v1/platform/auth/logout', { body: {}, retry: false });
    // Een volgende sessie begint zonder 'recent ververst'-aanname.
    (
      this.options.storage?.() ??
      (globalThis as { localStorage?: { setItem(k: string, v: string): void } }).localStorage
    )?.setItem(LAST_REFRESH_KEY, '0');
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

  /**
   * Stuurt de bytes rechtstreeks naar de ondertekende opslag-URL. Bewust zonder cookies en zonder
   * de API-transportlaag: de URL is zelf de autorisatie.
   */
  async putToTarget(target: UploadTarget, body: Blob): Promise<void> {
    const res = await this.doFetch(target.url, {
      method: target.method,
      headers: target.headers,
      body,
      credentials: 'omit',
    });
    if (!res.ok)
      throw new ApiError(res.status, 'upload_failed', 'Uploaden naar de opslag mislukt.');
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
