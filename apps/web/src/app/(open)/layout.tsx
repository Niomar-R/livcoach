import type { ReactNode } from 'react';
import { BrandShell } from '../BrandShell';

export default function OpenLayout({ children }: { children: ReactNode }) {
  return <BrandShell required={false}>{children}</BrandShell>;
}
