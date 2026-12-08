'use client';

import { useState } from 'react';
import { Button } from '../../../../../components/Button';
import { DataState } from '../../../../../components/DataState';
import { ConfirmDialog } from '../../../../../components/Dialog';
import { ErrorNotice } from '../../../../../components/ErrorNotice';
import { SelectField } from '../../../../../components/Field';
import { Badge } from '../../../../../components/StatusBadge';
import { TableScroll } from '../../../../../components/TableScroll';
import { client } from '../../../../../lib/api';
import {
  CLIENT_STATUS_LABELS,
  CONSENT_LABELS,
  SOURCE_LABELS,
  formatDateTime,
  label,
} from '../../../../../lib/format';
import { useCan } from '../../../../../lib/session';
import { useAction } from '../../../../../lib/useAction';
import { useAsync } from '../../../../../lib/useAsync';

export function ConsentsTab({ clientId }: { clientId: string }) {
  const canWrite = useCan('crm.consents.write');
  const list = useAsync(() => client.listConsents(clientId), [clientId]);
  const defs = useAsync(() => client.consentDefinitions(), []);
  const [type, setType] = useState('');
  const [withdrawId, setWithdrawId] = useState<string | null>(null);
  const action = useAction();

  async function record() {
    const def = defs.data?.find((d) => d.type === type);
    if (!def) return;
    if (
      await action.run(() =>
        client.recordConsent(clientId, { type: def.type, version: def.version }),
      )
    ) {
      setType('');
      list.reload();
    }
  }
  async function withdraw() {
    if (!withdrawId) return;
    const ok = await action.run(() => client.withdrawConsent(clientId, withdrawId));
    setWithdrawId(null);
    if (ok) list.reload();
  }

  return (
    <div className="stack">
      <p className="muted">
        De toestemmingsteksten zijn concept tot de opdrachtgever ze vaststelt.
      </p>
      <ErrorNotice error={action.error} />
      {canWrite && defs.data ? (
        <div className="card row">
          <SelectField
            label="Toestemming vastleggen"
            value={type}
            onChange={(e) => {
              setType(e.target.value);
            }}
          >
            <option value="">Kies een toestemming</option>
            {defs.data.map((d) => (
              <option key={d.type} value={d.type}>
                {label(CONSENT_LABELS, d.type)}
              </option>
            ))}
          </SelectField>
          <Button disabled={!type || action.busy} onClick={() => void record()}>
            Vastleggen
          </Button>
        </div>
      ) : null}
      <DataState
        status={list.status}
        error={list.error}
        onRetry={list.reload}
        empty={list.data?.length === 0}
        emptyText="Nog geen toestemmingen vastgelegd."
      >
        <TableScroll label="Toestemmingen">
          <table>
            <thead>
              <tr>
                <th scope="col">Toestemming</th>
                <th scope="col">Versie</th>
                <th scope="col">Bron</th>
                <th scope="col">Gegeven</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {list.data?.map((c) => (
                <tr key={c.id}>
                  <td>{label(CONSENT_LABELS, c.consentType)}</td>
                  <td>{c.version}</td>
                  <td>{label(SOURCE_LABELS, c.source)}</td>
                  <td>{formatDateTime(c.grantedAt)}</td>
                  <td>
                    {c.withdrawnAt ? (
                      <Badge>{`Ingetrokken ${formatDateTime(c.withdrawnAt)}`}</Badge>
                    ) : (
                      <Badge tone="success">Geldig</Badge>
                    )}{' '}
                    {canWrite && !c.withdrawnAt ? (
                      <Button
                        small
                        variant="secondary"
                        disabled={action.busy}
                        onClick={() => {
                          setWithdrawId(c.id);
                        }}
                      >
                        Intrekken
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      </DataState>
      <ConfirmDialog
        open={withdrawId !== null}
        title="Toestemming intrekken"
        confirmLabel="Intrekken"
        danger
        busy={action.busy}
        onConfirm={() => void withdraw()}
        onCancel={() => {
          setWithdrawId(null);
        }}
      >
        <p>Het intrekken wordt vastgelegd met datum en tijd.</p>
      </ConfirmDialog>
    </div>
  );
}

export function HistoryTab({ clientId }: { clientId: string }) {
  const list = useAsync(() => client.clientStatusHistory(clientId), [clientId]);
  return (
    <DataState
      status={list.status}
      error={list.error}
      onRetry={list.reload}
      empty={list.data?.length === 0}
      emptyText="Nog geen statuswijzigingen."
    >
      <TableScroll label="Statusgeschiedenis">
        <table>
          <thead>
            <tr>
              <th scope="col">Moment</th>
              <th scope="col">Van</th>
              <th scope="col">Naar</th>
            </tr>
          </thead>
          <tbody>
            {list.data?.map((h) => (
              <tr key={h.id}>
                <td>{formatDateTime(h.changedAt)}</td>
                <td>{h.fromStatus ? label(CLIENT_STATUS_LABELS, h.fromStatus) : '-'}</td>
                <td>{label(CLIENT_STATUS_LABELS, h.toStatus)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
    </DataState>
  );
}
