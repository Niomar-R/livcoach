'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import type { FormEvent } from 'react';
import { useEffect, useState } from 'react';
import { Button } from '../../../components/Button';
import { TextField } from '../../../components/Field';
import { Notice } from '../../../components/Notice';
import { TenantMark } from '../../../components/TenantHeading';
import { client } from '../../../lib/api';
import { errorMessage } from '../../../lib/errors';
import { safeNext } from '../../../lib/host';
import { isStaff } from '../../../lib/nav';
import { useTenant } from '../../../lib/tenant-context';
import { usePageTitle } from '../../../lib/usePageTitle';

export function LoginForm() {
  usePageTitle('Inloggen');
  const tenant = useTenant();
  const router = useRouter();
  const params = useSearchParams();
  const expired = params.get('reason') === 'expired';
  const next = safeNext(params.get('next'));
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [clientAccount, setClientAccount] = useState(false);
  const [busy, setBusy] = useState(false);

  // Al ingelogd als personeel: direct door.
  useEffect(() => {
    let current = true;
    client
      .access()
      .then((access) => {
        if (current && isStaff(access.permissions)) router.replace(next);
      })
      .catch(() => {
        // geen sessie: het formulier blijft staan
      });
    return () => {
      current = false;
    };
  }, [router, next]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !tenant) return;
    setBusy(true);
    setError(null);
    setClientAccount(false);
    try {
      await client.login({ tenantId: tenant.tenantId, email: email.trim(), password });
      const access = await client.access();
      if (!isStaff(access.permissions)) {
        // Klanten gebruiken de app; Trainer Web is voor het team. De sessie wordt direct beëindigd.
        await client.logout().catch(() => undefined);
        setClientAccount(true);
        setPassword('');
        setBusy(false);
        return;
      }
      router.replace(next);
    } catch (e: unknown) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <main id="main" className="center-page">
      <h1>
        <TenantMark />
      </h1>
      <p className="muted">Inloggen voor het team</p>
      {expired ? (
        <Notice kind="warning" role="status">
          Uw sessie is verlopen. Log opnieuw in.
        </Notice>
      ) : null}
      {clientAccount ? (
        <Notice kind="info" role="status">
          Dit is een klantaccount. Klanten gebruiken de LivCoach-app van hun coach; Trainer Web is
          alleen voor het team.
        </Notice>
      ) : null}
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
        <Button type="submit" disabled={busy}>
          Inloggen
        </Button>
        <Link href="/forgot-password">Wachtwoord vergeten?</Link>
      </form>
    </main>
  );
}
