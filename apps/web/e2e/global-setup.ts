import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { totpCode, totpStep } from '@livcoach/domain';
import { API_URL, apiDir, apiEnv, slugA, slugB, suffix } from './env';
import { acceptInvitationLink, apiJson, waitForMail } from './helpers';

/**
 * Bereidt de rooktest voor: een platformbeheerder (CLI, bewust zonder endpoint), een plan met alle modules
 * en twee ondernemingen met elk een eigenaar die de uitnodiging accepteert (de mail komt via de echte
 * workers bij de mail-ontvanger van de test). In onderneming B staat één klant om isolatie te toetsen.
 */
export default async function globalSetup(): Promise<void> {
  await ensureBucket();
  const adminEmail = `e2e-web-${randomBytes(4).toString('hex')}@example.com`;
  const adminPassword = 'e2e control plane passphrase 42';
  const output = execFileSync(
    'node',
    [path.join(apiDir, 'dist/cli/create-platform-admin.js'), adminEmail],
    {
      env: { ...process.env, ...apiEnv, PLATFORM_ADMIN_PASSWORD: adminPassword },
      encoding: 'utf8',
    },
  );
  const secret = /TOTP-geheim[^:]*: ([A-Z2-7]+)/u.exec(output)?.[1];
  if (!secret) throw new Error('TOTP-geheim niet gevonden');

  const login = await apiJson<{ accessToken: string }>('POST', '/platform/auth/login', {
    body: {
      email: adminEmail,
      password: adminPassword,
      totp: totpCode(secret, totpStep(Date.now())),
    },
  });
  const platform = { token: login.accessToken };

  const plan = await apiJson<{ id: string }>('POST', '/platform/subscription-plans', {
    ...platform,
    body: {
      name: `E2E web ${suffix}`,
      includedModules: ['crm', 'scheduling', 'training'],
    },
  });

  const password = 'e2e trainer web passphrase 42';
  const owners: Record<string, { email: string; tenantId: string }> = {};
  for (const [label, slug, color] of [
    ['a', slugA, '#336699'],
    ['b', slugB, '#8a4b08'],
  ] as const) {
    const email = `eigenaar-${label}-${suffix}@example.com`;
    const created = await apiJson<{ tenant: { id: string } }>('POST', '/platform/tenants', {
      ...platform,
      headers: { 'Idempotency-Key': randomUUID() },
      body: {
        name: `E2E Coaching ${label.toUpperCase()} ${suffix}`,
        slug,
        primaryColor: color,
        planId: plan.id,
        ownerEmail: email,
      },
    });
    owners[label] = { email, tenantId: created.tenant.id };
    const mail = await waitForMail(email, /invitations\//u);
    await acceptInvitationLink(mail.link, password);
  }

  // Een klant in onderneming B (via de API als eigenaar van B), voor de isolatietest.
  const loginB = await apiJson<{ accessToken: string }>('POST', '/auth/login', {
    body: { tenantId: owners.b?.tenantId, email: owners.b?.email, password },
  });
  const clientB = await apiJson<{ id: string }>('POST', '/crm/clients', {
    token: loginB.accessToken,
    body: { firstName: 'Beatrix', lastName: 'Buurman', email: `klant-b-${suffix}@example.com` },
  });

  process.env.E2E_OWNER_A = owners.a?.email;
  process.env.E2E_OWNER_B = owners.b?.email;
  process.env.E2E_PASSWORD = password;
  process.env.E2E_CLIENT_B_ID = clientB.id;
  process.env.E2E_API_URL = API_URL;
}

/** Zorgt dat de bucket van de S3-stand-in bestaat (de API maakt hem bewust niet zelf aan). */
async function ensureBucket(): Promise<void> {
  const require = createRequire(path.join(apiDir, 'package.json'));
  const sdk = require('@aws-sdk/client-s3') as {
    S3Client: new (config: object) => { send(command: object): Promise<unknown> };
    HeadBucketCommand: new (input: { Bucket: string }) => object;
    CreateBucketCommand: new (input: { Bucket: string }) => object;
  };
  const { S3Client, HeadBucketCommand, CreateBucketCommand } = sdk;
  const client = new S3Client({
    endpoint: apiEnv.S3_ENDPOINT,
    region: apiEnv.S3_REGION,
    forcePathStyle: true,
    credentials: { accessKeyId: apiEnv.S3_ACCESS_KEY, secretAccessKey: apiEnv.S3_SECRET_KEY },
  });
  try {
    await client.send(new HeadBucketCommand({ Bucket: apiEnv.S3_BUCKET as string }));
  } catch {
    await client.send(new CreateBucketCommand({ Bucket: apiEnv.S3_BUCKET as string }));
  }
}
