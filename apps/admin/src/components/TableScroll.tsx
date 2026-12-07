import type { ReactNode } from 'react';

/** Scrollcontainer voor brede tabellen; toetsenbordtoegankelijk. */
export function TableScroll({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="table-scroll" tabIndex={0} role="region" aria-label={label}>
      {children}
    </div>
  );
}
