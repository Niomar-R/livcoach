'use client';

import { useEffect, useState } from 'react';
import { Button } from '../../../../../components/Button';
import { DataState } from '../../../../../components/DataState';
import { ConfirmDialog } from '../../../../../components/Dialog';
import { ErrorNotice } from '../../../../../components/ErrorNotice';
import { TextField } from '../../../../../components/Field';
import { LiveStatus } from '../../../../../components/Notice';
import { Badge } from '../../../../../components/StatusBadge';
import { client, sameOriginStorageUrl } from '../../../../../lib/api';
import { formatDateTime, label } from '../../../../../lib/format';
import { useCan } from '../../../../../lib/session';
import { useAction } from '../../../../../lib/useAction';
import { useAsync } from '../../../../../lib/useAsync';
import { useIdempotencyKey } from '../../../../../lib/useIdempotencyKey';

const POLL_MS = 1500;

const EXPORT_LABELS: Record<string, string> = {
  queued: 'In de wachtrij',
  generating: 'Wordt samengesteld',
  ready: 'Klaar',
  failed: 'Mislukt',
  expired: 'Verlopen',
};

const DELETION_LABELS: Record<string, string> = {
  scheduled: 'Gepland',
  purging: 'Wordt uitgevoerd',
  failed: 'Mislukt, wordt opnieuw geprobeerd',
  cancelled: 'Geannuleerd',
  completed: 'Voltooid',
};

/** Export en definitieve verwijdering van één klant (AVG); de server bewaakt alle voorwaarden. */
export function PrivacyTab({
  clientId,
  clientName,
  archived,
}: {
  clientId: string;
  clientName: string;
  archived: boolean;
}) {
  const canExport = useCan('privacy.export.request');
  const canDelete = useCan('privacy.deletion.request');
  const exports = useAsync(
    () => (canExport ? client.listClientExports({ clientId }) : Promise.resolve(null)),
    [clientId, canExport],
  );
  const deletions = useAsync(
    () => (canDelete ? client.listClientDeletions({ clientId }) : Promise.resolve(null)),
    [clientId, canDelete],
  );
  const [message, setMessage] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmName, setConfirmName] = useState('');
  const exportAction = useAction();
  const downloadAction = useAction();
  const deleteAction = useAction();
  const cancelAction = useAction();
  const exportKey = useIdempotencyKey();
  const deleteKey = useIdempotencyKey();

  const exportBusy = exports.data?.items.some(
    (j) => j.status === 'queued' || j.status === 'generating',
  );
  const reloadExports = exports.reload;
  useEffect(() => {
    if (!exportBusy) return;
    const timer = setTimeout(reloadExports, POLL_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [exportBusy, exports.data, reloadExports]);

  const activeDeletion = deletions.data?.items.find(
    (j) => j.status === 'scheduled' || j.status === 'purging' || j.status === 'failed',
  );

  async function requestExport() {
    setMessage(null);
    const ok = await exportAction.run(() => client.requestClientExport(clientId, exportKey.key()));
    if (ok) {
      exportKey.renew();
      setMessage('De export wordt samengesteld.');
      exports.reload();
    }
  }
  async function download(id: string) {
    await downloadAction.run(async () => {
      const { url } = await client.clientExportDownloadUrl(id);
      window.open(sameOriginStorageUrl(url), '_blank', 'noopener');
    });
  }
  async function requestDeletion() {
    const ok = await deleteAction.run(() =>
      client.requestClientDeletion(clientId, confirmName.trim(), deleteKey.key()),
    );
    if (ok) {
      deleteKey.renew();
      setConfirmOpen(false);
      setConfirmName('');
      setMessage('De verwijdering is gepland. Tot het moment van uitvoering kunt u annuleren.');
      deletions.reload();
    }
  }
  async function cancel(id: string) {
    const ok = await cancelAction.run(() => client.cancelClientDeletion(id));
    if (ok) {
      setMessage('De geplande verwijdering is geannuleerd.');
      deletions.reload();
    }
  }

  return (
    <div className="stack">
      <LiveStatus message={message} />
      {canExport ? (
        <section className="card stack" aria-label="Gegevensexport">
          <h2>Gegevensexport</h2>
          <p className="muted">
            Een ZIP met alle gegevens en documenten van deze klant. De export blijft 7 dagen
            beschikbaar en wordt daarna automatisch gewist.
          </p>
          <ErrorNotice error={exportAction.error} />
          <ErrorNotice error={downloadAction.error} />
          <div>
            <Button disabled={exportAction.busy || exportBusy} onClick={() => void requestExport()}>
              Export aanmaken
            </Button>
          </div>
          <DataState
            status={exports.status}
            error={exports.error}
            onRetry={exports.reload}
            empty={exports.data?.items.length === 0}
            emptyText="Nog geen exports."
          >
            <ul className="list-plain">
              {exports.data?.items.map((j) => (
                <li key={j.id} className="list-item">
                  <span>
                    {formatDateTime(j.requestedAt)}{' '}
                    <Badge tone={j.status === 'ready' ? 'success' : 'neutral'}>
                      {label(EXPORT_LABELS, j.status)}
                    </Badge>
                    {j.status === 'ready' && j.expiresAt ? (
                      <span className="muted"> (tot {formatDateTime(j.expiresAt)})</span>
                    ) : null}
                  </span>
                  {j.status === 'ready' ? (
                    <Button
                      small
                      variant="secondary"
                      disabled={downloadAction.busy}
                      onClick={() => void download(j.id)}
                    >
                      Downloaden
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          </DataState>
        </section>
      ) : null}
      {canDelete ? (
        <section className="card stack" aria-label="Definitieve verwijdering">
          <h2>Definitieve verwijdering</h2>
          <p className="muted">
            Verwijdert het dossier en alle bijbehorende gegevens en documenten onherroepelijk, na
            een bedenktijd van 7 dagen. Alleen mogelijk voor een gearchiveerd dossier. Maak
            eventueel eerst een export.
          </p>
          <ErrorNotice error={cancelAction.error} />
          <DataState status={deletions.status} error={deletions.error} onRetry={deletions.reload}>
            {deletions.data?.items.map((j) => (
              <p key={j.id} className="list-item">
                <span>
                  {formatDateTime(j.requestedAt)}{' '}
                  <Badge tone={j.status === 'completed' ? 'success' : 'neutral'}>
                    {label(DELETION_LABELS, j.status)}
                  </Badge>
                  {j.status === 'scheduled' ? (
                    <span className="muted"> (uitvoering na {formatDateTime(j.executeAfter)})</span>
                  ) : null}
                </span>
                {j.status === 'scheduled' ? (
                  <Button
                    small
                    variant="secondary"
                    disabled={cancelAction.busy}
                    onClick={() => void cancel(j.id)}
                  >
                    Annuleren
                  </Button>
                ) : null}
              </p>
            ))}
          </DataState>
          {!archived ? (
            <p className="muted">
              Archiveer eerst het dossier om de verwijdering te kunnen plannen.
            </p>
          ) : null}
          {archived && !activeDeletion ? (
            <div>
              <Button
                variant="secondary"
                onClick={() => {
                  deleteAction.clear();
                  setConfirmOpen(true);
                }}
              >
                Verwijdering plannen
              </Button>
            </div>
          ) : null}
          <ConfirmDialog
            open={confirmOpen}
            title="Verwijdering plannen"
            confirmLabel="Verwijdering plannen"
            danger
            busy={deleteAction.busy}
            error={deleteAction.error}
            onConfirm={() => void requestDeletion()}
            onCancel={() => {
              setConfirmOpen(false);
            }}
          >
            <p>
              Alle gegevens van deze klant worden na 7 dagen onherroepelijk verwijderd. Typ ter
              bevestiging de volledige naam: <strong>{clientName}</strong>
            </p>
            <TextField
              label="Volledige naam"
              value={confirmName}
              onChange={(e) => {
                setConfirmName(e.target.value);
              }}
            />
          </ConfirmDialog>
        </section>
      ) : null}
    </div>
  );
}
