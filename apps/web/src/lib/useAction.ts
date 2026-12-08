'use client';

import { useCallback, useState } from 'react';

/** Voert een handeling uit met bezig-status en fout; geeft `true` terug bij succes. */
export function useAction(): {
  busy: boolean;
  error: unknown;
  run: (fn: () => Promise<unknown>) => Promise<boolean>;
  clear: () => void;
} {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const run = useCallback(async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      setBusy(false);
      return true;
    } catch (e: unknown) {
      setError(e);
      setBusy(false);
      return false;
    }
  }, []);
  const clear = useCallback(() => {
    setError(null);
  }, []);
  return { busy, error, run, clear };
}
