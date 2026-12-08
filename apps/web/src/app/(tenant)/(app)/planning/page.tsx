'use client';

import { useState } from 'react';
import type { Appointment } from '@livcoach/api-client';
import { Button } from '../../../../components/Button';
import { DataState } from '../../../../components/DataState';
import { ConfirmDialog, Dialog } from '../../../../components/Dialog';
import { ErrorNotice } from '../../../../components/ErrorNotice';
import { Checkbox, Field, SelectField, TextField } from '../../../../components/Field';
import { LiveStatus } from '../../../../components/Notice';
import { Badge, appointmentTone } from '../../../../components/StatusBadge';
import { client } from '../../../../lib/api';
import {
  APPOINTMENT_STATUS_LABELS,
  addDays,
  formatDay,
  formatTime,
  fromLocalInput,
  label,
  startOfDay,
  startOfWeek,
  toLocalInput,
} from '../../../../lib/format';
import { useSession } from '../../../../lib/session';
import { useAction } from '../../../../lib/useAction';
import { useAsync } from '../../../../lib/useAsync';
import { useDebounced } from '../../../../lib/useDebounced';
import { useIdempotencyKey } from '../../../../lib/useIdempotencyKey';
import { usePageTitle } from '../../../../lib/usePageTitle';

type View = 'week' | 'day';

async function loadAll(from: Date, to: Date): Promise<Appointment[]> {
  const out: Appointment[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 20; page += 1) {
    const result = await client.listAppointments({
      from: from.toISOString(),
      to: to.toISOString(),
      limit: 100,
      ...(cursor ? { cursor } : {}),
    });
    out.push(...result.items);
    if (!result.nextCursor) break;
    cursor = result.nextCursor;
  }
  return out.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}

export default function PlanningPage() {
  usePageTitle('Planning');
  const session = useSession();
  const canWrite = session.permissions.includes('scheduling.appointments.write');
  const [view, setView] = useState<View>('week');
  const [anchor, setAnchor] = useState(() => startOfDay(new Date()));
  const from = view === 'week' ? startOfWeek(anchor) : anchor;
  const to = addDays(from, view === 'week' ? 7 : 1);
  const list = useAsync(() => loadAll(from, to), [from.getTime(), to.getTime()]);
  const [editing, setEditing] = useState<Appointment | 'new' | null>(null);
  const [cancelTarget, setCancelTarget] = useState<Appointment | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const action = useAction();

  const days = Array.from({ length: view === 'week' ? 7 : 1 }, (_, i) => addDays(from, i));
  const step = view === 'week' ? 7 : 1;

  async function complete(a: Appointment) {
    if (await action.run(() => client.completeAppointment(a.id))) {
      setMessage('Afspraak afgerond.');
      list.reload();
    }
  }
  async function cancel() {
    if (!cancelTarget) return;
    const ok = await action.run(() => client.cancelAppointment(cancelTarget.id));
    setCancelTarget(null);
    if (ok) {
      setMessage('Afspraak geannuleerd.');
      list.reload();
    }
  }

  return (
    <div>
      <div className="page-head">
        <h1>Planning</h1>
        {canWrite ? (
          <Button
            onClick={() => {
              setEditing('new');
            }}
          >
            Afspraak aanmaken
          </Button>
        ) : null}
      </div>
      <div className="row row-center card" role="group" aria-label="Periode">
        <Button
          variant="secondary"
          onClick={() => {
            setAnchor(addDays(from, -step));
          }}
        >
          Vorige
        </Button>
        <Button
          variant="secondary"
          onClick={() => {
            setAnchor(startOfDay(new Date()));
          }}
        >
          Vandaag
        </Button>
        <Button
          variant="secondary"
          onClick={() => {
            setAnchor(addDays(from, step));
          }}
        >
          Volgende
        </Button>
        <SelectField
          label="Weergave"
          value={view}
          onChange={(e) => {
            setView(e.target.value as View);
          }}
        >
          <option value="week">Week</option>
          <option value="day">Dag</option>
        </SelectField>
        <strong aria-live="polite">
          {view === 'week'
            ? `${formatDay(from)} t/m ${formatDay(addDays(to, -1))}`
            : formatDay(from)}
        </strong>
      </div>
      <LiveStatus message={message} />
      <ErrorNotice error={action.error} />
      <DataState status={list.status} error={list.error} onRetry={list.reload}>
        {days.map((day) => {
          const items = (list.data ?? []).filter((a) => {
            const start = new Date(a.startsAt);
            return start >= day && start < addDays(day, 1);
          });
          return (
            <section key={day.getTime()} className="agenda-day" aria-label={formatDay(day)}>
              <h2 className="h3" style={{ fontSize: '1.05rem' }}>
                {formatDay(day)}
              </h2>
              {items.length === 0 ? (
                <p className="muted">Geen afspraken.</p>
              ) : (
                <ul className="list-plain">
                  {items.map((a) => (
                    <li key={a.id} className="list-item">
                      <span>
                        <strong>
                          {formatTime(a.startsAt)} - {formatTime(a.endsAt)}
                        </strong>{' '}
                        {a.clientName ?? 'Klant'}
                        {a.title ? ` - ${a.title}` : ''}
                        {a.isOnline ? ' (online)' : a.location ? ` (${a.location})` : ''}{' '}
                        <Badge tone={appointmentTone(a.status)}>
                          {label(APPOINTMENT_STATUS_LABELS, a.status)}
                        </Badge>
                        {a.trainerUserId === session.userId ? null : (
                          <span className="muted"> van een collega</span>
                        )}
                      </span>
                      {canWrite && a.status === 'planned' ? (
                        <span className="btn-group">
                          <Button
                            small
                            variant="secondary"
                            onClick={() => {
                              setEditing(a);
                            }}
                          >
                            Wijzigen
                          </Button>
                          <Button
                            small
                            variant="secondary"
                            disabled={action.busy}
                            onClick={() => void complete(a)}
                          >
                            Afronden
                          </Button>
                          <Button
                            small
                            variant="danger"
                            onClick={() => {
                              setCancelTarget(a);
                            }}
                          >
                            Annuleren
                          </Button>
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </DataState>
      <Dialog
        open={editing !== null}
        title={editing === 'new' ? 'Afspraak aanmaken' : 'Afspraak wijzigen'}
        onClose={() => {
          setEditing(null);
        }}
      >
        {editing ? (
          <AppointmentForm
            key={editing === 'new' ? 'new' : editing.id}
            target={editing}
            defaultStart={from}
            onClose={() => {
              setEditing(null);
            }}
            onSaved={(t) => {
              setEditing(null);
              setMessage(t);
              list.reload();
            }}
          />
        ) : null}
      </Dialog>
      <ConfirmDialog
        open={cancelTarget !== null}
        title="Afspraak annuleren"
        confirmLabel="Afspraak annuleren"
        danger
        busy={action.busy}
        onConfirm={() => void cancel()}
        onCancel={() => {
          setCancelTarget(null);
        }}
      >
        <p>
          De afspraak met {cancelTarget?.clientName ?? 'de klant'} wordt geannuleerd en blijft
          zichtbaar in de historie.
        </p>
      </ConfirmDialog>
    </div>
  );
}

function AppointmentForm({
  target,
  defaultStart,
  onClose,
  onSaved,
}: {
  target: Appointment | 'new';
  defaultStart: Date;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const existing = target === 'new' ? null : target;
  const base = new Date(Math.max(defaultStart.getTime(), startOfDay(new Date()).getTime()));
  base.setHours(9, 0, 0, 0);
  const [clientId, setClientId] = useState(existing?.clientId ?? '');
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim(), 250);
  const clients = useAsync(() => client.listClients({ limit: 20, ...(q ? { q } : {}) }), [q]);
  const [startsAt, setStartsAt] = useState(toLocalInput(existing?.startsAt ?? base.toISOString()));
  const [endsAt, setEndsAt] = useState(
    toLocalInput(existing?.endsAt ?? new Date(base.getTime() + 3_600_000).toISOString()),
  );
  const [title, setTitle] = useState(existing?.title ?? '');
  const [location, setLocation] = useState(existing?.location ?? '');
  const [online, setOnline] = useState(existing?.isOnline ?? false);
  const [notes, setNotes] = useState(existing?.notes ?? '');
  const [localError, setLocalError] = useState<string | null>(null);
  const idem = useIdempotencyKey();
  const action = useAction();

  async function submit() {
    const s = fromLocalInput(startsAt);
    const e = fromLocalInput(endsAt);
    if (!s || !e) return setLocalError('Vul een geldig begin- en eindtijdstip in.');
    if (!existing && !clientId) return setLocalError('Kies een klant.');
    setLocalError(null);
    const ok = await action.run(() =>
      existing
        ? client.updateAppointment(existing.id, {
            startsAt: s,
            endsAt: e,
            title: title.trim() || null,
            location: location.trim() || null,
            isOnline: online,
            notes: notes.trim() || null,
          })
        : client.createAppointment(
            {
              clientId,
              startsAt: s,
              endsAt: e,
              isOnline: online,
              ...(title.trim() ? { title: title.trim() } : {}),
              ...(location.trim() ? { location: location.trim() } : {}),
              ...(notes.trim() ? { notes: notes.trim() } : {}),
            },
            idem.key(),
          ),
    );
    if (ok) {
      idem.renew();
      onSaved(existing ? 'Afspraak gewijzigd.' : 'Afspraak aangemaakt.');
    }
  }

  return (
    <form
      className="stack"
      onSubmit={(ev) => {
        ev.preventDefault();
        void submit();
      }}
    >
      {localError ? (
        <div className="notice notice-error" role="alert">
          {localError}
        </div>
      ) : null}
      <ErrorNotice error={action.error} />
      {existing ? (
        <p>
          Klant: <strong>{existing.clientName ?? 'onbekend'}</strong>
        </p>
      ) : (
        <>
          <TextField
            label="Klant zoeken"
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
            }}
          />
          <SelectField
            label="Klant"
            required
            value={clientId}
            onChange={(e) => {
              setClientId(e.target.value);
            }}
          >
            <option value="">Kies een klant</option>
            {clients.data?.items.map((c) => (
              <option key={c.id} value={c.id}>{`${c.firstName} ${c.lastName}`}</option>
            ))}
          </SelectField>
        </>
      )}
      <div className="form-grid">
        <TextField
          label="Begin"
          type="datetime-local"
          required
          value={startsAt}
          onChange={(e) => {
            setStartsAt(e.target.value);
          }}
        />
        <TextField
          label="Einde"
          type="datetime-local"
          required
          value={endsAt}
          onChange={(e) => {
            setEndsAt(e.target.value);
          }}
        />
      </div>
      <TextField
        label="Titel"
        value={title}
        onChange={(e) => {
          setTitle(e.target.value);
        }}
      />
      <TextField
        label="Locatie"
        value={location}
        onChange={(e) => {
          setLocation(e.target.value);
        }}
      />
      <Checkbox
        label="Online afspraak"
        checked={online}
        onChange={(e) => {
          setOnline(e.target.checked);
        }}
      />
      <Field label="Interne notitie" hint="Nooit zichtbaar voor de klant">
        {(c) => (
          <textarea
            className="input"
            value={notes}
            onChange={(e) => {
              setNotes(e.target.value);
            }}
            {...c}
          />
        )}
      </Field>
      <div className="dialog-actions">
        <Button variant="secondary" onClick={onClose} disabled={action.busy}>
          Sluiten
        </Button>
        <Button type="submit" disabled={action.busy}>
          Opslaan
        </Button>
      </div>
    </form>
  );
}
