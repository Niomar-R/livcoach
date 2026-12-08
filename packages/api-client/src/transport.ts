import { ApiError } from './errors.js';

interface CookieSource {
  cookie: string;
}

interface LockManagerLike {
  request<T>(name: string, callback: () => Promise<T>): Promise<T>;
}

interface StorageLike {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
}

export interface ClientOptions {
  /** Basis-URL zonder `/api/v1`; leeg = zelfde oorsprong (via de proxy van de webapp). */
  baseUrl?: string;
  fetch?: typeof fetch;
  /** Namen van het leesbare CSRF-cookie, in volgorde van voorkeur (met en zonder `__Host-`-prefix). */
  csrfCookieNames?: string[];
  /** Waar `document.cookie` vandaan komt; standaard `globalThis.document`. */
  cookies?: () => CookieSource | undefined;
  /** Voor vernieuwen over tabbladen heen (Web Locks API); standaard `navigator.locks`. */
  locks?: () => LockManagerLike | undefined;
  /** Opslag voor het tijdstip van de laatste verversing (tabbladen delen die); standaard `localStorage`. */
  storage?: () => StorageLike | undefined;
  /** Wordt aangeroepen als de sessie niet te herstellen is (verlopen, ingetrokken). */
  onSessionExpired?: () => void;
  /** Minimale tijd tussen twee verversingen van dezelfde sessie, in ms. */
  refreshGraceMs?: number;
  now?: () => number;
}

/** Wat per actortype verschilt: cookienamen, het verversingsendpoint en de sleutels voor tabbladcoördinatie. */
export interface TransportProfile {
  csrfCookies: string[];
  refreshPath: string;
  lastRefreshKey: string;
  lockName: string;
}

export type Query = Record<string, string | number | boolean | undefined>;

export function toQuery(query: Query | undefined): string {
  if (!query) return '';
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== '') params.set(key, String(value));
  }
  const text = params.toString();
  return text ? `?${text}` : '';
}

export const enc = encodeURIComponent;

export interface RequestOptions {
  body?: unknown;
  query?: Query;
  headers?: Record<string, string>;
  retry?: boolean;
}

/**
 * Gedeeld transport voor de webclients (cookiemodus, IDENTITY_ACCESS.md §14). De tokens staan in
 * HttpOnly-cookies en zijn voor JavaScript onzichtbaar; de client leest alleen het CSRF-cookie en stuurt
 * dat mee als `X-CSRF-Token` op wijzigende verzoeken. Bij 401 probeert hij één keer de sessie te
 * verversen en het verzoek te herhalen; lukt dat niet, dan meldt hij `onSessionExpired`.
 *
 * Verversen draait nooit parallel: binnen een tabblad is het één vlucht (`inFlight`), tussen tabbladen
 * serialiseert een Web Lock het. Het verversingstoken roteert en hergebruik trekt de sessie in; een
 * tweede tabblad dat net verversd heeft hoeft dus niet nogmaals (`refreshGraceMs`).
 */
export abstract class CookieTransport {
  private readonly baseUrl: string;
  private readonly doFetch: typeof fetch;
  private inFlight: Promise<boolean> | null = null;
  private readonly graceMs: number;

  protected constructor(
    protected readonly options: ClientOptions,
    private readonly profile: TransportProfile,
  ) {
    this.baseUrl = (options.baseUrl ?? '').replace(/\/$/u, '');
    this.doFetch = options.fetch ?? ((...args) => globalThis.fetch(...args));
    this.graceMs = options.refreshGraceMs ?? 10_000;
  }

  // --- transport -----------------------------------------------------------------------------

  private csrfToken(): string | undefined {
    const source = this.options.cookies?.() ?? (globalThis as { document?: CookieSource }).document;
    const header = source?.cookie ?? '';
    const names = this.options.csrfCookieNames ?? this.profile.csrfCookies;
    for (const name of names) {
      for (const part of header.split(';')) {
        const pair = part.trim();
        if (pair.startsWith(`${name}=`)) return pair.slice(name.length + 1);
      }
    }
    return undefined;
  }

  protected store(): StorageLike | undefined {
    return this.options.storage?.() ?? (globalThis as { localStorage?: StorageLike }).localStorage;
  }

  protected markRefreshed(at: number): void {
    this.store()?.setItem(this.profile.lastRefreshKey, String(at));
  }

  protected now(): number {
    return (this.options.now ?? Date.now)();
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

  protected async request<T>(
    method: string,
    path: string,
    options: RequestOptions = {},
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
    return locks ? locks.request(this.profile.lockName, run) : run();
  }

  private async refreshOnce(): Promise<boolean> {
    const store = this.store();
    // Een ander tabblad kan de sessie net hebben ververst (wij wachtten op het slot): niet nogmaals,
    // want hergebruik van het roterende token zou de sessie intrekken.
    const last = Number(store?.getItem(this.profile.lastRefreshKey) ?? 0);
    if (last > 0 && this.now() - last < this.graceMs) return true;
    const res = await this.send('POST', this.profile.refreshPath, {});
    if (res.ok) {
      this.markRefreshed(this.now());
      return true;
    }
    this.markRefreshed(0);
    return false;
  }

  /**
   * Stuurt de bytes rechtstreeks naar de ondertekende opslag-URL. Bewust zonder cookies en zonder
   * de API-transportlaag: de URL is zelf de autorisatie.
   */
  async putToTarget(
    target: { url: string; method: string; headers: Record<string, string> },
    body: Blob,
  ): Promise<void> {
    const res = await this.doFetch(target.url, {
      method: target.method,
      headers: target.headers,
      body,
      credentials: 'omit',
    });
    if (!res.ok)
      throw new ApiError(res.status, 'upload_failed', 'Uploaden naar de opslag mislukt.');
  }
}
