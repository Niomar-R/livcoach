'use client';

import type { FormEvent } from 'react';
import { useState } from 'react';
import { Button } from '../../../../../components/Button';
import { ConfirmDialog } from '../../../../../components/Dialog';
import { DataState } from '../../../../../components/DataState';
import { ErrorNotice } from '../../../../../components/ErrorNotice';
import { Checkbox, SelectField, TextField } from '../../../../../components/Field';
import { LiveStatus } from '../../../../../components/Notice';
import { Badge } from '../../../../../components/StatusBadge';
import { client } from '../../../../../lib/api';
import { INVITATION_STATUS_LABELS, formatDateTime, label } from '../../../../../lib/format';
import { useSession } from '../../../../../lib/session';
import { useAction } from '../../../../../lib/useAction';
import { useAsync } from '../../../../../lib/useAsync';
import { useIdempotencyKey } from '../../../../../lib/useIdempotencyKey';
import type { ClientDetail } from '@livcoach/api-client';

export function ProfileTab({ detail, onChanged }: { detail: ClientDetail; onChanged: () => void }) {
  const session = useSession();
  const canWrite = session.permissions.includes('crm.clients.write');
  const canInvite = session.permissions.includes('crm.clients.invite');
  return (
    <div className="stack">
      <ContactForm detail={detail} canWrite={canWrite} onChanged={onChanged} />
      {canInvite ? <Invitations detail={detail} /> : null}
    </div>
  );
}

function ContactForm({
  detail,
  canWrite,
  onChanged,
}: {
  detail: ClientDetail;
  canWrite: boolean;
  onChanged: () => void;
}) {
  const p = detail.profile;
  const [firstName, setFirstName] = useState(detail.firstName);
  const [lastName, setLastName] = useState(detail.lastName);
  const [email, setEmail] = useState(detail.email);
  const [phone, setPhone] = useState(detail.phone ?? '');
  const [open, setOpen] = useState(detail.intakeOpenForClient);
  const [dob, setDob] = useState(p?.dateOfBirth ?? '');
  const [sex, setSex] = useState(p?.sex ?? '');
  const [height, setHeight] = useState(p?.heightCm?.toString() ?? '');
  const [address, setAddress] = useState(p?.addressLine ?? '');
  const [postal, setPostal] = useState(p?.postalCode ?? '');
  const [city, setCity] = useState(p?.city ?? '');
  const action = useAction();
  const [saved, setSaved] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSaved(null);
    const ok = await action.run(async () => {
      await client.updateClient(detail.id, {
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        email: email.trim(),
        phone: phone.trim() || null,
        intakeOpenForClient: open,
      });
      await client.saveProfile(detail.id, {
        dateOfBirth: dob || null,
        sex: sex || null,
        heightCm: height ? Number(height) : null,
        addressLine: address.trim() || null,
        postalCode: postal.trim() || null,
        city: city.trim() || null,
      });
    });
    if (ok) {
      setSaved('Gegevens opgeslagen.');
      onChanged();
    }
  }

  return (
    <form className="card stack" onSubmit={(e) => void submit(e)} aria-label="Klantgegevens">
      <h2>Gegevens</h2>
      <LiveStatus message={saved} />
      <ErrorNotice error={action.error} />
      <fieldset disabled={!canWrite || action.busy} className="stack">
        <legend>Contact</legend>
        <div className="form-grid">
          <TextField
            label="Voornaam"
            required
            value={firstName}
            onChange={(e) => {
              setFirstName(e.target.value);
            }}
          />
          <TextField
            label="Achternaam"
            required
            value={lastName}
            onChange={(e) => {
              setLastName(e.target.value);
            }}
          />
          <TextField
            label="E-mailadres"
            type="email"
            required
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
            }}
          />
          <TextField
            label="Telefoon"
            type="tel"
            value={phone}
            onChange={(e) => {
              setPhone(e.target.value);
            }}
          />
        </div>
        <div className="form-grid">
          <TextField
            label="Geboortedatum"
            type="date"
            value={dob}
            onChange={(e) => {
              setDob(e.target.value);
            }}
          />
          <SelectField
            label="Geslacht"
            value={sex}
            onChange={(e) => {
              setSex(e.target.value);
            }}
          >
            <option value="">Niet opgegeven</option>
            <option value="female">Vrouw</option>
            <option value="male">Man</option>
            <option value="other">Anders</option>
          </SelectField>
          <TextField
            label="Lengte (cm)"
            type="number"
            min={50}
            max={260}
            value={height}
            onChange={(e) => {
              setHeight(e.target.value);
            }}
          />
          <TextField
            label="Adres"
            value={address}
            onChange={(e) => {
              setAddress(e.target.value);
            }}
          />
          <TextField
            label="Postcode"
            value={postal}
            onChange={(e) => {
              setPostal(e.target.value);
            }}
          />
          <TextField
            label="Plaats"
            value={city}
            onChange={(e) => {
              setCity(e.target.value);
            }}
          />
        </div>
        <Checkbox
          label="De klant mag de intake zelf invullen en inzien"
          checked={open}
          onChange={(e) => {
            setOpen(e.target.checked);
          }}
        />
      </fieldset>
      {canWrite ? (
        <div>
          <Button type="submit" disabled={action.busy}>
            Opslaan
          </Button>
        </div>
      ) : null}
    </form>
  );
}

function Invitations({ detail }: { detail: ClientDetail }) {
  const list = useAsync(() => client.listClientInvitations(detail.id), [detail.id]);
  const idem = useIdempotencyKey();
  const action = useAction();
  const [message, setMessage] = useState<string | null>(null);
  const [revokeId, setRevokeId] = useState<string | null>(null);

  async function invite() {
    const ok = await action.run(() => client.inviteClient(detail.id, idem.key()));
    if (ok) {
      idem.renew();
      setMessage(`Uitnodiging verstuurd naar ${detail.email}.`);
      list.reload();
    }
  }
  async function resend(id: string) {
    const ok = await action.run(() => client.resendClientInvitation(detail.id, id));
    if (ok) {
      setMessage('Uitnodiging opnieuw verstuurd.');
      list.reload();
    }
  }
  async function revoke() {
    if (!revokeId) return;
    const ok = await action.run(() => client.revokeClientInvitation(detail.id, revokeId));
    setRevokeId(null);
    if (ok) {
      setMessage('Uitnodiging ingetrokken.');
      list.reload();
    }
  }

  return (
    <section className="card stack" aria-labelledby="invites">
      <h2 id="invites">Toegang tot de app</h2>
      <p>
        {detail.hasAccount
          ? 'Deze klant heeft een account in de app.'
          : 'Deze klant heeft nog geen account. Nodig de klant uit om de app te gebruiken.'}
      </p>
      <LiveStatus message={message} />
      <ErrorNotice error={action.error} />
      {!detail.hasAccount && !detail.archivedAt ? (
        <div>
          <Button onClick={() => void invite()} disabled={action.busy}>
            Klant uitnodigen
          </Button>
        </div>
      ) : null}
      <DataState
        status={list.status}
        error={list.error}
        onRetry={list.reload}
        empty={list.data?.length === 0}
        emptyText="Nog geen uitnodigingen verstuurd."
      >
        <ul className="list-plain">
          {list.data?.map((i) => (
            <li key={i.id} className="list-item">
              <span>
                {i.email}{' '}
                <Badge tone={i.status === 'pending' ? 'info' : 'neutral'}>
                  {label(INVITATION_STATUS_LABELS, i.status)}
                </Badge>{' '}
                <span className="muted">verloopt {formatDateTime(i.expiresAt)}</span>
              </span>
              {i.status === 'pending' || i.status === 'expired' ? (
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
                      onClick={() => {
                        setRevokeId(i.id);
                      }}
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
      <ConfirmDialog
        open={revokeId !== null}
        title="Uitnodiging intrekken"
        confirmLabel="Intrekken"
        danger
        busy={action.busy}
        onConfirm={() => void revoke()}
        onCancel={() => {
          setRevokeId(null);
        }}
      >
        <p>De link in de uitnodiging werkt daarna niet meer.</p>
      </ConfirmDialog>
    </section>
  );
}
