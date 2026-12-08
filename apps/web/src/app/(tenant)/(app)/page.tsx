'use client';

import Link from 'next/link';
import { DataState } from '../../../components/DataState';
import { Badge, appointmentTone, clientStatusTone } from '../../../components/StatusBadge';
import { client } from '../../../lib/api';
import {
  APPOINTMENT_STATUS_LABELS,
  CLIENT_STATUS_LABELS,
  addDays,
  formatDateTime,
  fullName,
  label,
  startOfDay,
  startOfWeek,
} from '../../../lib/format';
import { evaluate, NAV_ITEMS } from '../../../lib/nav';
import { useSession } from '../../../lib/session';
import { useAsync } from '../../../lib/useAsync';
import { usePageTitle } from '../../../lib/usePageTitle';

/**
 * Dashboard (D-115: open, aanname eenvoudige basis): alleen gegevens uit bestaande endpoints. Een blok
 * verschijnt alleen als de module aan staat en het recht er is.
 */
export default function DashboardPage() {
  usePageTitle('Dashboard');
  const session = useSession();
  const input = { modules: session.modules, permissions: session.permissions };
  const show = (href: string) => {
    const item = NAV_ITEMS.find((i) => i.href === href);
    return item ? evaluate(item, input).kind === 'ok' : false;
  };
  const canInvites = session.permissions.includes('identity.invitations.read');
  return (
    <div>
      <h1>Dashboard</h1>
      <div className="stack">
        {show('/planning') ? <AppointmentsBlock /> : null}
        {show('/klanten') ? <RecentClients /> : null}
        {canInvites ? <PendingInvitations /> : null}
        {!show('/planning') && !show('/klanten') && !canInvites ? (
          <p>Er zijn voor u nog geen onderdelen beschikbaar.</p>
        ) : null}
      </div>
    </div>
  );
}

function AppointmentsBlock() {
  const state = useAsync(async () => {
    const today = startOfDay(new Date());
    const [day, week] = await Promise.all([
      client.listAppointments({
        from: today.toISOString(),
        to: addDays(today, 1).toISOString(),
        status: 'planned',
        limit: 10,
        includeTotal: true,
      }),
      client.listAppointments({
        from: today.toISOString(),
        to: addDays(startOfWeek(today), 7).toISOString(),
        status: 'planned',
        limit: 1,
        includeTotal: true,
      }),
    ]);
    return { day, week };
  }, []);
  return (
    <section className="card" aria-labelledby="dash-appointments">
      <h2 id="dash-appointments">Afspraken</h2>
      <DataState status={state.status} error={state.error} onRetry={state.reload}>
        {state.data ? (
          <>
            <p>
              <strong>{(state.data.day.total ?? state.data.day.items.length).toString()}</strong>{' '}
              vandaag, <strong>{(state.data.week.total ?? 0).toString()}</strong> de rest van deze
              week (vandaag meegeteld).
            </p>
            {state.data.day.items.length === 0 ? (
              <p className="muted">Geen afspraken vandaag.</p>
            ) : (
              <ul className="list-plain">
                {state.data.day.items.map((a) => (
                  <li key={a.id} className="list-item">
                    <span>
                      {formatDateTime(a.startsAt)} - {a.clientName ?? 'Klant'}
                    </span>
                    <Badge tone={appointmentTone(a.status)}>
                      {label(APPOINTMENT_STATUS_LABELS, a.status)}
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
            <p>
              <Link href="/planning">Naar de planning</Link>
            </p>
          </>
        ) : null}
      </DataState>
    </section>
  );
}

function RecentClients() {
  const state = useAsync(() => client.listClients({ limit: 5 }), []);
  return (
    <section className="card" aria-labelledby="dash-clients">
      <h2 id="dash-clients">Recente klanten</h2>
      <DataState
        status={state.status}
        error={state.error}
        onRetry={state.reload}
        empty={state.data?.items.length === 0}
        emptyText="Nog geen klanten."
      >
        <ul className="list-plain">
          {state.data?.items.map((c) => (
            <li key={c.id} className="list-item">
              <Link href={`/klanten/${c.id}`}>{fullName(c)}</Link>
              <Badge tone={clientStatusTone(c.status)}>
                {label(CLIENT_STATUS_LABELS, c.status)}
              </Badge>
            </li>
          ))}
        </ul>
        <p>
          <Link href="/klanten">Alle klanten</Link>
        </p>
      </DataState>
    </section>
  );
}

function PendingInvitations() {
  const state = useAsync(
    () => client.listStaffInvitations({ status: 'pending', limit: 10, includeTotal: true }),
    [],
  );
  return (
    <section className="card" aria-labelledby="dash-invitations">
      <h2 id="dash-invitations">Openstaande uitnodigingen voor personeel</h2>
      <DataState
        status={state.status}
        error={state.error}
        onRetry={state.reload}
        empty={state.data?.items.length === 0}
        emptyText="Geen openstaande uitnodigingen."
      >
        <ul className="list-plain">
          {state.data?.items.map((i) => (
            <li key={i.id} className="list-item">
              <span>{i.email}</span>
              <span className="muted">verloopt {formatDateTime(i.expiresAt)}</span>
            </li>
          ))}
        </ul>
        <p>
          <Link href="/instellingen">Naar de instellingen</Link>
        </p>
      </DataState>
    </section>
  );
}
