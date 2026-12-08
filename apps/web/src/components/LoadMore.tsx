import { errorMessage } from '../lib/errors';
import { Button } from './Button';

interface LoadMoreProps {
  shown: number;
  hasMore: boolean;
  loading: boolean;
  error?: unknown;
  onLoadMore: () => void;
}

export function LoadMore({ shown, hasMore, loading, error, onLoadMore }: LoadMoreProps) {
  return (
    <div className="stack">
      {error ? (
        <div className="notice notice-error" role="alert">
          {errorMessage(error)}
        </div>
      ) : null}
      <div className="row row-center">
        <p className="muted" style={{ margin: 0 }} aria-live="polite">
          {shown.toString()} getoond
        </p>
        {hasMore ? (
          <Button variant="secondary" onClick={onLoadMore} disabled={loading} aria-busy={loading}>
            {loading ? 'Laden...' : 'Meer laden'}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
