import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { PlatformDatabase } from '@livcoach/database';
import { MODULE_KEYS } from '@livcoach/domain';
import { AppModule } from '../app.module.js';
import { PLATFORM_DATABASE } from '../infrastructure/tokens.js';
import { PlatformAuthService } from '../modules/platform-identity/application/platform-auth.service.js';
import { PlatformSubscriptionService } from '../modules/subscriptions/application/platform-subscription.service.js';
import { PlatformTenantService } from '../modules/tenants/application/platform-tenant.service.js';

/**
 * DEV-ONLY seed: een platformbeheerder, een ontwikkelplan en een voorbeeldonderneming met placeholderwaarden.
 * Geen echte klant, geen huisstijl van een echte onderneming (Coaching by Gerr wordt NOOIT hiermee aangemaakt:
 * die onderneming ontstaat via de Control Plane, zie docs/ROADMAP.md P1). Weigert te draaien buiten een
 * lokale database. Idempotent: bestaande onderdelen worden overgeslagen.
 *
 *   pnpm --filter @livcoach/api dev:seed
 *
 * Wachtwoord van de beheerder: `DEV_SEED_ADMIN_PASSWORD` (anders een vaste ontwikkelwaarde). Het TOTP-geheim
 * wordt één keer getoond bij het aanmaken.
 */
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', 'postgres', 'pgbouncer']);

const ADMIN_EMAIL = 'dev-beheerder@example.invalid';
const DEV_ADMIN_PASSWORD = 'dev only control plane passphrase 42';
const PLAN_NAME = 'Ontwikkelplan (dev)';
const TENANT = {
  name: 'Voorbeeldonderneming (dev)',
  slug: 'voorbeeld',
  loginCode: 'DEVVOORB',
  // Neutrale placeholderkleur, geen huisstijl van een echte onderneming.
  primaryColor: '#336699',
  ownerEmail: 'eigenaar@example.invalid',
};

function assertLocal(): void {
  if (process.env.NODE_ENV === 'production') throw new Error('dev-seed draait niet in productie.');
  const url = process.env.DATABASE_URL_PLATFORM;
  if (!url) throw new Error('DATABASE_URL_PLATFORM is niet gezet.');
  const host = new URL(url).hostname;
  if (!LOCAL_HOSTS.has(host)) {
    throw new Error(`dev-seed weigert een niet-lokale database (${host}).`);
  }
}

async function main(): Promise<void> {
  assertLocal();
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  try {
    const db = app.get<PlatformDatabase>(PLATFORM_DATABASE);
    const auth = app.get(PlatformAuthService);
    const subscriptions = app.get(PlatformSubscriptionService);
    const tenants = app.get(PlatformTenantService);

    let admin = await db.transaction((tx) =>
      tx.platformAdmin.findUnique({
        where: { emailNormalized: ADMIN_EMAIL },
        select: { id: true },
      }),
    );
    if (admin) {
      console.log(`Platformbeheerder bestaat al (${ADMIN_EMAIL}).`);
    } else {
      const created = await auth.createAdmin({
        email: ADMIN_EMAIL,
        password: process.env.DEV_SEED_ADMIN_PASSWORD ?? DEV_ADMIN_PASSWORD,
      });
      admin = { id: created.id };
      console.log(`Platformbeheerder aangemaakt: ${ADMIN_EMAIL}`);
      console.log(`  TOTP-geheim (nu bewaren, wordt niet opnieuw getoond): ${created.totpSecret}`);
      console.log(`  otpauth-URI: ${created.totpUri}`);
    }

    let plan = await db.transaction((tx) =>
      tx.subscriptionPlan.findFirst({ where: { name: PLAN_NAME }, select: { id: true } }),
    );
    if (!plan) {
      plan = await subscriptions.createPlan(
        { name: PLAN_NAME, includedModules: [...MODULE_KEYS] },
        admin.id,
      );
      console.log(`Plan aangemaakt: ${PLAN_NAME}`);
    }

    const existing = await db.transaction((tx) =>
      tx.tenant.findUnique({ where: { slug: TENANT.slug }, select: { id: true } }),
    );
    if (existing) {
      console.log(`Voorbeeldonderneming bestaat al (slug ${TENANT.slug}).`);
    } else {
      await tenants.create({ ...TENANT, planId: plan.id }, admin.id, undefined);
      console.log(
        `Voorbeeldonderneming aangemaakt (slug ${TENANT.slug}); de uitnodiging staat in Mailpit.`,
      );
    }
  } finally {
    await app.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
