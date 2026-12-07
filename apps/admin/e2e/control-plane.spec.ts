import { randomBytes } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { expect, test, type Page } from '@playwright/test';
import { totpCode, totpStep } from '@livcoach/domain';

// Next.js heeft zelf een onzichtbare route-announcer met role=alert; die telt niet mee.
const alerts = (page: Page) => page.locator('[role="alert"]:not(#__next-route-announcer__)');

/** Minimale geldige PNG-structuur met de gevraagde afmetingen (effen vlak, door een browser te decoderen). */
function testPng(width: number, height: number): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf: Buffer): number => {
    let c = 0xffffffff;
    for (const byte of buf) c = (crcTable[(c ^ byte) & 0xff] as number) ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const out = Buffer.alloc(8 + data.length + 4);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc(body), 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.alloc((1 + width * 3) * height))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';

const suffix = randomBytes(3).toString('hex');
const planName = `E2E plan ${suffix}`;
const tenantName = `E2E onderneming ${suffix}`;
const tenantSlug = `e2e-${suffix}`;

/** Een code uit de volgende stap als de huidige al is gebruikt (een code is eenmalig). */
let lastStep = 0;
function nextTotp(): string {
  const secret = process.env.E2E_ADMIN_TOTP_SECRET as string;
  let step = totpStep(Date.now());
  if (step <= lastStep) step = lastStep + 1;
  lastStep = step;
  return totpCode(secret, step);
}

async function login(page: Page): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('E-mailadres').fill(process.env.E2E_ADMIN_EMAIL as string);
  await page.getByLabel('Wachtwoord').fill(process.env.E2E_ADMIN_PASSWORD as string);
  await page.getByLabel('Authenticatiecode').fill(nextTotp());
  await page.getByRole('button', { name: 'Inloggen' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible();
}

test.describe.configure({ mode: 'serial' });

test('beveiligde pagina zonder sessie stuurt naar inloggen', async ({ page }) => {
  await page.goto('/ondernemingen');
  await expect(page).toHaveURL(/\/login/u);
  await expect(page.getByRole('heading', { name: 'Inloggen bij de Control Plane' })).toBeVisible();
});

test('een onjuiste code geeft één neutrale foutmelding', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('E-mailadres').fill(process.env.E2E_ADMIN_EMAIL as string);
  await page.getByLabel('Wachtwoord').fill(process.env.E2E_ADMIN_PASSWORD as string);
  await page.getByLabel('Authenticatiecode').fill('000000');
  await page.getByRole('button', { name: 'Inloggen' }).click();
  await expect(alerts(page)).toContainText('inloggegevens zijn onjuist');
  await expect(page).toHaveURL(/\/login/u);
});

test('Control Plane: inloggen, plan en onderneming aanmaken, blokkeren, logboek, uitloggen', async ({
  page,
  context,
}) => {
  await login(page);

  // De tokens zijn HttpOnly: JavaScript ziet alleen het CSRF-cookie.
  const visible = await page.evaluate(() => document.cookie);
  expect(visible).toContain('lc_pcsrf');
  expect(visible).not.toMatch(/lc_pat|lc_prt/u);
  const cookies = await context.cookies();
  const access = cookies.find((c) => c.name === 'lc_pat');
  expect(access?.httpOnly).toBe(true);
  expect(access?.sameSite).toBe('Strict');

  // Plan aanmaken.
  await page.getByRole('link', { name: 'Abonnementsplannen' }).click();
  await expect(page.getByRole('heading', { name: 'Abonnementsplannen', level: 1 })).toBeVisible();
  await page.getByLabel('Naam').fill(planName);
  await page.getByLabel('Klantenbeheer').check();
  await page.getByLabel('Training').check();
  await page.getByRole('button', { name: 'Plan aanmaken' }).click();
  await expect(page.getByRole('cell', { name: planName })).toBeVisible();

  // Onderneming aanmaken, met een te lichte kleur eerst.
  await page.getByRole('link', { name: 'Ondernemingen' }).click();
  await page.getByRole('link', { name: 'Onderneming aanmaken' }).click();
  await page.getByLabel('Naam', { exact: true }).fill(tenantName);
  await page.getByLabel('Slug').fill(tenantSlug);
  await page.getByLabel('Primaire kleur').fill('#ffeb3b');
  await expect(alerts(page).filter({ hasText: 'te weinig contrast' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Onderneming aanmaken' })).toBeDisabled();
  await page.getByRole('button', { name: /Gebruik voorgestelde kleur/u }).click();
  await expect(page.getByText('Voorbeeld huisstijl')).toBeVisible();
  await page.getByLabel('Abonnementsplan').selectOption({ label: planName });
  await page.getByLabel('E-mailadres eerste eigenaar').fill(`eigenaar-${suffix}@example.com`);
  await page.getByRole('button', { name: 'Onderneming aanmaken' }).click();
  await expect(page.getByText(/Onderneming aangemaakt/u)).toBeVisible();
  await page.getByRole('link', { name: 'Naar de onderneming' }).click();

  // Detail: logo uploaden (ondertekende URL via de same-origin opslagproxy, daarna scan door ClamAV).
  await expect(page.getByRole('heading', { name: tenantName, level: 1 })).toBeVisible();
  await expect(page.getByText('Geen logo ingesteld.')).toBeVisible();
  await page.getByLabel('Logo uploaden').setInputFiles({
    name: 'logo.png',
    mimeType: 'image/png',
    buffer: testPng(512, 128),
  });
  await expect(page.getByRole('status').filter({ hasText: 'Logo opgeslagen' })).toBeVisible({
    timeout: 45_000,
  });
  const logo = page.getByRole('img', { name: `Logo van ${tenantName}` });
  await expect(logo).toBeVisible();
  // Het logo komt via de publieke API-levering en is echt geladen (geen kapotte afbeelding).
  await expect
    .poll(() => logo.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth))
    .toBe(512);
  // Een EICAR-bestand met een PNG-naam en -type wordt geweigerd en nooit het logo.
  await page.getByLabel('Logo vervangen').setInputFiles({
    name: 'virus.png',
    mimeType: 'image/png',
    buffer: Buffer.from(EICAR, 'latin1'),
  });
  await expect(alerts(page)).toContainText(/geweigerd|komt niet overeen/u, { timeout: 45_000 });
  await expect(logo).toBeVisible();

  // Detail: blokkeren met bevestiging.
  await expect(page.getByText('Actief').first()).toBeVisible();
  await page.getByRole('button', { name: 'Blokkeren', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Annuleren' }).click();
  await expect(page.getByText('Geblokkeerd')).toHaveCount(0);
  await page.getByRole('button', { name: 'Blokkeren', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Bevestigen' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'geblokkeerd' })).toBeVisible();
  await expect(page.getByText('Geblokkeerd').first()).toBeVisible();

  // Het logboek toont de handelingen.
  await page.getByRole('link', { name: 'Logboek' }).click();
  await page.getByLabel('Actie').fill('platform.tenant.blocked');
  await page.getByRole('button', { name: 'Filter toepassen' }).click();
  await expect(page.getByRole('cell', { name: 'platform.tenant.blocked' }).first()).toBeVisible();

  // Uitloggen.
  await page.getByRole('button', { name: 'Uitloggen' }).click();
  await expect(page).toHaveURL(/\/login/u);
  await page.goto('/');
  await expect(page).toHaveURL(/\/login/u);
});

test('een verlopen of ingetrokken sessie leidt netjes terug naar inloggen', async ({
  page,
  context,
}) => {
  await login(page);
  await context.clearCookies();
  await page.getByRole('link', { name: 'Ondernemingen' }).click();
  await expect(page).toHaveURL(/\/login\?reason=expired/u);
  await expect(page.getByRole('status')).toContainText('Uw sessie is verlopen');
});
