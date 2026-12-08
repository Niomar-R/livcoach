'use client';

import { useEffect } from 'react';

/** Markeert de pagina als gehydrateerd (React is actief); de rooktest wacht hierop voordat zij invoer typt. */
export function Hydrated() {
  useEffect(() => {
    document.documentElement.dataset.hydrated = 'true';
  }, []);
  return null;
}
