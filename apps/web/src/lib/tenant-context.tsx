'use client';

import { createContext, useContext, type ReactNode } from 'react';

export interface PublicTenant {
  slug: string;
  tenantId: string;
  name: string;
  logoUrl: string | null;
}

const TenantContext = createContext<PublicTenant | null>(null);

export function TenantProvider({
  tenant,
  children,
}: {
  tenant: PublicTenant | null;
  children: ReactNode;
}) {
  return <TenantContext.Provider value={tenant}>{children}</TenantContext.Provider>;
}

/** De onderneming van dit subdomein, of `null` op het basisdomein (alleen de openbare pagina's). */
export function useTenant(): PublicTenant | null {
  return useContext(TenantContext);
}
