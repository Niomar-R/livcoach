'use client';

import { useState } from 'react';
import type { FormEvent } from 'react';
import type { ModuleKey, StaffRoleKey } from '@livcoach/api-client';
import { Button } from '../../../../components/Button';
import { DataState } from '../../../../components/DataState';
import { ConfirmDialog } from '../../../../components/Dialog';
import { ErrorNotice } from '../../../../components/ErrorNotice';
import { SelectField, TextField } from '../../../../components/Field';
import { LiveStatus } from '../../../../components/Notice';
import { Badge } from '../../../../components/StatusBadge';
import { client } from '../../../../lib/api';
import {
  INVITATION_STATUS_LABELS,
  MODULE_LABELS,
  ROLE_LABELS,
  formatDateTime,
  label,
} from '../../../../lib/format';
import { useSession } from '../../../../lib/session';
import { useAction } from '../../../../lib/useAction';
import { useAsync } from '../../../../lib/useAsync';
import { useIdempotencyKey } from '../../../../lib/useIdempotencyKey';
import { usePageTitle } from '../../../../lib/usePageTitle';

export default function SettingsPage() {
  usePageTitle('Instellingen');
  const session = useSession();
  const can = (code: string) => session.permissions.includes(code);
  return (
    <div className="stack">
      <h1>Instellingen</h1>
      {can('tenants.modules.manage') ? <ModulesSection /> : null}
      {can('identity.users.read') ? <StaffSection /> : null}
      {can('identity.invitations.read') ? <InvitationsSection /> : null}
      <OwnSessions />
      <PasswordSection />
    </div>
  );
}

function ModulesSection() {
  const session = useSession();
  const action = useAction();
  const [message, setMessage] = useState<string | null>(null);
  async function toggle(key: ModuleKey, enabled: boolean) {
    const ok = await action.run(async () => {
      await client.setModule(key, enabled);
      await session.reloadModules();
    });
    if (ok)
      setMessage(`${label(MODULE_LABELS, key)} is ${enabled ? 'ingeschakeld' : 'uitgeschakeld'}.`);
  }
  return (
    <section className="card stack" aria-labelledby="modules">
      <h2 id="modules">Modules</h2>
      <p className="muted">
        Een uitgeschakelde module verdwijnt uit het menu; de gegevens blijven bewaard. Modules die
        uw abonnement niet bevat kunt u niet inschakelen.
      </p>
      <LiveStatus message={message} />
      <ErrorNotice error={action.error} />
      <ul className="list-plain">
        {session.modules.map((m) => (
          <li key={m.key} className="list-item">
            <span>
              {label(MODULE_LABELS, m.key)}{' '}
              {!m.allowedByPlan ? (
                <Badge tone="warning">Niet in uw abonnement</Badge>
              ) : m.enabled ? (
                <Badge tone="success">Aan</Badge>
              ) : (
                <Badge>Uit</Badge>
              )}
            </span>
            {m.allowedByPlan ? (
              <Button
                small
                variant="secondary"
                disabled={action.busy}
                aria-label={`${m.enabledByTenant ? 'Uitschakelen' : 'Inschakelen'}: ${label(MODULE_LABELS, m.key)}`}
                onClick={() => void toggle(m.key, !m.enabledByTenant)}
              >
                {m.enabledByTenant ? 'Uitschakelen' : 'Inschakelen'}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

function StaffSection() {
  const session = useSession();
  const canAssign = session.permissions.includes('identity.roles.assign');
  const canRevoke = session.permissions.includes('identity.sessions.revoke');
  const users = useAsync(() => client.listUsers({ limit: 100, roleKey: undefined }), []);
  const action = useAction();
  const [message, setMessage] = useState<string | null>(null);
  const [revokeId, setRevokeId] = useState<string | null>(null);
  const staff = users.data?.items.filter((u) => u.roles.some((r) => r !== 'client'));

  async function setRole(id: string, roles: StaffRoleKey[]) {
    if (await action.run(() => client.setUserRoles(id, roles))) {
      setMessage('Rollen opgeslagen.');
      users.reload();
    }
  }
  async function revoke() {
    if (!revokeId) return;
    const id = revokeId;
    setRevokeId(null);
    if (await action.run(() => client.revokeUserSessions(id))) setMessage('Sessies ingetrokken.');
  }
  return (
    <section className="card stack" aria-labelledby="staff">
      <h2 id="staff">Personeel</h2>
      <LiveStatus message={message} />
      <ErrorNotice error={action.error} />
      <DataState
        status={users.status}
        error={users.error}
        onRetry={users.reload}
        empty={staff?.length === 0}
        emptyText="Geen personeel gevonden."
      >
        <ul className="list-plain">
          {staff?.map((u) => (
            <li key={u.id} className="list-item">
              <span>
                {u.email} {u.id === session.userId ? <span className="muted">(u)</span> : null}{' '}
                {u.roles.map((r) => (
                  <Badge key={r} tone="info">
                    {label(ROLE_LABELS, r)}
                  </Badge>
                ))}{' '}
                {u.status === 'deactivated' ? <Badge tone="warning">Gedeactiveerd</Badge> : null}
              </span>
              <span className="btn-group">
                {canAssign ? (
                  <SelectField
                    label={`Rol van ${u.email}`}
                    value={
                      u.roles.includes('owner')
                        ? u.roles.includes('trainer')
                          ? 'both'
                          : 'owner'
                        : 'trainer'
                    }
                    disabled={action.busy}
                    onChange={(e) =>
                      void setRole(
                        u.id,
                        e.target.value === 'both'
                          ? ['owner', 'trainer']
                          : [e.target.value as StaffRoleKey],
                      )
                    }
                  >
                    <option value="trainer">Trainer</option>
                    <option value="owner">Eigenaar</option>
                    <option value="both">Eigenaar en trainer</option>
                  </SelectField>
                ) : null}
                {canRevoke ? (
                  <Button
                    small
                    variant="secondary"
                    onClick={() => {
                      setRevokeId(u.id);
                    }}
                  >
                    Sessies intrekken
                  </Button>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      </DataState>
      <ConfirmDialog
        open={revokeId !== null}
        title="Sessies intrekken"
        confirmLabel="Intrekken"
        danger
        busy={action.busy}
        onConfirm={() => void revoke()}
        onCancel={() => {
          setRevokeId(null);
        }}
      >
        <p>
          Alle aangemelde sessies van dit account worden beëindigd. De persoon moet opnieuw
          inloggen.
        </p>
      </ConfirmDialog>
    </section>
  );
}

function InvitationsSection() {
  const session = useSession();
  const canManage = session.permissions.includes('identity.invitations.manage');
  const list = useAsync(() => client.listStaffInvitations({ limit: 50 }), []);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<StaffRoleKey>('trainer');
  const idem = useIdempotencyKey();
  const action = useAction();
  const [message, setMessage] = useState<string | null>(null);

  async function invite(e: FormEvent) {
    e.preventDefault();
    if (
      await action.run(() => client.inviteStaff({ email: email.trim(), roleKey: role }, idem.key()))
    ) {
      idem.renew();
      setMessage(`Uitnodiging verstuurd naar ${email.trim()}.`);
      setEmail('');
      list.reload();
    }
  }
  async function resend(id: string) {
    if (await action.run(() => client.resendStaffInvitation(id))) {
      setMessage('Uitnodiging opnieuw verstuurd.');
      list.reload();
    }
  }
  async function revoke(id: string) {
    if (await action.run(() => client.revokeStaffInvitation(id))) {
      setMessage('Uitnodiging ingetrokken.');
      list.reload();
    }
  }
  return (
    <section className="card stack" aria-labelledby="invitations">
      <h2 id="invitations">Personeel uitnodigen</h2>
      <LiveStatus message={message} />
      <ErrorNotice error={action.error} />
      {canManage ? (
        <form className="row" onSubmit={(e) => void invite(e)} aria-label="Personeel uitnodigen">
          <TextField
            label="E-mailadres"
            type="email"
            required
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
            }}
          />
          <SelectField
            label="Rol"
            value={role}
            onChange={(e) => {
              setRole(e.target.value as StaffRoleKey);
            }}
          >
            <option value="trainer">Trainer</option>
            <option value="owner">Eigenaar</option>
          </SelectField>
          <Button type="submit" disabled={action.busy}>
            Uitnodigen
          </Button>
        </form>
      ) : null}
      <DataState
        status={list.status}
        error={list.error}
        onRetry={list.reload}
        empty={list.data?.items.length === 0}
        emptyText="Nog geen uitnodigingen."
      >
        <ul className="list-plain">
          {list.data?.items.map((i) => (
            <li key={i.id} className="list-item">
              <span>
                {i.email} <Badge>{label(ROLE_LABELS, i.roleKey)}</Badge>{' '}
                <Badge tone={i.status === 'pending' ? 'info' : 'neutral'}>
                  {label(INVITATION_STATUS_LABELS, i.status)}
                </Badge>{' '}
                <span className="muted">verloopt {formatDateTime(i.expiresAt)}</span>
              </span>
              {canManage && (i.status === 'pending' || i.status === 'expired') ? (
                <span className="btn-group">
                  <Button
                    small
                    variant="secondary"
                    disabled={action.busy}
                    onClick={() => void resend(i.id)}
                  >
                    Opnieuw versturen
                  </Button>
                  {i.status === 'pending' ? (
                    <Button
                      small
                      variant="danger"
                      disabled={action.busy}
                      onClick={() => void revoke(i.id)}
                    >
                      Intrekken
                    </Button>
                  ) : null}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      </DataState>
    </section>
  );
}

function OwnSessions() {
  const list = useAsync(() => client.sessions(), []);
  const action = useAction();
  const [message, setMessage] = useState<string | null>(null);
  async function revoke(id: string) {
    if (await action.run(() => client.revokeSession(id))) {
      setMessage('Sessie ingetrokken.');
      list.reload();
    }
  }
  return (
    <section className="card stack" aria-labelledby="sessions">
      <h2 id="sessions">Mijn sessies</h2>
      <LiveStatus message={message} />
      <ErrorNotice error={action.error} />
      <DataState status={list.status} error={list.error} onRetry={list.reload}>
        <ul className="list-plain">
          {list.data?.map((s) => (
            <li key={s.id} className="list-item">
              <span>
                {s.device ?? 'Onbekend apparaat'}{' '}
                {s.current ? <Badge tone="success">Deze sessie</Badge> : null}
                <br />
                <span className="muted">Laatst actief {formatDateTime(s.lastUsedAt)}</span>
              </span>
              {s.current ? null : (
                <Button
                  small
                  variant="secondary"
                  disabled={action.busy}
                  onClick={() => void revoke(s.id)}
                >
                  Intrekken
                </Button>
              )}
            </li>
          ))}
        </ul>
      </DataState>
    </section>
  );
}

function PasswordSection() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const action = useAction();
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (next !== repeat) return setLocalError('De nieuwe wachtwoorden zijn niet gelijk.');
    setLocalError(null);
    // De API trekt na het wijzigen alle sessies in: daarna opnieuw inloggen.
    if (
      await action.run(() => client.changePassword({ currentPassword: current, newPassword: next }))
    ) {
      window.location.assign('/login');
    }
  }
  return (
    <section className="card" aria-labelledby="password">
      <h2 id="password">Wachtwoord wijzigen</h2>
      <form className="stack" onSubmit={(e) => void submit(e)}>
        <p className="muted">
          Na het wijzigen worden al uw sessies beëindigd en logt u opnieuw in.
        </p>
        {localError ? (
          <div className="notice notice-error" role="alert">
            {localError}
          </div>
        ) : null}
        <ErrorNotice error={action.error} />
        <TextField
          label="Huidig wachtwoord"
          type="password"
          autoComplete="current-password"
          required
          value={current}
          onChange={(e) => {
            setCurrent(e.target.value);
          }}
        />
        <TextField
          label="Nieuw wachtwoord"
          type="password"
          autoComplete="new-password"
          required
          value={next}
          onChange={(e) => {
            setNext(e.target.value);
          }}
        />
        <TextField
          label="Herhaal nieuw wachtwoord"
          type="password"
          autoComplete="new-password"
          required
          value={repeat}
          onChange={(e) => {
            setRepeat(e.target.value);
          }}
        />
        <div>
          <Button type="submit" disabled={action.busy}>
            Wachtwoord wijzigen
          </Button>
        </div>
      </form>
    </section>
  );
}
