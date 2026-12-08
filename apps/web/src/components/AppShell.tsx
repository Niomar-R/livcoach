'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { TenantModuleStatus } from '@livcoach/api-client';
import { client } from '../lib/api';
import { errorMessage, isApiError } from '../lib/errors';
import { accessForPath, isStaff, visibleNav } from '../lib/nav';
import { SessionProvider } from '../lib/session';
import { Button } from './Button';
import { Notice } from './Notice';
import { TenantMark } from './TenantHeading';

function isActive(pathname: string, href: string): boolean {
  return href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
}

type State =
  | { status: 'loading' }
  | {
      status: 'ready';
      userId: string;
      permissions: string[];
      modules: TenantModuleStatus[];
    }
  | { status: 'client' }
  | { status: 'error'; error: unknown };

/** Beveiligde shell: sessie, rechten en modules ophalen; menu en toegang uit dezelfde gegevens (D-127). */
export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [state, setState] = useState<State>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [loggingOut, setLoggingOut] = useState(false);
  const mainRef = useRef<HTMLElement>(null);
  const firstRender = useRef(true);

  useEffect(() => {
    let current = true;
    setState({ status: 'loading' });
    Promise.all([client.me(), client.access(), client.modules()])
      .then(([me, access, modules]) => {
        if (!current) return;
        setState(
          isStaff(access.permissions)
            ? {
                status: 'ready',
                userId: me.userId,
                permissions: access.permissions,
                modules: modules.modules,
              }
            : { status: 'client' },
        );
      })
      .catch((error: unknown) => {
        if (current) setState({ status: 'error', error });
      });
    return () => {
      current = false;
    };
  }, [attempt]);

  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    mainRef.current?.focus();
  }, [pathname]);

  const reloadModules = useCallback(async () => {
    const modules = await client.modules();
    setState((prev) => (prev.status === 'ready' ? { ...prev, modules: modules.modules } : prev));
  }, []);

  async function logout() {
    setLoggingOut(true);
    try {
      await client.logout();
    } catch {
      // De cookies kunnen al weg zijn; in elk geval naar de login.
    }
    window.location.assign('/login');
  }

  if (state.status === 'client') {
    return (
      <main id="main" className="center-page">
        <Notice kind="info" role="status">
          Dit is een klantaccount. Klanten gebruiken de LivCoach-app van hun coach; Trainer Web is
          alleen voor het team.
        </Notice>
        <Button variant="secondary" onClick={() => void logout()} disabled={loggingOut}>
          Uitloggen
        </Button>
      </main>
    );
  }

  if (state.status !== 'ready') {
    const expired = state.status === 'error' && isApiError(state.error, 401);
    return (
      <main id="main" tabIndex={-1}>
        {state.status === 'error' && !expired ? (
          <div className="notice notice-error" role="alert">
            <p>{errorMessage(state.error)}</p>
            <Button
              variant="secondary"
              onClick={() => {
                setAttempt((n) => n + 1);
              }}
            >
              Opnieuw proberen
            </Button>
          </div>
        ) : (
          <p role="status" aria-busy="true">
            Laden...
          </p>
        )}
      </main>
    );
  }

  const input = { modules: state.modules, permissions: state.permissions };
  const nav = visibleNav(input);
  const access = accessForPath(pathname, input);

  return (
    <SessionProvider
      value={{
        userId: state.userId,
        permissions: state.permissions,
        modules: state.modules,
        reloadModules,
      }}
    >
      <a href="#main" className="skip-link">
        Naar hoofdinhoud
      </a>
      <header className="app-header">
        <TenantMark />
        <nav aria-label="Hoofdmenu" className="app-nav">
          <ul>
            {nav.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={isActive(pathname, item.href) ? 'page' : undefined}
                >
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <div className="app-user">
          <Button variant="secondary" small onClick={() => void logout()} disabled={loggingOut}>
            Uitloggen
          </Button>
        </div>
      </header>
      <main id="main" tabIndex={-1} ref={mainRef}>
        {access.kind === 'ok' ? (
          children
        ) : (
          <div role="alert" className="notice notice-error">
            <h1>Geen toegang (403)</h1>
            <p>
              {access.kind === 'module_disabled'
                ? `De module ${access.item.label} is niet ingeschakeld voor uw onderneming.`
                : `U heeft geen recht om ${access.item.label} te gebruiken.`}
            </p>
            <Link href="/">Naar het dashboard</Link>
          </div>
        )}
      </main>
    </SessionProvider>
  );
}
