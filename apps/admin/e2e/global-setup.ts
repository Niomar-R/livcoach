import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { apiDir, apiEnv } from './env';

/**
 * Maakt voor de rooktest een eigen platformbeheerder aan met het CLI-script (er is bewust geen endpoint,
 * IDENTITY_ACCESS.md §8) en geeft de gegevens door aan de test via de omgeving.
 */
export default async function globalSetup(): Promise<void> {
  await ensureBucket();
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

/** Zorgt dat de bucket van de S3-stand-in bestaat (de API maakt hem bewust niet zelf aan). */
async function ensureBucket(): Promise<void> {
  const require = createRequire(path.join(apiDir, 'package.json'));
  // De AWS-SDK hoort bij de API; de adminapp krijgt geen eigen afhankelijkheid, dus zonder typen.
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
