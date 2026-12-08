'use client';

import { useCallback, useRef } from 'react';

/** Eén sleutel per poging: een herhaalde verzending geeft hetzelfde antwoord; na succes een nieuwe. */
export function useIdempotencyKey(): { key: () => string; renew: () => void } {
  const ref = useRef<string | null>(null);
  const key = useCallback(() => (ref.current ??= crypto.randomUUID()), []);
  const renew = useCallback(() => {
    ref.current = null;
  }, []);
  return { key, renew };
}
