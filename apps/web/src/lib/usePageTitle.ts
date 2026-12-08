'use client';

import { useEffect } from 'react';
import { useTenant } from './tenant-context';

export function usePageTitle(title: string): void {
  const tenant = useTenant();
  const name = tenant?.name ?? 'LivCoach';
  useEffect(() => {
    document.title = `${title} - ${name}`;
  }, [title, name]);
}
