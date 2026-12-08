'use client';

import Link from 'next/link';
import type { FormEvent } from 'react';
import { useState } from 'react';
import { Button } from '../../../components/Button';
import { TextField } from '../../../components/Field';
import { Notice } from '../../../components/Notice';
import { TenantMark } from '../../../components/TenantHeading';
import { client } from '../../../lib/api';
import { errorMessage } from '../../../lib/errors';
import { useTenant } from '../../../lib/tenant-context';
import { usePageTitle } from '../../../lib/usePageTitle';

export default function ForgotPasswordPage() {
  usePageTitle('Wachtwoord vergeten');
  const tenant = useTenant();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !tenant) return;
    setBusy(true);
    setError(null);
    try {
      await client.requestPasswordReset({ tenantId: tenant.tenantId, email: email.trim() });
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
      <h2>Wachtwoord vergeten</h2>
      {done ? (
        <Notice kind="success">
          Bestaat er een account met dit e-mailadres, dan ontvangt u een e-mail met een link om een
          nieuw wachtwoord in te stellen.
        </Notice>
      ) : (
        <form className="card stack" onSubmit={(event) => void submit(event)}>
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
          <Button type="submit" disabled={busy}>
            Link versturen
          </Button>
        </form>
      )}
      <p>
        <Link href="/login">Terug naar inloggen</Link>
      </p>
    </main>
  );
}
