'use client';

import type { Plan } from '@livcoach/api-client';
import { useState } from 'react';
import { Button } from '../../../components/Button';
import { DataState } from '../../../components/DataState';
import { LiveStatus } from '../../../components/Notice';
import { LoadMore } from '../../../components/LoadMore';
import { TableScroll } from '../../../components/TableScroll';
import { client } from '../../../lib/api';
import { formatPrice, MODULE_LABELS, yesNo } from '../../../lib/format';
import { usePageTitle } from '../../../lib/usePageTitle';
import { usePaginated } from '../../../lib/usePaginated';
import { PlanDialog, PlanForm } from './PlanForm';

export default function PlansPage() {
  usePageTitle('Abonnementsplannen');
  const plans = usePaginated(
    (cursor) => client.listPlans({ limit: 50, ...(cursor ? { cursor } : {}) }),
    [],
  );
  const [editing, setEditing] = useState<Plan | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  return (
    <>
      <h1>Abonnementsplannen</h1>
      <LiveStatus message={message} />
      <DataState
        status={plans.status}
        error={plans.error}
        onRetry={plans.reload}
        empty={plans.items.length === 0}
        emptyText="Er zijn nog geen abonnementsplannen."
      >
        <TableScroll label="Abonnementsplannen (scrollbare tabel)">
          <table>
            <caption>Abonnementsplannen</caption>
            <thead>
              <tr>
                <th scope="col">Naam</th>
                <th scope="col">Prijs</th>
                <th scope="col">Modules</th>
                <th scope="col">Actief</th>
                <th scope="col">Acties</th>
              </tr>
            </thead>
            <tbody>
              {plans.items.map((plan) => (
                <tr key={plan.id}>
                  <th scope="row">{plan.name}</th>
                  <td>{formatPrice(plan)}</td>
                  <td>{plan.includedModules.map((key) => MODULE_LABELS[key]).join(', ') || '-'}</td>
                  <td>{yesNo(plan.isActive)}</td>
                  <td>
                    <Button
                      variant="secondary"
                      small
                      aria-label={`Bewerken: ${plan.name}`}
                      onClick={() => {
                        setEditing(plan);
                      }}
                    >
                      Bewerken
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
        <LoadMore
          shown={plans.items.length}
          hasMore={plans.nextCursor !== null}
          loading={plans.loadingMore}
          error={plans.moreError}
          onLoadMore={plans.loadMore}
        />
      </DataState>

      <section className="card" aria-labelledby="sec-new-plan">
        <h2 id="sec-new-plan">Plan aanmaken</h2>
        <PlanForm
          submitLabel="Plan aanmaken"
          onSaved={(plan) => {
            setMessage(`Plan ${plan.name} aangemaakt.`);
            plans.reload();
          }}
        />
      </section>

      <PlanDialog
        plan={editing}
        onClose={() => {
          setEditing(null);
        }}
        onSaved={(plan) => {
          setEditing(null);
          setMessage(`Plan ${plan.name} opgeslagen.`);
          plans.reload();
        }}
      />
    </>
  );
}
