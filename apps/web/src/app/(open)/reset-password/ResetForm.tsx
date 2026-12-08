'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import type { FormEvent } from 'react';
import { useState } from 'react';
import { Button } from '../../../components/Button';
import { TextField } from '../../../components/Field';
import { Notice } from '../../../components/Notice';
import { TenantMark } from '../../../components/TenantHeading';
import { client } from '../../../lib/api';
import { errorMessage } from '../../../lib/errors';
import { usePageTitle } from '../../../lib/usePageTitle';

export function ResetForm() {
  usePageTitle('Nieuw wachtwoord');
  const token = useSearchParams().get('token') ?? '';
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
      await client.confirmPasswordReset({ token, password });
      setDone(true);
    } catch (e: unknown) {
      setError(errorMessage(e));
    }
    setBusy(false);
  }

  return (
    <main id="main" className="center-page">
      <h1>
        <TenantMark />
      </h1>
      <h2>Nieuw wachtwoord instellen</h2>
      {!token ? (
        <Notice kind="error">Deze link is onvolledig. Vraag een nieuwe link aan.</Notice>
      ) : done ? (
        <Notice kind="success">
          Uw wachtwoord is gewijzigd. U kunt nu inloggen via het webadres van uw onderneming.
        </Notice>
      ) : (
        <form className="card stack" onSubmit={(event) => void submit(event)}>
          {error ? <Notice kind="error">{error}</Notice> : null}
          <TextField
            label="Nieuw wachtwoord"
            type="password"
            autoComplete="new-password"
            required
            value={password}
            onChange={(event) => {
              setPassword(event.target.value);
            }}
          />
          <TextField
            label="Herhaal nieuw wachtwoord"
            type="password"
            autoComplete="new-password"
            required
            value={repeat}
            onChange={(event) => {
              setRepeat(event.target.value);
            }}
          />
          <Button type="submit" disabled={busy}>
            Wachtwoord opslaan
          </Button>
        </form>
      )}
      <p>
        <Link href="/login">Naar inloggen</Link>
      </p>
    </main>
  );
}
