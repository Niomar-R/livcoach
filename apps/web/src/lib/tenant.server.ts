import type { TenantLookup } from '@livcoach/api-client';
import { headers } from 'next/headers';
import { slugFromHost } from './host';

/**
 * Bepaalt de onderneming van dit verzoek (server): slug uit de hostnaam en de pre-login lookup bij de API.
 * Alleen een actieve onderneming wordt gevonden; elke andere uitkomst (onbekend, geblokkeerd, gesloten) is
 * voor de bezoeker hetzelfde en lekt dus niets. Het antwoord wordt kort onthouden zodat elke paginaweergave
 * de rate limit van de lookup niet opmaakt.
 */
export type ResolvedTenant =
  { kind: 'none' } | { kind: 'unknown' } | { kind: 'tenant'; slug: string; tenant: TenantLookup };

const FOUND_TTL_MS = 30_000;
const UNKNOWN_TTL_MS = 5_000;
const MAX_ENTRIES = 500;

const cache = new Map<string, { until: number; value: TenantLookup | null }>();

export function baseDomain(): string {
  return (process.env.TRAINER_WEB_BASE_DOMAIN ?? 'localhost').trim().toLowerCase();
}

function apiUrl(): string {
  return (process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:4000').replace(/\/$/u, '');
}

async function lookup(slug: string, forwardedFor: string | null): Promise<TenantLookup | null> {
  const hit = cache.get(slug);
  if (hit && hit.until > Date.now()) return hit.value;
  const res = await fetch(`${apiUrl()}/api/v1/auth/tenant-lookup`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      // Voor de rate limit per IP: het adres van de bezoeker (de API vertrouwt het alleen met TRUST_PROXY_HOPS).
      ...(forwardedFor ? { 'X-Forwarded-For': forwardedFor } : {}),
    },
    body: JSON.stringify({ slug }),
    cache: 'no-store',
  });
  if (res.status === 404) {
    remember(slug, null, UNKNOWN_TTL_MS);
    return null;
  }
  if (!res.ok) throw new Error(`Opzoeken van de onderneming mislukte (${res.status.toString()}).`);
  const value = (await res.json()) as TenantLookup;
  remember(slug, value, FOUND_TTL_MS);
  return value;
}

function remember(slug: string, value: TenantLookup | null, ttl: number): void {
  if (cache.size >= MAX_ENTRIES) cache.clear();
  cache.set(slug, { until: Date.now() + ttl, value });
}

export async function resolveTenant(): Promise<ResolvedTenant> {
  const h = await headers();
  const host = h.get('x-forwarded-host') ?? h.get('host');
  const slug = slugFromHost(host, baseDomain());
  if (!slug) {
    // Het basisdomein zelf, of een host die we niet kennen: geen onderneming.
    const name = (host ?? '').split(':')[0]?.toLowerCase() ?? '';
    return name === baseDomain() ? { kind: 'none' } : { kind: 'unknown' };
  }
  const tenant = await lookup(slug, h.get('x-forwarded-for'));
  return tenant ? { kind: 'tenant', slug, tenant } : { kind: 'unknown' };
}
