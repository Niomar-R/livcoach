import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { apiDir, apiEnv } from './env';

/**
 * Maakt voor de rooktest een eigen platformbeheerder aan met het CLI-script (er is bewust geen endpoint,
 * IDENTITY_ACCESS.md §8) en geeft de gegevens door aan de test via de omgeving.
 */
export default function globalSetup(): void {
  const email = `e2e-${randomBytes(4).toString('hex')}@example.com`;
  const password = 'e2e control plane passphrase 42';
  const output = execFileSync(
    'node',
    [path.join(apiDir, 'dist/cli/create-platform-admin.js'), email],
    { env: { ...process.env, ...apiEnv, PLATFORM_ADMIN_PASSWORD: password }, encoding: 'utf8' },
  );
  const secret = /TOTP-geheim[^:]*: ([A-Z2-7]+)/u.exec(output)?.[1];
  if (!secret) throw new Error('TOTP-geheim niet gevonden in de uitvoer van het CLI-script');
  process.env.E2E_ADMIN_EMAIL = email;
  process.env.E2E_ADMIN_PASSWORD = password;
  process.env.E2E_ADMIN_TOTP_SECRET = secret;
}
