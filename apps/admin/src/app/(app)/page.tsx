'use client';

import type { Dashboard } from '@livcoach/api-client';
import Link from 'next/link';
import { DataState } from '../../components/DataState';
import { client } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { usePageTitle } from '../../lib/usePageTitle';

const CARDS: { label: string; key: keyof Dashboard['tenants']; status?: string }[] = [
  { label: 'Actief', key: 'active', status: 'active' },
  { label: 'In aanmaak', key: 'pending', status: 'pending' },
  { label: 'Geblokkeerd', key: 'suspended', status: 'suspended' },
  { label: 'Gesloten', key: 'closed', status: 'closed' },
  { label: 'Totaal', key: 'total' },
];

export default function DashboardPage() {
  usePageTitle('Dashboard');
  const state = useAsync(() => client.dashboard(), []);
  return (
    <>
      <h1>Dashboard</h1>
      <DataState status={state.status} error={state.error} onRetry={state.reload}>
        {state.data ? (
          <div className="card-grid">
            {CARDS.map((card) => (
              <Link
                key={card.key}
                className="stat-card"
                href={card.status ? `/ondernemingen?status=${card.status}` : '/ondernemingen'}
              >
                <span className="stat-label">{card.label}</span>
                <span className="stat-value">{state.data?.tenants[card.key].toString()}</span>
              </Link>
            ))}
          </div>
        ) : null}
      </DataState>
    </>
  );
}
