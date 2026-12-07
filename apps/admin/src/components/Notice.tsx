import type { ReactNode } from 'react';

interface NoticeProps {
  kind: 'error' | 'success' | 'warning' | 'info';
  children: ReactNode;
  /** Standaard: `alert` voor fouten, `status` voor de rest. */
  role?: 'alert' | 'status';
  id?: string;
}

const PREFIX = { error: 'Fout: ', success: 'Gelukt: ', warning: 'Let op: ', info: '' } as const;

export function Notice({ kind, children, role, id }: NoticeProps) {
  return (
    <div
      id={id}
      className={`notice notice-${kind}`}
      role={role ?? (kind === 'error' ? 'alert' : 'status')}
    >
      {PREFIX[kind] ? <span className="visually-hidden">{PREFIX[kind]}</span> : null}
      {children}
    </div>
  );
}

/**
 * Container die altijd in de DOM staat, zodat schermlezers een latere melding oppikken
 * (aria-live werkt alleen op een bestaand element).
 */
export function LiveStatus({ message }: { message: string | null }) {
  return (
    <div role="status" aria-live="polite">
      {message ? <div className="notice notice-success">{message}</div> : null}
    </div>
  );
}
