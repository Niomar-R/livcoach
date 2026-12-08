import {
  SIGNED_DOWNLOAD_URL_TTL_SECONDS,
  SIGNED_UPLOAD_URL_TTL_SECONDS,
  parseSecretKey,
} from '@livcoach/domain';

export interface RateLimitRule {
  /** Maximaal aantal pogingen binnen het venster. */
  max: number;
  windowSeconds: number;
}

export interface AppConfig {
  databaseUrlApp: string | undefined;
  databaseUrlPlatform: string | undefined;
  redis: { host: string; port: number; password?: string };
  /** Aantal vertrouwde proxy-hops voor `req.ip` (0 = geen proxy). */
  trustProxy: number;
  auth: {
    tenantAccessSecret: Uint8Array;
    platformAccessSecret: Uint8Array;
    tenantAccessTtlSeconds: number;
    tenantRefreshIdleTtlSeconds: number;
    tenantRefreshAbsoluteTtlSeconds: number;
    platformAccessTtlSeconds: number;
    platformRefreshIdleTtlSeconds: number;
    platformRefreshAbsoluteTtlSeconds: number;
    passwordResetTtlSeconds: number;
    invitationTtlSeconds: number;
    /** Ondergrens voor de responstijd van een wachtwoordherstelverzoek (ms). */
    resetRequestMinMs: number;
    mfaKey: Buffer;
    outboxKey: Buffer;
    mfaIssuer: string;
  };
  /** Webmodus (cookies, CSRF, CORS): IDENTITY_ACCESS.md §14. */
  web: {
    /** `Secure`-attribuut en `__Host-`/`__Secure-`-prefix. Standaard aan; alleen lokaal over http uit. */
    cookieSecure: boolean;
    csrfSecret: Uint8Array;
    /** Toegestane browser-origins voor CORS met credentials en voor de Origin-controle. */
    allowedOrigins: OriginRule[];
  };
  /** Privé-objectopslag (S3-API, D-105) en levensduren van ondertekende URL's (SECURITY_PRIVACY.md §4). */
  storage: {
    endpoint: string;
    region: string;
    accessKey: string;
    secretKey: string;
    bucket: string;
    forcePathStyle: boolean;
    /**
     * Wat een client van de opslag-URL ziet: een voorvoegsel dat de oorsprong van `endpoint` vervangt,
     * bijvoorbeeld `/storage` (same-origin proxy, D-129) of `https://files.example.nl`. Leeg: `endpoint`.
     */
    publicBase: string | undefined;
    uploadUrlTtlSeconds: number;
    downloadUrlTtlSeconds: number;
  };
  argon2: { memoryKib: number; timeCost: number; parallelism: number };
  /** Levensduren van caches en idempotentie-opslag (seconden). De database blijft leidend. */
  cache: { permissionTtlSeconds: number; entitlementTtlSeconds: number };
  idempotencyTtlSeconds: number;
  /** Privacy (P2.5, D-136): levensduur van een export en bedenktijd van een verwijdering, in seconden. */
  privacy: { exportTtlSeconds: number; deletionDelaySeconds: number };
  rateLimits: {
    loginAccount: RateLimitRule;
    loginIp: RateLimitRule;
    lookupIp: RateLimitRule;
    resetAccount: RateLimitRule;
    resetIp: RateLimitRule;
    acceptIp: RateLimitRule;
    refreshIp: RateLimitRule;
    platformLoginAccount: RateLimitRule;
    platformLoginIp: RateLimitRule;
    /** Publieke logolevering per IP. */
    logoIp: RateLimitRule;
  };
}

type Env = Record<string, string | undefined>;

/** Een toegestane origin: exact (`https://admin.example.nl`) of met één wildcardlabel (`https://*.example.nl`). */
export interface OriginRule {
  scheme: 'http' | 'https';
  /** Hostnaam in kleine letters; bij een wildcard zonder het `*.`-deel. */
  host: string;
  port: string;
  wildcard: boolean;
}

const ORIGIN_PATTERN = /^(https?):\/\/(\*\.)?([a-z0-9]([a-z0-9.-]*[a-z0-9])?)(?::(\d{1,5}))?$/u;

/** Leest een komma-gescheiden lijst origins. Geen paden, geen kale `*`, geen wildcard buiten het eerste label. */
export function parseOrigins(raw: string | undefined): OriginRule[] {
  if (!raw?.trim()) return [];
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')
    .map((entry) => {
      const match = ORIGIN_PATTERN.exec(entry.toLowerCase());
      if (!match) throw new Error(`API_CORS_ORIGINS: ongeldige origin "${entry}"`);
      const scheme = match[1] as 'http' | 'https';
      const wildcard = match[2] !== undefined;
      const host = match[3] as string;
      if (wildcard && !host.includes('.')) {
        throw new Error(`API_CORS_ORIGINS: wildcard "${entry}" is te breed`);
      }
      return { scheme, host, port: match[5] ?? '', wildcard };
    });
}

/** Of de waarde van een `Origin`-header overeenkomt met een toegestane origin. */
export function originAllowed(origin: string | undefined, rules: readonly OriginRule[]): boolean {
  if (!origin) return false;
  const match = ORIGIN_PATTERN.exec(origin.toLowerCase());
  if (!match || match[2] !== undefined) return false;
  const [scheme, host, port] = [match[1], match[3] as string, match[5] ?? ''];
  return rules.some((rule) => {
    if (rule.scheme !== scheme || rule.port !== port) return false;
    if (!rule.wildcard) return rule.host === host;
    // Precies één extra label vóór het basisdomein.
    return host.endsWith(`.${rule.host}`) && !host.slice(0, -(rule.host.length + 1)).includes('.');
  });
}

function int(env: Env, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0)
    throw new Error(`${name} must be a non-negative integer`);
  return value;
}

function secret(env: Env, name: string): Uint8Array {
  const value = env[name];
  if (!value || Buffer.byteLength(value) < 32) {
    throw new Error(`${name} must be set and at least 32 bytes long`);
  }
  return new TextEncoder().encode(value);
}

function required(env: Env, name: string): string {
  const value = env[name];
  if (!value?.trim()) throw new Error(`${name} must be set`);
  return value.trim();
}

function rule(env: Env, name: string, max: number, windowSeconds: number): RateLimitRule {
  return {
    max: int(env, `RATE_LIMIT_${name}_MAX`, max),
    windowSeconds: int(env, `RATE_LIMIT_${name}_WINDOW_SECONDS`, windowSeconds),
  };
}

const MINUTE = 60;
const HOUR = 3600;
const DAY = 86_400;

/**
 * Leest en valideert de configuratie uit de omgeving. Gooit bij ontbrekende of te korte geheimen:
 * de applicatie start niet met een onveilige configuratie. Levensduren: zie IDENTITY_ACCESS.md §5.
 */
export function loadConfig(env: Env = process.env): AppConfig {
  const tenantAccessSecret = secret(env, 'AUTH_ACCESS_SECRET');
  const platformAccessSecret = secret(env, 'AUTH_PLATFORM_ACCESS_SECRET');
  if (Buffer.from(tenantAccessSecret).equals(Buffer.from(platformAccessSecret))) {
    throw new Error('AUTH_ACCESS_SECRET and AUTH_PLATFORM_ACCESS_SECRET must differ');
  }
  return {
    databaseUrlApp: env.DATABASE_URL_APP,
    databaseUrlPlatform: env.DATABASE_URL_PLATFORM,
    redis: {
      host: env.REDIS_HOST ?? '127.0.0.1',
      port: int(env, 'REDIS_PORT', 6379),
      ...(env.REDIS_PASSWORD ? { password: env.REDIS_PASSWORD } : {}),
    },
    trustProxy: int(env, 'TRUST_PROXY_HOPS', 0),
    auth: {
      tenantAccessSecret,
      platformAccessSecret,
      tenantAccessTtlSeconds: int(env, 'AUTH_ACCESS_TTL_SECONDS', 15 * MINUTE),
      tenantRefreshIdleTtlSeconds: int(env, 'AUTH_REFRESH_IDLE_TTL_SECONDS', 30 * DAY),
      tenantRefreshAbsoluteTtlSeconds: int(env, 'AUTH_REFRESH_ABSOLUTE_TTL_SECONDS', 90 * DAY),
      platformAccessTtlSeconds: int(env, 'AUTH_PLATFORM_ACCESS_TTL_SECONDS', 5 * MINUTE),
      platformRefreshIdleTtlSeconds: int(env, 'AUTH_PLATFORM_REFRESH_IDLE_TTL_SECONDS', 2 * HOUR),
      platformRefreshAbsoluteTtlSeconds: int(
        env,
        'AUTH_PLATFORM_REFRESH_ABSOLUTE_TTL_SECONDS',
        12 * HOUR,
      ),
      passwordResetTtlSeconds: int(env, 'AUTH_PASSWORD_RESET_TTL_SECONDS', HOUR),
      invitationTtlSeconds: int(env, 'AUTH_INVITATION_TTL_SECONDS', 7 * DAY),
      resetRequestMinMs: int(env, 'AUTH_RESET_REQUEST_MIN_MS', 400),
      mfaKey: parseSecretKey(env.MFA_ENCRYPTION_KEY, 'MFA_ENCRYPTION_KEY'),
      outboxKey: parseSecretKey(env.OUTBOX_SECRET_KEY, 'OUTBOX_SECRET_KEY'),
      mfaIssuer: env.MFA_ISSUER ?? 'LivCoach',
    },
    web: {
      // Veilig standaard: Secure tenzij uitdrukkelijk uitgezet (lokaal over http).
      cookieSecure: env.COOKIE_SECURE !== 'false',
      csrfSecret: secret(env, 'CSRF_SECRET'),
      allowedOrigins: parseOrigins(env.API_CORS_ORIGINS),
    },
    storage: {
      endpoint: required(env, 'S3_ENDPOINT').replace(/\/$/u, ''),
      region: env.S3_REGION?.trim() || 'us-east-1',
      accessKey: required(env, 'S3_ACCESS_KEY'),
      secretKey: required(env, 'S3_SECRET_KEY'),
      bucket: required(env, 'S3_BUCKET'),
      // SeaweedFS en de meeste self-hosted opslag vragen path-style adressering.
      forcePathStyle: env.S3_FORCE_PATH_STYLE !== 'false',
      publicBase: env.S3_PUBLIC_BASE?.trim().replace(/\/$/u, '') || undefined,
      uploadUrlTtlSeconds: int(env, 'FILES_UPLOAD_URL_TTL_SECONDS', SIGNED_UPLOAD_URL_TTL_SECONDS),
      downloadUrlTtlSeconds: int(
        env,
        'FILES_DOWNLOAD_URL_TTL_SECONDS',
        SIGNED_DOWNLOAD_URL_TTL_SECONDS,
      ),
    },
    // OWASP Password Storage Cheat Sheet: Argon2id met minimaal 46 MiB, 1 iteratie, 1 lane.
    argon2: {
      memoryKib: int(env, 'ARGON2_MEMORY_KIB', 46_080),
      timeCost: int(env, 'ARGON2_TIME_COST', 1),
      parallelism: int(env, 'ARGON2_PARALLELISM', 1),
    },
    cache: {
      permissionTtlSeconds: int(env, 'PERMISSION_CACHE_TTL_SECONDS', 30),
      entitlementTtlSeconds: int(env, 'ENTITLEMENT_CACHE_TTL_SECONDS', 60),
    },
    idempotencyTtlSeconds: int(env, 'IDEMPOTENCY_TTL_SECONDS', DAY),
    privacy: {
      exportTtlSeconds: int(env, 'PRIVACY_EXPORT_TTL_SECONDS', 7 * DAY),
      deletionDelaySeconds: int(env, 'PRIVACY_DELETION_DELAY_SECONDS', 7 * DAY),
    },
    rateLimits: {
      loginAccount: rule(env, 'LOGIN_ACCOUNT', 10, 15 * MINUTE),
      loginIp: rule(env, 'LOGIN_IP', 60, 15 * MINUTE),
      lookupIp: rule(env, 'LOOKUP_IP', 30, 15 * MINUTE),
      resetAccount: rule(env, 'RESET_ACCOUNT', 3, HOUR),
      resetIp: rule(env, 'RESET_IP', 20, HOUR),
      acceptIp: rule(env, 'ACCEPT_IP', 20, 15 * MINUTE),
      refreshIp: rule(env, 'REFRESH_IP', 120, 15 * MINUTE),
      platformLoginAccount: rule(env, 'PLATFORM_LOGIN_ACCOUNT', 5, 15 * MINUTE),
      platformLoginIp: rule(env, 'PLATFORM_LOGIN_IP', 20, 15 * MINUTE),
      logoIp: rule(env, 'LOGO_IP', 600, 15 * MINUTE),
    },
  };
}
