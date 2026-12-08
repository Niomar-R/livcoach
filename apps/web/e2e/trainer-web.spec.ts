import { randomBytes } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { apiJson, onTenantHost, testPng, waitForMail } from './helpers';
import { originOf, slugA, slugB, suffix } from './env';

// Next.js heeft zelf een onzichtbare route-announcer met role=alert; die telt niet mee.
const alerts = (page: Page) => page.locator('[role="alert"]:not(#__next-route-announcer__)');

const A = originOf(slugA);
const B = originOf(slugB);
const clientEmail = `klant-${suffix}@example.com`;
const clientName = `Klaas Testklant${suffix}`;
const [firstName, ...rest] = clientName.split(' ');
const lastName = rest.join(' ');
const trainerEmail = `trainer-${suffix}@example.com`;

/** Wacht tot de pagina klaar is met laden en hydrateren, zodat invoer niet door een herrender verdwijnt. */
async function settle(page: Page): Promise<void> {
  await page.locator('html[data-hydrated="true"]').waitFor({ state: 'attached' });
}

async function login(page: Page, origin: string, email: string, password: string): Promise<void> {
  await page.goto(`${origin}/login`);
  await settle(page);
  await page.getByLabel('E-mailadres').fill(email);
  await page.getByLabel('Wachtwoord').fill(password);
  await page.getByRole('button', { name: 'Inloggen' }).click();
}

const ownerA = () => process.env.E2E_OWNER_A as string;
const password = () => process.env.E2E_PASSWORD as string;

async function loginOwnerA(page: Page): Promise<void> {
  await login(page, A, ownerA(), password());
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible();
}

test.describe.configure({ mode: 'serial' });

test('een onbekend subdomein geeft een neutrale 404-pagina', async ({ page }) => {
  const response = await page.goto(`http://bestaat-niet-${suffix}.localhost:3000/login`);
  expect(response?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'Pagina niet gevonden' })).toBeVisible();
  await expect(page.getByText(slugA)).toHaveCount(0);
  // Ook het basisdomein zelf heeft geen onderneming.
  const bare = await page.goto('http://localhost:3000/login');
  expect(bare?.status()).toBe(404);
});

test('de loginpagina toont naam en huisstijl van de onderneming', async ({ page }) => {
  await page.goto(`${A}/login`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(`E2E Coaching A ${suffix}`);
  // Het token komt kant-en-klaar uit de API (#336699), de frontend rekent niets uit.
  const action = await page
    .locator('.brand-root')
    .evaluate((el) => (el as HTMLElement).style.getPropertyValue('--c-action'));
  expect(action).toBe('#336699');
  await page.goto(`${B}/login`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(`E2E Coaching B ${suffix}`);
  expect(
    await page
      .locator('.brand-root')
      .evaluate((el) => (el as HTMLElement).style.getPropertyValue('--c-action')),
  ).toBe('#8a4b08');
});

test('een beveiligde pagina zonder sessie stuurt naar inloggen; een fout wachtwoord geeft één neutrale melding', async ({
  page,
}) => {
  await page.goto(`${A}/klanten`);
  await expect(page).toHaveURL(/\/login/u);
  await login(page, A, ownerA(), 'verkeerd wachtwoord 123');
  await expect(alerts(page)).toContainText('inloggegevens zijn onjuist');
  await expect(page).toHaveURL(/\/login/u);
});

test('inloggen op het subdomein: cookies zijn HttpOnly en per onderneming gescheiden', async ({
  page,
  context,
}) => {
  await loginOwnerA(page);
  expect(await page.evaluate(() => document.cookie)).toContain('lc_csrf');
  expect(await page.evaluate(() => document.cookie)).not.toMatch(/lc_at|lc_rt/u);
  const cookies = await context.cookies();
  const access = cookies.find((c) => c.name === 'lc_at');
  expect(access?.httpOnly).toBe(true);
  expect(access?.sameSite).toBe('Strict');
  // Het cookie van A bestaat niet op B: daar is de bezoeker niet ingelogd.
  await page.goto(`${B}/klanten`);
  await expect(page).toHaveURL(/\/login/u);
});

test('CSRF en oorsprong blijven gelden voor de proxy', async ({ page }) => {
  await loginOwnerA(page);
  const csrf = (await page.evaluate(() => document.cookie))
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith('lc_csrf='))
    ?.slice('lc_csrf='.length) as string;
  const body = { firstName: 'X', lastName: 'Y', email: `csrf-${suffix}@example.com` };
  const headers = { 'X-Auth-Mode': 'cookie', 'Content-Type': 'application/json' };
  const evil = await page.request.post(`${A}/api/v1/crm/clients`, {
    headers: { ...headers, Origin: 'http://evil.example', 'X-CSRF-Token': csrf },
    data: body,
  });
  expect(evil.status()).toBe(403);
  const noToken = await page.request.post(`${A}/api/v1/crm/clients`, {
    headers: { ...headers, Origin: A },
    data: body,
  });
  expect(noToken.status()).toBe(403);
  // Het Control Plane-pad wordt door deze app niet doorgestuurd.
  const platform = await page.request.get(`${A}/api/v1/platform/dashboard`);
  expect(platform.status()).toBe(404);
});

test('klant aanmaken, document uploaden (scan), uitnodigen; een klantaccount krijgt een nette melding', async ({
  page,
}) => {
  await loginOwnerA(page);
  await page.getByRole('link', { name: 'Klanten', exact: true }).click();
  await expect(page.getByText(/nog geen klanten/u)).toBeVisible();
  await page.getByRole('link', { name: 'Klant aanmaken' }).click();
  await page.getByLabel('Voornaam').fill(firstName as string);
  await page.getByLabel('Achternaam').fill(lastName);
  await page.getByLabel('E-mailadres').fill(clientEmail);
  await page.getByRole('button', { name: 'Klant aanmaken' }).click();
  await expect(page.getByRole('heading', { name: clientName, level: 1 })).toBeVisible();

  // Lijst en zoeken.
  await page.getByRole('link', { name: 'Klanten', exact: true }).click();
  await page.getByLabel('Zoeken op naam of e-mailadres').fill(`Testklant${suffix}`);
  await expect(page.getByRole('link', { name: clientName })).toBeVisible();
  await page.getByRole('link', { name: clientName }).click();

  // Document uploaden: ondertekende URL via de eigen oorsprong, daarna scan door ClamAV.
  await page.getByRole('tab', { name: 'Documenten' }).click();
  await page
    .getByLabel('Bestand')
    .setInputFiles({ name: 'foto.png', mimeType: 'image/png', buffer: testPng(512, 512) });
  await page.getByLabel('Titel').fill('Intakefoto');
  await page.getByRole('button', { name: 'Uploaden', exact: true }).click();
  const doc = page.getByRole('listitem').filter({ hasText: 'Intakefoto' });
  await expect(doc.getByText('Beschikbaar')).toBeVisible({ timeout: 60_000 });
  await expect(doc.getByRole('button', { name: 'Downloaden' })).toBeVisible();

  // Een klant uitnodigen (mail via de echte workers).
  await page.getByRole('tab', { name: 'Profiel' }).click();
  await page.getByRole('button', { name: 'Klant uitnodigen' }).click();
  await expect(page.getByText(`Uitnodiging verstuurd naar ${clientEmail}`)).toBeVisible();
  const mail = await waitForMail(clientEmail, /invitations\//u);
  const preview = await apiJson<{ consents: { type: string; version: string }[] }>(
    'GET',
    `/auth/invitations/${encodeURIComponent(mail.token)}`,
  );
  await apiJson('POST', '/auth/invitations/accept', {
    body: {
      token: mail.token,
      password: password(),
      consents: preview.consents.map((c) => ({ type: c.type, version: c.version })),
    },
  });

  // Het klantaccount logt in op Trainer Web: melding, geen toegang.
  await page.context().clearCookies();
  await login(page, A, clientEmail, password());
  await expect(page.getByText(/klantaccount/u)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toHaveCount(0);
  await page.goto(`${A}/klanten`);
  await expect(page).toHaveURL(/\/login/u);
});

test('pakket aanmaken en aan de klant koppelen; bedragen in centen correct', async ({ page }) => {
  await loginOwnerA(page);
  await page.getByRole('link', { name: 'Pakketten', exact: true }).click();
  await page.getByRole('button', { name: 'Pakket aanmaken' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Naam').fill('Personal training 10x');
  await dialog.getByLabel('Prijs (euro)').fill('129,05');
  await dialog.getByLabel('Looptijd (dagen)').fill('90');
  await dialog.getByRole('button', { name: 'Opslaan' }).click();
  await expect(page.getByRole('cell', { name: /Personal training 10x/u })).toBeVisible();
  await expect(page.getByRole('cell', { name: /129,05/u })).toBeVisible();

  await page.getByRole('link', { name: 'Klanten', exact: true }).click();
  await page.getByRole('link', { name: clientName }).click();
  await page.getByRole('tab', { name: 'Pakketten' }).click();
  await page.getByLabel('Pakket', { exact: true }).selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Pakket koppelen' }).click();
  const linked = page.getByRole('listitem').filter({ hasText: 'Personal training 10x' });
  await expect(linked).toContainText('129,05');
  await expect(linked).toContainText('90 dagen');
  await expect(linked.getByText('Actief')).toBeVisible();
});

test('afspraak aanmaken, overlap geeft een nette fout, afronden voor het begin geeft de API-melding', async ({
  page,
}) => {
  await loginOwnerA(page);
  await page.getByRole('link', { name: 'Planning', exact: true }).click();
  const tomorrow = await page.evaluate(() => {
    const d = new Date();
    d.setDate(d.getDate() + 2);
    const p = (n: number) => n.toString().padStart(2, '0');
    return `${d.getFullYear().toString()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  });
  async function create(start: string, end: string): Promise<void> {
    await page.getByRole('button', { name: 'Afspraak aanmaken' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Klant zoeken').fill(`Testklant${suffix}`);
    await expect(dialog.getByRole('option', { name: clientName })).toBeAttached();
    await dialog.getByLabel('Klant', { exact: true }).selectOption({ label: clientName });
    await dialog.getByLabel('Begin').fill(`${tomorrow}T${start}`);
    await dialog.getByLabel('Einde').fill(`${tomorrow}T${end}`);
    await dialog.getByRole('button', { name: 'Opslaan' }).click();
  }
  await create('10:00', '11:00');
  await expect(page.getByText('Afspraak aangemaakt.')).toBeVisible();
  await create('10:30', '11:30');
  await expect(alerts(page)).toContainText(/al een afspraak/u);
  await page.getByRole('dialog').getByRole('button', { name: 'Sluiten' }).click();

  // De afspraak ligt in de toekomst: afronden wordt door de API geweigerd en de melding wordt getoond.
  const item = page.getByRole('listitem').filter({ hasText: clientName });
  if ((await item.count()) === 0) await page.getByRole('button', { name: 'Volgende' }).click();
  await item.getByRole('button', { name: 'Afronden' }).click();
  await expect(alerts(page)).toBeVisible();
  // Annuleren lukt wel.
  await item.getByRole('button', { name: 'Annuleren' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Afspraak annuleren' }).click();
  await expect(page.getByText('Afspraak geannuleerd.')).toBeVisible();
});

test('module uitzetten: menu-item weg en directe URL geeft de 403-pagina', async ({ page }) => {
  await loginOwnerA(page);
  await expect(
    page
      .getByRole('navigation', { name: 'Hoofdmenu' })
      .getByRole('link', { name: 'Planning', exact: true }),
  ).toBeVisible();
  await page.getByRole('link', { name: 'Instellingen', exact: true }).click();
  await page.getByRole('button', { name: 'Uitschakelen: Planning' }).click();
  await expect(page.getByText('Planning is uitgeschakeld.')).toBeVisible();
  await expect(
    page
      .getByRole('navigation', { name: 'Hoofdmenu' })
      .getByRole('link', { name: 'Planning', exact: true }),
  ).toHaveCount(0);
  await page.goto(`${A}/planning`);
  await expect(page.getByRole('heading', { name: /Geen toegang \(403\)/u })).toBeVisible();
  // De API weigert hoe dan ook (D-010).
  const res = await page.request.get(`${A}/api/v1/scheduling/appointments`);
  expect(res.status()).toBe(403);
});

test('personeel uitnodigen, accepteren en wachtwoord herstellen', async ({ page }) => {
  await loginOwnerA(page);
  await page.getByRole('link', { name: 'Instellingen', exact: true }).click();
  await page
    .getByRole('form', { name: 'Personeel uitnodigen' })
    .getByLabel('E-mailadres')
    .fill(trainerEmail);
  await page.getByRole('button', { name: 'Uitnodigen' }).click();
  await expect(page.getByText(`Uitnodiging verstuurd naar ${trainerEmail}`)).toBeVisible();
  const mail = await waitForMail(trainerEmail, /invitations\//u);

  await page.context().clearCookies();
  await page.goto(onTenantHost(mail.link, slugA));
  await settle(page);
  await page.getByLabel('Wachtwoord', { exact: true }).fill(password());
  await page.getByLabel('Herhaal wachtwoord').fill(password());
  await page.getByRole('button', { name: 'Account aanmaken' }).click();
  await expect(page.getByText('Uw account is aangemaakt')).toBeVisible();

  await login(page, A, trainerEmail, password());
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible();
  // Een trainer heeft geen modulebeheer.
  await page.getByRole('link', { name: 'Instellingen', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Modules' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Uitloggen' }).click();
  await expect(page).toHaveURL(/\/login/u);

  // Wachtwoord vergeten.
  const fresh = `nieuw wachtwoord ${randomBytes(3).toString('hex')} 77`;
  await page.goto(`${A}/forgot-password`);
  await settle(page);
  await page.getByLabel('E-mailadres').fill(trainerEmail);
  await page.getByRole('button', { name: 'Link versturen' }).click();
  await expect(page.getByText(/ontvangt u een e-mail/u)).toBeVisible();
  const reset = await waitForMail(trainerEmail, /reset-password/u);
  await page.goto(onTenantHost(reset.link, slugA));
  await settle(page);
  await page.getByLabel('Nieuw wachtwoord', { exact: true }).fill(fresh);
  await page.getByLabel('Herhaal nieuw wachtwoord').fill(fresh);
  await page.getByRole('button', { name: 'Wachtwoord opslaan' }).click();
  await expect(page.getByText('Uw wachtwoord is gewijzigd')).toBeVisible();
  await login(page, A, trainerEmail, fresh);
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible();
});

test('privacy: export aanvragen en downloaden; verwijdering plannen en annuleren', async ({
  page,
}) => {
  const name = `Privacy Klant${suffix}`;
  await loginOwnerA(page);
  await page.getByRole('link', { name: 'Klanten', exact: true }).click();
  await page.getByRole('link', { name: 'Klant aanmaken' }).click();
  await page.getByLabel('Voornaam').fill('Privacy');
  await page.getByLabel('Achternaam').fill(`Klant${suffix}`);
  await page.getByLabel('E-mailadres').fill(`privacy-${suffix}@example.com`);
  await page.getByRole('button', { name: 'Klant aanmaken' }).click();
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();

  // Export: wordt asynchroon samengesteld, daarna downloadbaar via een ondertekende URL.
  await page.getByRole('tab', { name: 'Privacy' }).click();
  await page.getByRole('button', { name: 'Export aanmaken' }).click();
  const exportRow = page.getByRole('listitem').filter({ hasText: 'Klaar' });
  await expect(exportRow).toBeVisible({ timeout: 60_000 });
  const urlResponse = page.waitForResponse((r) => r.url().includes('/download-url'));
  await exportRow.getByRole('button', { name: 'Downloaden' }).click();
  const { url } = (await (await urlResponse).json()) as { url: string };
  // De ondertekende URL gaat via de eigen oorsprong; het resultaat is een ZIP.
  const zip = await page.request.get(new URL(url, A).toString());
  expect(zip.status()).toBe(200);
  expect((await zip.body()).subarray(0, 2).toString('latin1')).toBe('PK');

  // Verwijderen kan pas na archiveren.
  await expect(page.getByText(/Archiveer eerst het dossier/u)).toBeVisible();
  await page.getByRole('button', { name: 'Dossier archiveren' }).click();
  await page.getByRole('button', { name: 'Archiveren', exact: true }).click();
  await expect(page.getByText('Dossier gearchiveerd.')).toBeVisible();
  await page.getByRole('button', { name: 'Verwijdering plannen' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Volledige naam').fill('Verkeerde Naam');
  await dialog.getByRole('button', { name: 'Verwijdering plannen' }).click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await dialog.getByLabel('Volledige naam').fill(name);
  await dialog.getByRole('button', { name: 'Verwijdering plannen' }).click();
  await expect(page.getByText('Gepland', { exact: false }).first()).toBeVisible();

  // Annuleren binnen de bedenktijd.
  await page.getByRole('button', { name: 'Annuleren' }).click();
  await expect(page.getByText('Geannuleerd').first()).toBeVisible();
});

test('onderneming A kan via haar subdomein geen klant van B openen (404)', async ({ page }) => {
  await loginOwnerA(page);
  await page.goto(`${A}/klanten/${process.env.E2E_CLIENT_B_ID as string}`);
  await expect(page.getByRole('heading', { name: /Niet gevonden \(404\)/u })).toBeVisible();
  await expect(page.getByText('Buurman')).toHaveCount(0);
  // En de API geeft hetzelfde antwoord (niet "geen toegang").
  const res = await page.request.get(
    `${A}/api/v1/crm/clients/${process.env.E2E_CLIENT_B_ID as string}`,
  );
  expect(res.status()).toBe(404);
});

test('uitloggen en een verlopen sessie leiden netjes terug naar inloggen', async ({
  page,
  context,
}) => {
  await loginOwnerA(page);
  await context.clearCookies();
  await page.getByRole('link', { name: 'Instellingen', exact: true }).click();
  await expect(page).toHaveURL(/\/login/u);
  await loginOwnerA(page);
  await page.getByRole('button', { name: 'Uitloggen' }).click();
  await expect(page).toHaveURL(/\/login/u);
  await page.goto(`${A}/`);
  await expect(page).toHaveURL(/\/login/u);
});
