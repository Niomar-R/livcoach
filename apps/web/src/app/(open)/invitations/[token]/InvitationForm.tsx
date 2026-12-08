'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import type { FormEvent } from 'react';
import { useState } from 'react';
import type { InvitationPreview } from '@livcoach/api-client';
import { Button } from '../../../../components/Button';
import { TextField } from '../../../../components/Field';
import { DataState } from '../../../../components/DataState';
import { Notice } from '../../../../components/Notice';
import { TenantMark } from '../../../../components/TenantHeading';
import { client } from '../../../../lib/api';
import { brandingVariables } from '../../../../lib/branding';
import { errorMessage } from '../../../../lib/errors';
import { useTenant } from '../../../../lib/tenant-context';
import { useAsync } from '../../../../lib/useAsync';
import { usePageTitle } from '../../../../lib/usePageTitle';

/** Uitnodiging voor personeel accepteren. Klanten accepteren in de app; hier krijgen zij een melding. */
export function InvitationForm() {
  usePageTitle('Uitnodiging');
  const { token = '' } = useParams<{ token: string }>();
  const tenant = useTenant();
  const preview = useAsync(() => client.invitation(token), [token]);
  return (
    <DataState status={preview.status} error={preview.error} onRetry={preview.reload}>
      {preview.status === 'error' ? null : preview.data ? (
        <Content
          token={token}
          preview={preview.data}
          mismatch={tenant !== null && tenant.tenantId !== preview.data.tenantId}
        />
      ) : null}
    </DataState>
  );
}

function Content({
  token,
  preview,
  mismatch,
}: {
  token: string;
  preview: InvitationPreview;
  mismatch: boolean;
}) {
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isClient = preview.consents.length > 0;
  const vars = brandingVariables(preview.branding);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (password !== repeat) {
      setError('De wachtwoorden zijn niet gelijk.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await client.acceptInvitation({ token, password });
      setDone(true);
    } catch (e: unknown) {
      setError(errorMessage(e));
    }
    setBusy(false);
  }

  if (mismatch) {
    return (
      <main id="main" className="center-page">
        <h1>Uitnodiging niet gevonden</h1>
        <p>Deze uitnodiging hoort niet bij dit webadres.</p>
      </main>
    );
  }

  return (
    <main id="main" className="center-page" style={vars as React.CSSProperties}>
      <h1>
        <TenantMark name={preview.tenantName} logoUrl={preview.logoUrl} />
      </h1>
      <h2>Uitnodiging voor {preview.tenantName}</h2>
      {isClient ? (
        <Notice kind="info" role="status">
          Dit is een uitnodiging voor een klantaccount. Klanten maken hun account aan in de
          LivCoach-app van hun coach.
        </Notice>
      ) : done ? (
        <Notice kind="success">
          Uw account is aangemaakt. Log in via het webadres van uw onderneming
          {mismatch ? '' : ' (dit adres)'}.
          {/* Op het basisdomein is de slug niet bekend; de mail linkt naar PUBLIC_BASE_URL. */}
        </Notice>
      ) : (
        <form className="card stack" onSubmit={(event) => void submit(event)}>
          <p>
            Maak een wachtwoord aan voor <strong>{preview.email}</strong>.
          </p>
          {error ? <Notice kind="error">{error}</Notice> : null}
          <TextField
            label="Wachtwoord"
            type="password"
            autoComplete="new-password"
            required
            value={password}
            onChange={(event) => {
              setPassword(event.target.value);
            }}
          />
          <TextField
            label="Herhaal wachtwoord"
            type="password"
            autoComplete="new-password"
            required
            value={repeat}
            onChange={(event) => {
              setRepeat(event.target.value);
            }}
          />
          <Button type="submit" disabled={busy}>
            Account aanmaken
          </Button>
        </form>
      )}
      {done ? (
        <p>
          <Link href="/login">Naar inloggen</Link>
        </p>
      ) : null}
    </main>
  );
}
