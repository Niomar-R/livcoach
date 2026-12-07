'use client';

import type { BrandingPreview } from '@livcoach/api-client';
import { useEffect, useRef, useState } from 'react';
import { client } from './api';
import { isHexColor } from './format';

export interface PreviewState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  preview?: BrandingPreview;
  error?: unknown;
}

/** Vraagt (na 250 ms rust) de afgeleide tokens en contrastwaarden op bij de API. */
export function useBrandingPreview(color: string): PreviewState {
  const [state, setState] = useState<PreviewState>({ status: 'idle' });
  const requestId = useRef(0);

  useEffect(() => {
    const id = ++requestId.current;
    if (!isHexColor(color)) {
      setState({ status: 'idle' });
      return;
    }
    setState((prev) => ({ ...prev, status: 'loading' }));
    const timer = setTimeout(() => {
      client
        .previewBranding(color)
        .then((preview) => {
          if (id === requestId.current) setState({ status: 'ready', preview });
        })
        .catch((error: unknown) => {
          if (id === requestId.current) setState({ status: 'error', error });
        });
    }, 250);
    return () => {
      clearTimeout(timer);
      requestId.current++;
    };
  }, [color]);

  return state;
}
