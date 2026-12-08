'use client';

import { useState } from 'react';
import { Button } from '../../../../../components/Button';
import { DataState } from '../../../../../components/DataState';
import { ConfirmDialog } from '../../../../../components/Dialog';
import { ErrorNotice } from '../../../../../components/ErrorNotice';
import { SelectField, TextField } from '../../../../../components/Field';
import { Badge } from '../../../../../components/StatusBadge';
import { client } from '../../../../../lib/api';
import { formatDate, formatDuration, formatMoney, toDateInput } from '../../../../../lib/format';
import { useCan } from '../../../../../lib/session';
import { useAction } from '../../../../../lib/useAction';
import { useAsync } from '../../../../../lib/useAsync';
import { useIdempotencyKey } from '../../../../../lib/useIdempotencyKey';

const STATUS: Record<string, string> = {
  active: 'Actief',
  ended: 'Afgelopen',
  cancelled: 'Geannuleerd',
};

export function ClientPackagesTab({ clientId }: { clientId: string }) {
  const canWrite = useCan('crm.packages.write');
  const list = useAsync(() => client.listClientPackages(clientId), [clientId]);
  const available = useAsync(() => client.listPackages({ limit: 100 }), []);
  const [packageId, setPackageId] = useState('');
  const [startsOn, setStartsOn] = useState(toDateInput(new Date()));
  const [endsOn, setEndsOn] = useState('');
  const [closeId, setCloseId] = useState<string | null>(null);
  const idem = useIdempotencyKey();
  const action = useAction();

  async function link() {
    const ok = await action.run(() =>
      client.linkPackage(
        clientId,
        { packageId, startsOn, ...(endsOn ? { endsOn } : {}) },
        idem.key(),
      ),
    );
    if (ok) {
      idem.renew();
      setPackageId('');
      setEndsOn('');
      list.reload();
    }
  }
  async function close(status: 'ended' | 'cancelled') {
    if (!closeId) return;
    const ok = await action.run(() => client.updateClientPackage(clientId, closeId, { status }));
    setCloseId(null);
    if (ok) list.reload();
  }

  return (
    <div className="stack">
      <p className="muted">
        Prijs en looptijd zijn een momentopname van het pakket bij het koppelen.
      </p>
      <ErrorNotice error={action.error} />
      {canWrite ? (
        <form
          className="card row"
          aria-label="Pakket koppelen"
          onSubmit={(e) => {
            e.preventDefault();
            void link();
          }}
        >
          <SelectField
            label="Pakket"
            required
            value={packageId}
            onChange={(e) => {
              setPackageId(e.target.value);
            }}
          >
            <option value="">Kies een pakket</option>
            {available.data?.items.map((p) => (
              <option
                key={p.id}
                value={p.id}
              >{`${p.name} (${formatMoney(p.priceCents, p.currency)})`}</option>
            ))}
          </SelectField>
          <TextField
            label="Startdatum"
            type="date"
            required
            value={startsOn}
            onChange={(e) => {
              setStartsOn(e.target.value);
            }}
          />
          <TextField
            label="Einddatum"
            type="date"
            hint="Leeg: volgt uit de looptijd"
            value={endsOn}
            onChange={(e) => {
              setEndsOn(e.target.value);
            }}
          />
          <Button type="submit" disabled={!packageId || action.busy}>
            Pakket koppelen
          </Button>
        </form>
      ) : null}
      <DataState
        status={list.status}
        error={list.error}
        onRetry={list.reload}
        empty={list.data?.length === 0}
        emptyText="Nog geen pakketten gekoppeld."
      >
        <ul className="list-plain">
          {list.data?.map((p) => (
            <li key={p.id} className="list-item">
              <span>
                <strong>{p.name}</strong> - {formatMoney(p.priceCents, p.currency)} -{' '}
                {formatDuration(p.durationDays)}
                <br />
                <span className="muted">
                  {formatDate(p.startsOn)} t/m {p.endsOn ? formatDate(p.endsOn) : 'onbepaald'}
                </span>{' '}
                <Badge tone={p.status === 'active' ? 'success' : 'neutral'}>
                  {STATUS[p.status] ?? p.status}
                </Badge>
              </span>
              {canWrite && p.status === 'active' ? (
                <Button
                  small
                  variant="secondary"
                  onClick={() => {
                    setCloseId(p.id);
                  }}
                >
                  Afsluiten
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      </DataState>
      <ConfirmDialog
        open={closeId !== null}
        title="Koppeling afsluiten"
        busy={action.busy}
        confirmLabel="Beëindigen"
        onConfirm={() => void close('ended')}
        onCancel={() => {
          setCloseId(null);
        }}
      >
        <p>
          Beëindigen laat de koppeling in het overzicht staan. Wilt u haar annuleren in plaats van
          beëindigen?
        </p>
        <Button variant="danger" disabled={action.busy} onClick={() => void close('cancelled')}>
          Annuleren in plaats van beëindigen
        </Button>
      </ConfirmDialog>
    </div>
  );
}
