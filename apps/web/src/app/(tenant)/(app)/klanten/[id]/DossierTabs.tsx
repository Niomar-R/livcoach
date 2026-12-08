'use client';

import type { FormEvent } from 'react';
import { useState } from 'react';
import { Button } from '../../../../../components/Button';
import { DataState } from '../../../../../components/DataState';
import { ErrorNotice } from '../../../../../components/ErrorNotice';
import { TextField, Field } from '../../../../../components/Field';
import { Checkbox } from '../../../../../components/Field';
import { Badge } from '../../../../../components/StatusBadge';
import { client } from '../../../../../lib/api';
import {
  GOAL_STATUS_LABELS,
  PREFERENCE_SUGGESTIONS,
  formatDate,
  formatDateTime,
  label,
} from '../../../../../lib/format';
import { useCan } from '../../../../../lib/session';
import { useAction } from '../../../../../lib/useAction';
import { useAsync } from '../../../../../lib/useAsync';

export function GoalsTab({ clientId }: { clientId: string }) {
  const canWrite = useCan('crm.goals.write');
  const [archived, setArchived] = useState(false);
  const list = useAsync(() => client.listGoals(clientId, archived), [clientId, archived]);
  const [description, setDescription] = useState('');
  const [target, setTarget] = useState('');
  const action = useAction();

  async function add(e: FormEvent) {
    e.preventDefault();
    const ok = await action.run(() =>
      client.createGoal(clientId, {
        description: description.trim(),
        ...(target ? { targetDate: target } : {}),
      }),
    );
    if (ok) {
      setDescription('');
      setTarget('');
      list.reload();
    }
  }
  async function setStatus(id: string, status: 'open' | 'achieved' | 'abandoned') {
    if (await action.run(() => client.updateGoal(clientId, id, { status }))) list.reload();
  }
  async function archive(id: string, value: boolean) {
    if (await action.run(() => client.updateGoal(clientId, id, { archived: value }))) list.reload();
  }

  return (
    <div className="stack">
      <ErrorNotice error={action.error} />
      {canWrite ? (
        <form className="card row" onSubmit={(e) => void add(e)} aria-label="Doel toevoegen">
          <TextField
            label="Nieuw doel"
            required
            value={description}
            onChange={(e) => {
              setDescription(e.target.value);
            }}
          />
          <TextField
            label="Streefdatum"
            type="date"
            value={target}
            onChange={(e) => {
              setTarget(e.target.value);
            }}
          />
          <Button type="submit" disabled={action.busy}>
            Doel toevoegen
          </Button>
        </form>
      ) : null}
      <Checkbox
        label="Ook gearchiveerde doelen tonen"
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
        emptyText="Nog geen doelen vastgelegd."
      >
        <ul className="list-plain">
          {list.data?.map((g) => (
            <li key={g.id} className="list-item">
              <span>
                {g.description}
                {g.targetDate ? (
                  <span className="muted"> (streefdatum {formatDate(g.targetDate)})</span>
                ) : null}{' '}
                <Badge tone={g.status === 'achieved' ? 'success' : 'neutral'}>
                  {label(GOAL_STATUS_LABELS, g.status)}
                </Badge>
                {g.archivedAt ? (
                  <>
                    {' '}
                    <Badge>Gearchiveerd</Badge>
                  </>
                ) : null}
              </span>
              {canWrite ? (
                <span className="btn-group">
                  {g.status !== 'achieved' ? (
                    <Button
                      small
                      variant="secondary"
                      disabled={action.busy}
                      onClick={() => void setStatus(g.id, 'achieved')}
                    >
                      Behaald
                    </Button>
                  ) : null}
                  {g.status !== 'open' ? (
                    <Button
                      small
                      variant="secondary"
                      disabled={action.busy}
                      onClick={() => void setStatus(g.id, 'open')}
                    >
                      Heropenen
                    </Button>
                  ) : null}
                  {g.status === 'open' ? (
                    <Button
                      small
                      variant="secondary"
                      disabled={action.busy}
                      onClick={() => void setStatus(g.id, 'abandoned')}
                    >
                      Loslaten
                    </Button>
                  ) : null}
                  <Button
                    small
                    variant="secondary"
                    disabled={action.busy}
                    onClick={() => void archive(g.id, !g.archivedAt)}
                  >
                    {g.archivedAt ? 'Herstellen' : 'Archiveren'}
                  </Button>
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      </DataState>
    </div>
  );
}

export function PreferencesTab({ clientId }: { clientId: string }) {
  const canWrite = useCan('crm.preferences.write');
  const list = useAsync(() => client.listPreferences(clientId), [clientId]);
  const [key, setKey] = useState('');
  const [value, setValue] = useState('');
  const action = useAction();

  async function save(e: FormEvent) {
    e.preventDefault();
    const ok = await action.run(() => client.setPreference(clientId, key.trim(), value.trim()));
    if (ok) {
      setKey('');
      setValue('');
      list.reload();
    }
  }
  async function remove(k: string) {
    if (await action.run(() => client.removePreference(clientId, k))) list.reload();
  }

  return (
    <div className="stack">
      <ErrorNotice error={action.error} />
      {canWrite ? (
        <form className="card row" onSubmit={(e) => void save(e)} aria-label="Voorkeur opslaan">
          <Field label="Onderwerp" hint="Kleine letters, cijfers, punt en underscore">
            {(c) => (
              <>
                <input
                  className="input"
                  list="pref-keys"
                  required
                  pattern="[a-z][a-z0-9_.]{0,63}"
                  value={key}
                  onChange={(e) => {
                    setKey(e.target.value);
                  }}
                  {...c}
                />
                <datalist id="pref-keys">
                  {PREFERENCE_SUGGESTIONS.map((s) => (
                    <option key={s} value={s} />
                  ))}
                </datalist>
              </>
            )}
          </Field>
          <TextField
            label="Waarde"
            required
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
            }}
          />
          <Button type="submit" disabled={action.busy}>
            Opslaan
          </Button>
        </form>
      ) : null}
      <DataState
        status={list.status}
        error={list.error}
        onRetry={list.reload}
        empty={list.data?.length === 0}
        emptyText="Nog geen voorkeuren vastgelegd."
      >
        <ul className="list-plain">
          {list.data?.map((p) => (
            <li key={p.key} className="list-item">
              <span>
                <code>{p.key}</code>: {p.value}
              </span>
              {canWrite ? (
                <Button
                  small
                  variant="secondary"
                  disabled={action.busy}
                  onClick={() => void remove(p.key)}
                >
                  Verwijderen
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      </DataState>
    </div>
  );
}

export function NotesTab({ clientId }: { clientId: string }) {
  const canWrite = useCan('crm.notes.write');
  const [archived, setArchived] = useState(false);
  const list = useAsync(() => client.listNotes(clientId, archived), [clientId, archived]);
  const [body, setBody] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const action = useAction();

  async function add(e: FormEvent) {
    e.preventDefault();
    if (await action.run(() => client.createNote(clientId, body.trim()))) {
      setBody('');
      list.reload();
    }
  }
  async function saveEdit(id: string) {
    if (await action.run(() => client.updateNote(clientId, id, { body: draft.trim() }))) {
      setEditing(null);
      list.reload();
    }
  }
  async function archive(id: string, value: boolean) {
    if (await action.run(() => client.updateNote(clientId, id, { archived: value }))) list.reload();
  }

  return (
    <div className="stack">
      <p className="muted">
        Coachnotities zijn privé voor het team en nooit zichtbaar voor de klant.
      </p>
      <ErrorNotice error={action.error} />
      {canWrite ? (
        <form className="card stack" onSubmit={(e) => void add(e)} aria-label="Notitie toevoegen">
          <Field label="Nieuwe notitie">
            {(c) => (
              <textarea
                className="input"
                required
                value={body}
                onChange={(e) => {
                  setBody(e.target.value);
                }}
                {...c}
              />
            )}
          </Field>
          <div>
            <Button type="submit" disabled={action.busy}>
              Notitie toevoegen
            </Button>
          </div>
        </form>
      ) : null}
      <Checkbox
        label="Ook gearchiveerde notities tonen"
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
        emptyText="Nog geen notities."
      >
        <ul className="list-plain">
          {list.data?.map((n) => (
            <li key={n.id} className="list-item">
              <div style={{ flex: '1 1 20rem' }}>
                {editing === n.id ? (
                  <div className="stack">
                    <Field label="Notitie bewerken">
                      {(c) => (
                        <textarea
                          className="input"
                          value={draft}
                          onChange={(e) => {
                            setDraft(e.target.value);
                          }}
                          {...c}
                        />
                      )}
                    </Field>
                    <div className="btn-group">
                      <Button small disabled={action.busy} onClick={() => void saveEdit(n.id)}>
                        Opslaan
                      </Button>
                      <Button
                        small
                        variant="secondary"
                        onClick={() => {
                          setEditing(null);
                        }}
                      >
                        Annuleren
                      </Button>
                    </div>
                  </div>
                ) : (
                  <>
                    <p style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{n.body}</p>
                    <span className="muted">
                      {formatDateTime(n.createdAt)}
                      {n.archivedAt ? ' (gearchiveerd)' : ''}
                    </span>
                  </>
                )}
              </div>
              {canWrite && editing !== n.id ? (
                <span className="btn-group">
                  <Button
                    small
                    variant="secondary"
                    onClick={() => {
                      setEditing(n.id);
                      setDraft(n.body);
                    }}
                  >
                    Bewerken
                  </Button>
                  <Button
                    small
                    variant="secondary"
                    disabled={action.busy}
                    onClick={() => void archive(n.id, !n.archivedAt)}
                  >
                    {n.archivedAt ? 'Herstellen' : 'Archiveren'}
                  </Button>
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      </DataState>
    </div>
  );
}
