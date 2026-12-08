/**
 * Bepaalt de onderneming uit de hostnaam (D-081, D-101): `<slug>.<basisdomein>`. Het basisdomein staat in
 * configuratie (`TRAINER_WEB_BASE_DOMAIN`, lokaal `localhost`), nergens in code. Het opzoeken en de status van de
 * onderneming blijft bij de API; dit is alleen het ontleden van de hostnaam.
 */
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u;

/** Hostnaam zonder poort, in kleine letters. */
export function hostname(host: string | null | undefined): string {
  if (!host) return '';
  const first = (host.split(',')[0] ?? '').trim().toLowerCase();
  // IPv6 in blokhaken en poorten: `[::1]:3000`, `a.localhost:3000`.
  const withoutPort = first.startsWith('[') ? first : first.replace(/:\d+$/u, '');
  return withoutPort.replace(/\.$/u, '');
}

/** De slug van de onderneming, of `null` bij het basisdomein zelf of een onbekende host. */
export function slugFromHost(host: string | null | undefined, baseDomain: string): string | null {
  const name = hostname(host);
  const base = baseDomain.trim().toLowerCase();
  if (!name || !base || name === base) return null;
  if (!name.endsWith(`.${base}`)) return null;
  const label = name.slice(0, -(base.length + 1));
  // Precies één label vóór het basisdomein (net als de oorsprongsregel van de API).
  return SLUG.test(label) ? label : null;
}

/** Een `next`-parameter na het inloggen: alleen een pad op dezelfde oorsprong. */
export function safeNext(value: string | null | undefined): string {
  if (!value?.startsWith('/') || value.startsWith('//') || value.includes('\\')) return '/';
  if (value.startsWith('/login')) return '/';
  return value;
}
