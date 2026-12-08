import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { brandingVariables, safeLogoUrl } from '../lib/branding';
import { TenantProvider } from '../lib/tenant-context';
import { resolveTenant } from '../lib/tenant.server';

/**
 * Bepaalt de onderneming uit het subdomein en past de tenanttokens uit de API toe als CSS-variabelen.
 * `required`: zonder onderneming (basisdomein) volgt de neutrale 404. Een onbekende of niet-actieve
 * onderneming is altijd 404, zonder te verklappen waarom.
 */
export async function BrandShell({
  required,
  children,
}: {
  required: boolean;
  children: ReactNode;
}) {
  const resolved = await resolveTenant();
  if (resolved.kind === 'unknown') notFound();
  if (resolved.kind === 'none' && required) notFound();
  const tenant =
    resolved.kind === 'tenant'
      ? {
          slug: resolved.slug,
          tenantId: resolved.tenant.tenantId,
          name: resolved.tenant.name,
          logoUrl: safeLogoUrl(resolved.tenant.logoUrl),
        }
      : null;
  const style = resolved.kind === 'tenant' ? brandingVariables(resolved.tenant.branding) : {};
  return (
    <div className="brand-root" style={style as React.CSSProperties}>
      <TenantProvider tenant={tenant}>{children}</TenantProvider>
    </div>
  );
}
