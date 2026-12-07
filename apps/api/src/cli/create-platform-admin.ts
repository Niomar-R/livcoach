import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module.js';
import { PlatformAuthService } from '../modules/platform-identity/application/platform-auth.service.js';

/**
 * Maakt de eerste (of een volgende) platformbeheerder aan. Bewust een CLI en geen endpoint
 * (IDENTITY_ACCESS.md §8). Gebruik:
 *
 *   PLATFORM_ADMIN_PASSWORD='...' pnpm --filter @livcoach/api platform-admin:create admin@example.com
 *
 * Het wachtwoord komt uit de omgeving (nooit als argument: dat staat in de procestabel en de
 * shellgeschiedenis). Het TOTP-geheim wordt één keer getoond; scan de URI met een authenticator-app.
 */
async function main(): Promise<void> {
  const email = process.argv[2];
  const password = process.env.PLATFORM_ADMIN_PASSWORD;
  if (!email || !password) {
    console.error('Gebruik: PLATFORM_ADMIN_PASSWORD=... platform-admin:create <e-mailadres>');
    process.exitCode = 1;
    return;
  }
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  try {
    const result = await app.get(PlatformAuthService).createAdmin({ email, password });
    console.log(`Platformbeheerder aangemaakt: ${result.id}`);
    console.log(
      `TOTP-geheim (bewaar het nu; het wordt niet opnieuw getoond): ${result.totpSecret}`,
    );
    console.log(`otpauth-URI: ${result.totpUri}`);
  } finally {
    await app.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
