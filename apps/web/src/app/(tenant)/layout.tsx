import type { ReactNode } from 'react';
import { BrandShell } from '../BrandShell';

export default function TenantLayout({ children }: { children: ReactNode }) {
  return <BrandShell required>{children}</BrandShell>;
}
