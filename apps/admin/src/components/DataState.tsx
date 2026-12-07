import type { ReactNode } from 'react';
import { errorMessage } from '../lib/errors';
import { Button } from './Button';

interface DataStateProps {
  status: 'loading' | 'success' | 'error' | 'ready';
  error?: unknown;
  onRetry?: () => void;
  empty?: boolean;
  emptyText?: string;
  loadingText?: string;
  children: ReactNode;
}

/** Laden, fout of leeg; anders de inhoud. Bij herladen blijft eerdere inhoud zichtbaar. */
export function DataState({
  status,
  error,
  onRetry,
  empty = false,
  emptyText = 'Geen gegevens gevonden.',
  loadingText = 'Laden...',
  children,
}: DataStateProps) {
  if (status === 'error') {
    return (
      <div className="notice notice-error" role="alert">
        <p>{errorMessage(error)}</p>
        {onRetry ? (
          <Button variant="secondary" onClick={onRetry}>
            Opnieuw proberen
          </Button>
        ) : null}
      </div>
    );
  }
  if (status === 'loading') {
    return (
      <p role="status" aria-busy="true" className="muted">
        {loadingText}
      </p>
    );
  }
  if (empty) return <p>{emptyText}</p>;
  return <>{children}</>;
}
