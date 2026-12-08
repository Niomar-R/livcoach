import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { errorMessage, isApiError } from '../lib/errors';
import { Button } from './Button';

interface DataStateProps {
  status: 'loading' | 'success' | 'error' | 'ready';
  error?: unknown;
  onRetry?: () => void;
  empty?: boolean;
  emptyText?: string;
  loadingText?: string;
  /** Een 404 van de API (bijvoorbeeld een dossier van een andere onderneming) toont de 404-pagina. */
  notFoundOn404?: boolean;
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
  notFoundOn404 = false,
  children,
}: DataStateProps) {
  if (status === 'error') {
    if (notFoundOn404 && isApiError(error, 404)) notFound();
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
