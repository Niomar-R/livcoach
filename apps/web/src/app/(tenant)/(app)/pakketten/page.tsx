'use client';

import { useState } from 'react';
import type { ServicePackage } from '@livcoach/api-client';
import { Button } from '../../../../components/Button';
import { DataState } from '../../../../components/DataState';
import { Dialog } from '../../../../components/Dialog';
import { ErrorNotice } from '../../../../components/ErrorNotice';
import { Checkbox, TextField } from '../../../../components/Field';
import { LiveStatus } from '../../../../components/Notice';
import { LoadMore } from '../../../../components/LoadMore';
import { Badge } from '../../../../components/StatusBadge';
import { TableScroll } from '../../../../components/TableScroll';
import { client } from '../../../../lib/api';
import {
  centsToEuroInput,
  formatDuration,
  formatMoney,
  parseEuroToCents,
} from '../../../../lib/format';
import { useCan } from '../../../../lib/session';
import { useAction } from '../../../../lib/useAction';
import { useIdempotencyKey } from '../../../../lib/useIdempotencyKey';
import { usePaginated } from '../../../../lib/usePaginated';
import { usePageTitle } from '../../../../lib/usePageTitle';

export default function PackagesPage() {
  usePageTitle('Pakketten');
  const canWrite = useCan('crm.packages.write');
  const [archived, setArchived] = useState(false);
  const list = usePaginated(
    (cursor) =>
      client.listPackages({
        ...(cursor ? { cursor } : {}),
        ...(archived ? { archived: true } : {}),
        limit: 50,
      }),
    [archived],
  );
  const [editing, setEditing] = useState<ServicePackage | 'new' | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const action = useAction();

  async function toggleArchive(p: ServicePackage) {
    if (await action.run(() => client.updatePackage(p.id, { archived: !p.archivedAt }))) {
      setMessage(p.archivedAt ? 'Pakket hersteld.' : 'Pakket gearchiveerd.');
      list.reload();
    }
  }

  return (
    <div>
      <div className="page-head">
        <h1>Pakketten</h1>
        {canWrite ? (
          <Button
            onClick={() => {
              setEditing('new');
            }}
          >
            Pakket aanmaken
          </Button>
        ) : null}
      </div>
      <LiveStatus message={message} />
      <ErrorNotice error={action.error} />
      <Checkbox
        label="Alleen gearchiveerde pakketten"
        checked={archived}
        onChange={(e) => {
          setArchived(e.target.checked);
        }}
      />
      <DataState
        status={list.status}
        error={list.error}
        onRetry={list.reload}
        empty={list.items.length === 0}
        emptyText={
          archived
            ? 'Geen gearchiveerde pakketten.'
            : 'Nog geen pakketten. Maak het eerste pakket aan.'
        }
      >
        <TableScroll label="Pakketten">
          <table>
            <caption className="visually-hidden">Pakketten</caption>
            <thead>
              <tr>
                <th scope="col">Naam</th>
                <th scope="col">Prijs</th>
                <th scope="col">Looptijd</th>
                <th scope="col">Status</th>
                {canWrite ? <th scope="col">Acties</th> : null}
              </tr>
            </thead>
            <tbody>
              {list.items.map((p) => (
                <tr key={p.id}>
                  <td>
                    <strong>{p.name}</strong>
                    {p.description ? (
                      <>
                        <br />
                        <span className="muted">{p.description}</span>
                      </>
                    ) : null}
                  </td>
                  <td>{formatMoney(p.priceCents, p.currency)}</td>
                  <td>{formatDuration(p.durationDays)}</td>
                  <td>
                    {p.archivedAt ? (
                      <Badge>Gearchiveerd</Badge>
                    ) : (
                      <Badge tone="success">Actief</Badge>
                    )}
                  </td>
                  {canWrite ? (
                    <td>
                      <span className="btn-group">
                        <Button
                          small
                          variant="secondary"
                          onClick={() => {
                            setEditing(p);
                          }}
                        >
                          Wijzigen
                        </Button>
                        <Button
                          small
                          variant="secondary"
                          disabled={action.busy}
                          onClick={() => void toggleArchive(p)}
                        >
                          {p.archivedAt ? 'Herstellen' : 'Archiveren'}
                        </Button>
                      </span>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
        <LoadMore
          shown={list.items.length}
          hasMore={list.nextCursor !== null}
          loading={list.loadingMore}
          error={list.moreError}
          onLoadMore={list.loadMore}
        />
      </DataState>
      <PackageDialog
        target={editing}
        onClose={() => {
          setEditing(null);
        }}
        onSaved={(text) => {
          setEditing(null);
          setMessage(text);
          list.reload();
        }}
      />
    </div>
  );
}

function PackageDialog({
  target,
  onClose,
  onSaved,
}: {
  target: ServicePackage | 'new' | null;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  return (
    <Dialog
      open={target !== null}
      title={target === 'new' ? 'Pakket aanmaken' : 'Pakket wijzigen'}
      onClose={onClose}
    >
      {target ? (
        <PackageForm
          key={target === 'new' ? 'new' : target.id}
          target={target}
          onClose={onClose}
          onSaved={onSaved}
        />
      ) : null}
    </Dialog>
  );
}

function PackageForm({
  target,
  onClose,
  onSaved,
}: {
  target: ServicePackage | 'new';
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const existing = target === 'new' ? null : target;
  const [name, setName] = useState(existing?.name ?? '');
  const [description, setDescription] = useState(existing?.description ?? '');
  const [price, setPrice] = useState(existing ? centsToEuroInput(existing.priceCents) : '');
  const [days, setDays] = useState(existing?.durationDays?.toString() ?? '');
  const [localError, setLocalError] = useState<string | null>(null);
  const idem = useIdempotencyKey();
  const action = useAction();

  async function submit() {
    const cents = parseEuroToCents(price);
    if (cents === null) {
      setLocalError('Vul een geldig bedrag in, bijvoorbeeld 129,00.');
      return;
    }
    setLocalError(null);
    const duration = days.trim() ? Number(days) : null;
    const ok = await action.run(() =>
      existing
        ? client.updatePackage(existing.id, {
            name: name.trim(),
            description: description.trim() || null,
            priceCents: cents,
            durationDays: duration,
          })
        : client.createPackage(
            {
              name: name.trim(),
              priceCents: cents,
              ...(description.trim() ? { description: description.trim() } : {}),
              ...(duration !== null ? { durationDays: duration } : {}),
            },
            idem.key(),
          ),
    );
    if (ok) {
      idem.renew();
      onSaved(existing ? 'Pakket gewijzigd.' : 'Pakket aangemaakt.');
    }
  }

  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {localError ? (
        <div className="notice notice-error" role="alert">
          {localError}
        </div>
      ) : null}
      <ErrorNotice error={action.error} />
      <TextField
        label="Naam"
        required
        value={name}
        onChange={(e) => {
          setName(e.target.value);
        }}
      />
      <TextField
        label="Omschrijving"
        value={description}
        onChange={(e) => {
          setDescription(e.target.value);
        }}
      />
      <TextField
        label="Prijs (euro)"
        inputMode="decimal"
        required
        hint="Bijvoorbeeld 129,00"
        value={price}
        onChange={(e) => {
          setPrice(e.target.value);
        }}
      />
      <TextField
        label="Looptijd (dagen)"
        type="number"
        min={1}
        max={3650}
        hint="Leeg: geen vaste looptijd"
        value={days}
        onChange={(e) => {
          setDays(e.target.value);
        }}
      />
      {existing ? (
        <p className="muted">
          Een wijziging geldt voor nieuwe koppelingen; bestaande koppelingen behouden hun prijs en
          looptijd.
        </p>
      ) : null}
      <div className="dialog-actions">
        <Button variant="secondary" onClick={onClose} disabled={action.busy}>
          Annuleren
        </Button>
        <Button type="submit" disabled={action.busy}>
          Opslaan
        </Button>
      </div>
    </form>
  );
}
