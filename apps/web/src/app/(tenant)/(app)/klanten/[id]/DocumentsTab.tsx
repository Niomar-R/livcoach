'use client';

import type { FormEvent } from 'react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '../../../../../components/Button';
import { DataState } from '../../../../../components/DataState';
import { ErrorNotice } from '../../../../../components/ErrorNotice';
import { Checkbox, Field, TextField } from '../../../../../components/Field';
import { LiveStatus } from '../../../../../components/Notice';
import { Badge, fileTone } from '../../../../../components/StatusBadge';
import { client, sameOriginStorageUrl } from '../../../../../lib/api';
import { FILE_STATUS_LABELS, formatDateTime, label } from '../../../../../lib/format';
import { useCan } from '../../../../../lib/session';
import { useAction } from '../../../../../lib/useAction';
import { useAsync } from '../../../../../lib/useAsync';

const POLL_MS = 1500;

/** Bestandstypen en grootte volgen de API (`files`); de API weigert wat niet past. */
export function DocumentsTab({ clientId }: { clientId: string }) {
  const canWrite = useCan('crm.documents.write');
  const [archived, setArchived] = useState(false);
  const list = useAsync(() => client.listDocuments(clientId, archived), [clientId, archived]);
  const [title, setTitle] = useState('');
  const [visible, setVisible] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const action = useAction();
  const download = useAction();

  // Zolang een bestand nog wordt gecontroleerd (scan) blijft de lijst verversen.
  const pending = list.data?.some(
    (d) => d.file.status === 'pending_upload' || d.file.status === 'scanning',
  );
  const reload = list.reload;
  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(reload, POLL_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [pending, list.data, reload]);

  async function upload(e: FormEvent) {
    e.preventDefault();
    if (!file) return;
    setMessage(null);
    const ok = await action.run(async () => {
      const created = await client.createDocument(clientId, {
        title: title.trim() || file.name,
        filename: file.name,
        contentType: file.type || 'application/octet-stream',
        sizeBytes: file.size,
        visibleToClient: visible,
      });
      await client.putToTarget(
        { ...created.upload, url: sameOriginStorageUrl(created.upload.url) },
        file,
      );
      await client.completeDocument(clientId, created.documentId);
    });
    if (ok) {
      setMessage('Het bestand is geüpload en wordt gecontroleerd op virussen.');
      setTitle('');
      setFile(null);
      if (fileRef.current) fileRef.current.value = '';
    }
    list.reload();
  }

  async function open(documentId: string) {
    await download.run(async () => {
      const { url } = await client.documentDownloadUrl(clientId, documentId);
      window.open(sameOriginStorageUrl(url), '_blank', 'noopener');
    });
  }
  async function patch(id: string, input: { visibleToClient?: boolean; archived?: boolean }) {
    if (await action.run(() => client.updateDocument(clientId, id, input))) list.reload();
  }

  return (
    <div className="stack">
      <LiveStatus message={message} />
      <ErrorNotice error={action.error} />
      <ErrorNotice error={download.error} />
      {canWrite ? (
        <form
          className="card stack"
          onSubmit={(e) => void upload(e)}
          aria-label="Document uploaden"
        >
          <h2>Document uploaden</h2>
          <Field label="Bestand">
            {(c) => (
              <input
                className="input"
                type="file"
                required
                ref={fileRef}
                onChange={(e) => {
                  setFile(e.target.files?.[0] ?? null);
                }}
                {...c}
              />
            )}
          </Field>
          <TextField
            label="Titel"
            hint="Zonder titel wordt de bestandsnaam gebruikt."
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
            }}
          />
          <Checkbox
            label="Zichtbaar voor de klant (na een schone controle)"
            checked={visible}
            onChange={(e) => {
              setVisible(e.target.checked);
            }}
          />
          <div>
            <Button type="submit" disabled={action.busy || !file}>
              {action.busy ? 'Uploaden...' : 'Uploaden'}
            </Button>
          </div>
        </form>
      ) : null}
      <Checkbox
        label="Ook gearchiveerde documenten tonen"
        checked={archived}
        onChange={(e) => {
          setArchived(e.target.checked);
        }}
      />
      <DataState
        status={list.status}
        error={list.error}
        onRetry={list.reload}
        empty={list.data?.length === 0}
        emptyText="Nog geen documenten."
      >
        <ul className="list-plain">
          {list.data?.map((d) => (
            <li key={d.id} className="list-item">
              <span>
                <strong>{d.title}</strong>{' '}
                <span className="muted">
                  {d.file.originalName ?? ''} - {formatDateTime(d.createdAt)}
                </span>{' '}
                <Badge tone={fileTone(d.file.status)}>
                  {label(FILE_STATUS_LABELS, d.file.status)}
                </Badge>
                {d.visibleToClient ? (
                  <>
                    {' '}
                    <Badge tone="info">Zichtbaar voor klant</Badge>
                  </>
                ) : null}
                {d.archivedAt ? (
                  <>
                    {' '}
                    <Badge>Gearchiveerd</Badge>
                  </>
                ) : null}
              </span>
              <span className="btn-group">
                {d.file.status === 'available' ? (
                  <Button
                    small
                    variant="secondary"
                    disabled={download.busy}
                    onClick={() => void open(d.id)}
                  >
                    Downloaden
                  </Button>
                ) : null}
                {canWrite ? (
                  <>
                    <Button
                      small
                      variant="secondary"
                      disabled={action.busy}
                      onClick={() => void patch(d.id, { visibleToClient: !d.visibleToClient })}
                    >
                      {d.visibleToClient ? 'Verbergen voor klant' : 'Tonen aan klant'}
                    </Button>
                    <Button
                      small
                      variant="secondary"
                      disabled={action.busy}
                      onClick={() => void patch(d.id, { archived: !d.archivedAt })}
                    >
                      {d.archivedAt ? 'Herstellen' : 'Archiveren'}
                    </Button>
                  </>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      </DataState>
    </div>
  );
}
