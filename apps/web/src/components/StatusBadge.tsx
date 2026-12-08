export type BadgeTone = 'success' | 'warning' | 'error' | 'neutral' | 'info';

/** Status als tekst met kleur; de kleur is nooit het enige signaal. */
export function Badge({ tone = 'neutral', children }: { tone?: BadgeTone; children: string }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

export function clientStatusTone(status: string): BadgeTone {
  if (status === 'active') return 'success';
  if (status === 'prospect') return 'info';
  if (status === 'paused') return 'warning';
  return 'neutral';
}

export function appointmentTone(status: string): BadgeTone {
  if (status === 'planned') return 'info';
  if (status === 'completed') return 'success';
  return 'neutral';
}

export function fileTone(status: string): BadgeTone {
  if (status === 'available') return 'success';
  if (status === 'rejected') return 'error';
  return 'warning';
}
