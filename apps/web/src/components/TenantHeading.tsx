'use client';

import { safeLogoUrl } from '../lib/branding';
import { useTenant } from '../lib/tenant-context';

/** Naam en logo van de onderneming (alleen het publieke logo van de API). */
export function TenantMark({ name, logoUrl }: { name?: string; logoUrl?: string | null }) {
  const tenant = useTenant();
  const shownName = name ?? tenant?.name ?? 'LivCoach';
  const logo = safeLogoUrl(logoUrl ?? tenant?.logoUrl ?? null);
  return (
    <span className="app-brand">
      {logo ? <img className="brand-logo" src={logo} alt={`Logo van ${shownName}`} /> : null}
      <span className={logo ? 'visually-hidden' : undefined}>{shownName}</span>
    </span>
  );
}
