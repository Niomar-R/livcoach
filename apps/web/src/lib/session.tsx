'use client';

import type { TenantModuleStatus } from '@livcoach/api-client';
import { createContext, useContext } from 'react';

export interface Session {
  userId: string;
  permissions: readonly string[];
  modules: readonly TenantModuleStatus[];
  /** Haalt de effectieve modules opnieuw op (na het in- of uitschakelen in de instellingen). */
  reloadModules: () => Promise<void>;
}

const SessionContext = createContext<Session | null>(null);
export const SessionProvider = SessionContext.Provider;

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error('useSession buiten de beveiligde shell');
  return session;
}

export function useCan(code: string): boolean {
  return useSession().permissions.includes(code);
}
