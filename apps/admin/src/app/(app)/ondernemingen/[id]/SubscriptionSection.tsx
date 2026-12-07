'use client';

import type { Page, Plan, SubscriptionStatus } from '@livcoach/api-client';
import { useEffect, useState } from 'react';
import { Button } from '../../../../components/Button';
import { DataState } from '../../../../components/DataState';
import { SelectField } from '../../../../components/Field';
import { Notice } from '../../../../components/Notice';
import { client } from '../../../../lib/api';
import { errorMessage } from '../../../../lib/errors';
import { SUBSCRIPTION_STATUS_LABELS } from '../../../../lib/format';
import type { AsyncState } from '../../../../lib/useAsync';
import type { SectionProps } from './sections';

const STATUSES = Object.keys(SUBSCRIPTION_STATUS_LABELS) as SubscriptionStatus[];

export function SubscriptionSection({
  tenant,
  plans,
  onChanged,
  onMessage,
}: SectionProps & { plans: AsyncState<Page<Plan>> }) {
  const [planId, setPlanId] = useState(tenant.planId ?? '');
  const [status, setStatus] = useState<SubscriptionStatus>(tenant.subscriptionStatus ?? 'trialing');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setPlanId(tenant.planId ?? '');
    setStatus(tenant.subscriptionStatus ?? 'trialing');
  }, [tenant.planId, tenant.subscriptionStatus]);

  const options = (plans.data?.items ?? []).filter((p) => p.isActive || p.id === tenant.planId);

  async function save() {
    if (busy || !planId) return;
    setBusy(true);
    setError(null);
    try {
      await client.assignPlan(tenant.id, { planId, status });
      onMessage('Abonnement opgeslagen.');
      onChanged();
    } catch (e: unknown) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card" aria-labelledby="sec-subscription">
      <h2 id="sec-subscription">Abonnement</h2>
      <DataState status={plans.status} error={plans.error} onRetry={plans.reload}>
        <form
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          {error ? <Notice kind="error">{error}</Notice> : null}
          <div className="row">
            <SelectField
              label="Abonnementsplan"
              value={planId}
              onChange={(event) => {
                setPlanId(event.target.value);
              }}
            >
              {planId === '' ? <option value="">Kies een plan</option> : null}
              {options.map((plan) => (
                <option key={plan.id} value={plan.id}>
                  {plan.name}
                </option>
              ))}
            </SelectField>
            <SelectField
              label="Status abonnement"
              value={status}
              onChange={(event) => {
                setStatus(event.target.value as SubscriptionStatus);
              }}
            >
              {STATUSES.map((value) => (
                <option key={value} value={value}>
                  {SUBSCRIPTION_STATUS_LABELS[value]}
                </option>
              ))}
            </SelectField>
          </div>
          <div>
            <Button type="submit" disabled={busy || !planId}>
              Abonnement opslaan
            </Button>
          </div>
        </form>
      </DataState>
    </section>
  );
}
