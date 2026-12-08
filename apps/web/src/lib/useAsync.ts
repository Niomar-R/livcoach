'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

export interface AsyncState<T> {
  status: 'loading' | 'success' | 'error';
  data: T | undefined;
  error: unknown;
  reload: () => void;
}

/**
 * Laadt gegevens opnieuw zodra `deps` wijzigen. Een request-id negeert verouderde antwoorden
 * (de client ondersteunt geen AbortController).
 */
export function useAsync<T>(load: () => Promise<T>, deps: readonly unknown[]): AsyncState<T> {
  const [state, setState] = useState<{
    status: AsyncState<T>['status'];
    data?: T;
    error?: unknown;
  }>({ status: 'loading' });
  const [tick, setTick] = useState(0);
  const requestId = useRef(0);
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    const id = ++requestId.current;
    setState((prev) => ({ status: 'loading', data: prev.data }));
    loadRef
      .current()
      .then((data) => {
        if (id === requestId.current) setState({ status: 'success', data });
      })
      .catch((error: unknown) => {
        if (id === requestId.current) setState({ status: 'error', error });
      });
    return () => {
      requestId.current++;
    };
  }, [...deps, tick]);

  const reload = useCallback(() => {
    setTick((n) => n + 1);
  }, []);

  return { status: state.status, data: state.data, error: state.error, reload };
}
