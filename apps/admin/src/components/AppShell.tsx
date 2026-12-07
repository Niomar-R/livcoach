'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import { client } from '../lib/api';
import { errorMessage, isApiError } from '../lib/errors';
import { Button } from './Button';

const NAV = [
  { href: '/', label: 'Dashboard' },
  { href: '/ondernemingen', label: 'Ondernemingen' },
  { href: '/abonnementen', label: 'Abonnementsplannen' },
  { href: '/logboek', label: 'Logboek' },
] as const;

function isActive(pathname: string, href: string): boolean {
  return href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
}

type Session =
  { status: 'loading' } | { status: 'ready'; email: string } | { status: 'error'; error: unknown };

/** Beveiligde shell: controleert de sessie via `me()` en toont navigatie en uitlogknop. */
export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [session, setSession] = useState<Session>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [loggingOut, setLoggingOut] = useState(false);
  const mainRef = useRef<HTMLElement>(null);
  const firstRender = useRef(true);

  useEffect(() => {
    let current = true;
    setSession({ status: 'loading' });
    client
      .me()
      .then((me) => {
        if (current) setSession({ status: 'ready', email: me.email });
      })
      .catch((error: unknown) => {
        if (!current) return;
        // Bij 401 heeft de client al doorgestuurd naar de login.
        setSession({ status: 'error', error });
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

  async function logout() {
    setLoggingOut(true);
    try {
      await client.logout();
    } catch {
      // De cookies kunnen al weg zijn; in elk geval naar de login.
    }
    window.location.assign('/login');
  }

  if (session.status !== 'ready') {
    const expired = session.status === 'error' && isApiError(session.error, 401);
    return (
      <main id="main" tabIndex={-1}>
        {session.status === 'error' && !expired ? (
          <div className="notice notice-error" role="alert">
            <p>{errorMessage(session.error)}</p>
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

  return (
    <>
      <a href="#main" className="skip-link">
        Naar hoofdinhoud
      </a>
      <header className="app-header">
        <span className="app-brand">LivCoach Control Plane</span>
        <nav aria-label="Hoofdmenu" className="app-nav">
          <ul>
            {NAV.map((item) => (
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
          <span className="app-user-email">{session.email}</span>
          <Button variant="secondary" small onClick={() => void logout()} disabled={loggingOut}>
            Uitloggen
          </Button>
        </div>
      </header>
      <main id="main" tabIndex={-1} ref={mainRef}>
        {children}
      </main>
    </>
  );
}
