import type { ClientInfo } from '../application/session.service.js';

interface RequestLike {
  ip?: string;
  headers: Record<string, string | string[] | undefined>;
}

/**
 * IP en apparaat van een request. `req.ip` volgt de Express-instelling `trust proxy`
 * (`TRUST_PROXY_HOPS`); `X-Forwarded-For` wordt dus nooit blind vertrouwd.
 */
export function clientInfo(request: RequestLike): ClientInfo {
  const userAgent = request.headers['user-agent'];
  return {
    ip: request.ip ?? null,
    userAgent: typeof userAgent === 'string' ? userAgent : null,
  };
}
