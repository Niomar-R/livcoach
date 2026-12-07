'use client';

import type { ModuleKey } from '@livcoach/api-client';
import { useEffect, useState } from 'react';
import { Button } from '../../../../components/Button';
import { Notice } from '../../../../components/Notice';
import { TableScroll } from '../../../../components/TableScroll';
import { client } from '../../../../lib/api';
import { errorMessage } from '../../../../lib/errors';
import { MODULE_KEYS, MODULE_LABELS, yesNo } from '../../../../lib/format';
import type { SectionProps } from './sections';

export function ModulesSection({ tenant, onChanged, onMessage }: SectionProps) {
  const [allowed, setAllowed] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setAllowed(Object.fromEntries(tenant.modules.map((m) => [m.key, m.allowedByPlan])));
  }, [tenant.modules]);

  async function save() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await client.setEntitlements(
        tenant.id,
        MODULE_KEYS.map((key: ModuleKey) => ({ key, enabledByPlan: allowed[key] ?? false })),
      );
      onMessage('Modules opgeslagen.');
      onChanged();
    } catch (e: unknown) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card" aria-labelledby="sec-modules">
      <h2 id="sec-modules">Modules</h2>
      {error ? <Notice kind="error">{error}</Notice> : null}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <TableScroll label="Modules (scrollbare tabel)">
          <table>
            <caption>Modules</caption>
            <thead>
              <tr>
                <th scope="col">Module</th>
                <th scope="col">Toegestaan door abonnement</th>
                <th scope="col">Ingeschakeld door onderneming</th>
                <th scope="col">Effectief</th>
              </tr>
            </thead>
            <tbody>
              {MODULE_KEYS.map((key) => {
                const status = tenant.modules.find((m) => m.key === key);
                return (
                  <tr key={key}>
                    <th scope="row">{MODULE_LABELS[key]}</th>
                    <td>
                      <label className="check">
                        <input
                          type="checkbox"
                          checked={allowed[key] ?? false}
                          onChange={(event) => {
                            setAllowed((prev) => ({ ...prev, [key]: event.target.checked }));
                          }}
                        />
                        <span className="visually-hidden">
                          Toegestaan door abonnement: {MODULE_LABELS[key]}
                        </span>
                      </label>
                    </td>
                    <td>{status ? yesNo(status.enabledByTenant) : '-'}</td>
                    <td>{status ? yesNo(status.enabled) : '-'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableScroll>
        <Button type="submit" disabled={busy}>
          Modules opslaan
        </Button>
      </form>
    </section>
  );
}
