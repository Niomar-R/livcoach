'use client';

import type { Page } from '@livcoach/api-client';
import { useCallback, useEffect, useRef, useState } from 'react';

interface PaginatedState<T> {
  items: T[];
  nextCursor: string | null;
  total: number | undefined;
  status: 'loading' | 'ready' | 'error';
  error: unknown;
  loadingMore: boolean;
  moreError: unknown;
}

export interface Paginated<T> extends PaginatedState<T> {
  loadMore: () => void;
  reload: () => void;
}

/**
 * Cursorpaginering die toevoegt aan de lijst. `fetchPage(undefined)` is de eerste pagina. Bij
 * gewijzigde `deps` begint de lijst opnieuw; verouderde antwoorden worden genegeerd.
 */
export function usePaginated<T>(
  fetchPage: (cursor: string | undefined) => Promise<Page<T>>,
  deps: readonly unknown[],
): Paginated<T> {
  const [state, setState] = useState<PaginatedState<T>>({
    items: [],
    nextCursor: null,
    total: undefined,
    status: 'loading',
    error: undefined,
    loadingMore: false,
    moreError: undefined,
  });
  const [tick, setTick] = useState(0);
  const requestId = useRef(0);
  const fetchRef = useRef(fetchPage);
  fetchRef.current = fetchPage;
  const cursorRef = useRef<string | null>(null);
  const busyRef = useRef(false);

  useEffect(() => {
    const id = ++requestId.current;
    busyRef.current = false;
    cursorRef.current = null;
    setState({
      items: [],
      nextCursor: null,
      total: undefined,
      status: 'loading',
      error: undefined,
      loadingMore: false,
      moreError: undefined,
    });
    fetchRef
      .current(undefined)
      .then((page) => {
        if (id !== requestId.current) return;
        cursorRef.current = page.nextCursor;
        setState({
          items: page.items,
          nextCursor: page.nextCursor,
          total: page.total,
          status: 'ready',
          error: undefined,
          loadingMore: false,
          moreError: undefined,
        });
      })
      .catch((error: unknown) => {
        if (id === requestId.current) setState((prev) => ({ ...prev, status: 'error', error }));
      });
    return () => {
      requestId.current++;
    };
  }, [...deps, tick]);

  const loadMore = useCallback(() => {
    const cursor = cursorRef.current;
    if (cursor === null || busyRef.current) return;
    busyRef.current = true;
    const id = requestId.current;
    setState((prev) => ({ ...prev, loadingMore: true, moreError: undefined }));
    fetchRef
      .current(cursor)
      .then((page) => {
        if (id !== requestId.current) return;
        busyRef.current = false;
        cursorRef.current = page.nextCursor;
        setState((prev) => ({
          ...prev,
          items: [...prev.items, ...page.items],
          nextCursor: page.nextCursor,
          loadingMore: false,
        }));
      })
      .catch((moreError: unknown) => {
        if (id !== requestId.current) return;
        busyRef.current = false;
        setState((prev) => ({ ...prev, loadingMore: false, moreError }));
      });
  }, []);

  const reload = useCallback(() => {
    setTick((n) => n + 1);
  }, []);

  return { ...state, loadMore, reload };
}
