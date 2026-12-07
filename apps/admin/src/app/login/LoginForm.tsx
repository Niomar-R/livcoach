'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import type { FormEvent } from 'react';
import { useEffect, useState } from 'react';
import { Button } from '../../components/Button';
import { TextField } from '../../components/Field';
import { Notice } from '../../components/Notice';
import { client } from '../../lib/api';
import { errorMessage } from '../../lib/errors';
import { usePageTitle } from '../../lib/usePageTitle';

export function LoginForm() {
  usePageTitle('Inloggen');
  const router = useRouter();
  const expired = useSearchParams().get('reason') === 'expired';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totp, setTotp] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Al ingelogd: direct door naar het dashboard.
  useEffect(() => {
    let current = true;
    client
      .me()
      .then(() => {
        if (current) router.replace('/');
      })
      .catch(() => {
        // geen sessie: het formulier blijft staan
      });
    return () => {
      current = false;
    };
  }, [router]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await client.login({ email: email.trim(), password, totp: totp.trim() });
      router.replace('/');
    } catch (e: unknown) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <main id="main" className="center-page">
      <h1>Inloggen bij de Control Plane</h1>
      {expired ? (
        <Notice kind="warning" role="status">
          Uw sessie is verlopen. Log opnieuw in.
        </Notice>
      ) : null}
      <form className="card stack" onSubmit={(event) => void submit(event)} noValidate={false}>
        {error ? <Notice kind="error">{error}</Notice> : null}
        <TextField
          label="E-mailadres"
          type="email"
          autoComplete="username"
          required
          value={email}
          onChange={(event) => {
            setEmail(event.target.value);
          }}
        />
        <TextField
          label="Wachtwoord"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(event) => {
            setPassword(event.target.value);
          }}
        />
        <TextField
          label="Authenticatiecode"
          inputMode="numeric"
          autoComplete="one-time-code"
          required
          pattern="[0-9]{6}"
          maxLength={6}
          hint="6 cijfers uit uw authenticator-app"
          value={totp}
          onChange={(event) => {
            setTotp(event.target.value.replace(/\D/gu, ''));
          }}
        />
        <Button type="submit" disabled={busy}>
          Inloggen
        </Button>
      </form>
    </main>
  );
}
