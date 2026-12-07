'use client';

import { useState } from 'react';
import { Button } from '../../../../components/Button';
import { ConfirmDialog } from '../../../../components/Dialog';
import { client } from '../../../../lib/api';
import type { SectionProps } from './sections';

type Action = 'activate' | 'block' | 'close';

const ACTIONS: {
  action: Action;
  label: string;
  from: string[];
  danger: boolean;
  title: string;
  text: string;
  done: string;
}[] = [
  {
    action: 'activate',
    label: 'Activeren',
    from: ['pending', 'suspended'],
    danger: false,
    title: 'Onderneming activeren?',
    text: 'De onderneming wordt actief en de accounts kunnen weer inloggen.',
    done: 'Onderneming geactiveerd.',
  },
  {
    action: 'block',
    label: 'Blokkeren',
    from: ['pending', 'active'],
    danger: true,
    title: 'Onderneming blokkeren?',
    text: 'Alle sessies van deze onderneming worden beëindigd. Accounts kunnen niet meer inloggen totdat de onderneming weer is geactiveerd.',
    done: 'Onderneming geblokkeerd.',
  },
  {
    action: 'close',
    label: 'Sluiten',
    from: ['pending', 'active', 'suspended'],
    danger: true,
    title: 'Onderneming sluiten?',
    text: 'Sluiten is definitief. Een gesloten onderneming kan niet opnieuw worden geopend.',
    done: 'Onderneming gesloten.',
  },
];

export function StatusSection({ tenant, onChanged, onMessage }: SectionProps) {
  const [pending, setPending] = useState<Action | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const available = ACTIONS.filter((item) => item.from.includes(tenant.status));
  const current = ACTIONS.find((item) => item.action === pending);

  async function confirm() {
    if (!current || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await client.changeTenantStatus(tenant.id, current.action);
      setPending(null);
      const sessions =
        current.action === 'block' || result.sessionsRevoked > 0
          ? ` ${result.sessionsRevoked.toString()} sessies beëindigd.`
          : '';
      onMessage(`${current.done}${sessions}`);
      onChanged();
    } catch (e: unknown) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card" aria-labelledby="sec-status">
      <h2 id="sec-status">Status</h2>
      {available.length === 0 ? (
        <p>Deze onderneming is gesloten; de status kan niet meer worden gewijzigd.</p>
      ) : (
        <div className="btn-group">
          {available.map((item) => (
            <Button
              key={item.action}
              variant={item.danger ? 'danger' : 'primary'}
              onClick={() => {
                setError(null);
                setPending(item.action);
              }}
            >
              {item.label}
            </Button>
          ))}
        </div>
      )}
      <ConfirmDialog
        open={current !== undefined}
        title={current?.title ?? ''}
        danger={current?.danger}
        busy={busy}
        error={error}
        onConfirm={() => void confirm()}
        onCancel={() => {
          setPending(null);
        }}
      >
        <p>{current?.text}</p>
      </ConfirmDialog>
    </section>
  );
}
