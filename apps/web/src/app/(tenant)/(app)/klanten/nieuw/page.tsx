'use client';

import { useRouter } from 'next/navigation';
import type { FormEvent } from 'react';
import { useState } from 'react';
import { Button } from '../../../../../components/Button';
import { SelectField, TextField } from '../../../../../components/Field';
import { Notice } from '../../../../../components/Notice';
import { client } from '../../../../../lib/api';
import { errorDetails, errorMessage } from '../../../../../lib/errors';
import { CLIENT_STATUSES, CLIENT_STATUS_LABELS } from '../../../../../lib/format';
import { useCan } from '../../../../../lib/session';
import { useIdempotencyKey } from '../../../../../lib/useIdempotencyKey';
import { usePageTitle } from '../../../../../lib/usePageTitle';
import type { ClientStatus } from '@livcoach/api-client';

export default function NewClientPage() {
  usePageTitle('Klant aanmaken');
  const router = useRouter();
  const canWrite = useCan('crm.clients.write');
  const idem = useIdempotencyKey();
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [status, setStatus] = useState<ClientStatus>('prospect');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  if (!canWrite) return <Notice kind="error">U heeft geen recht om klanten aan te maken.</Notice>;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const created = await client.createClient(
        {
          firstName: firstName.trim(),
          lastName: lastName.trim(),
          email: email.trim(),
          status,
          ...(phone.trim() ? { phone: phone.trim() } : {}),
        },
        idem.key(),
      );
      idem.renew();
      router.push(`/klanten/${created.id}`);
    } catch (e: unknown) {
      setError(e);
      setBusy(false);
    }
  }

  const details = errorDetails(error);
  return (
    <div>
      <h1>Klant aanmaken</h1>
      <form className="card stack" onSubmit={(event) => void submit(event)}>
        {error ? (
          <Notice kind="error">
            {errorMessage(error)}
            {details.length > 0 ? (
              <ul>
                {details.map((d) => (
                  <li key={d}>{d}</li>
                ))}
              </ul>
            ) : null}
          </Notice>
        ) : null}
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
          <SelectField
            label="Status"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value as ClientStatus);
            }}
          >
            {CLIENT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {CLIENT_STATUS_LABELS[s]}
              </option>
            ))}
          </SelectField>
        </div>
        <div>
          <Button type="submit" disabled={busy}>
            Klant aanmaken
          </Button>
        </div>
      </form>
    </div>
  );
}
