import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { MODULE_KEYS } from '@livcoach/domain';
import { readOutboxSecrets, type TestEnv } from './helpers.js';

export const API = '/api/v1';
export const PASSWORD = 'correct horse battery A1';
export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
export const http = (app: INestApplication) => request(app.getHttpServer());

export interface Account {
  id: string;
  email: string;
  password: string;
  accessToken: string;
  refreshToken: string;
}

export interface Tenant {
  id: string;
  slug: string;
  owner: Account;
}

let counter = 0;
export const uniqueEmail = (label: string) =>
  `${label}-${Date.now().toString(36)}-${++counter}@example.com`;

/** Maakt een plan via de platform-API. `modules` bepaalt wat het abonnement toestaat. */
export async function createPlan(
  app: INestApplication,
  adminToken: string,
  modules: readonly string[] = MODULE_KEYS,
  name = `plan-${randomUUID().slice(0, 8)}`,
): Promise<string> {
  const res = await http(app)
    .post(`${API}/platform/subscription-plans`)
    .set(bearer(adminToken))
    .send({ name, includedModules: modules })
    .expect(201);
  return (res.body as { id: string }).id;
}

export async function login(
  app: INestApplication,
  tenantId: string,
  email: string,
  password = PASSWORD,
): Promise<Account> {
  const res = await http(app)
    .post(`${API}/auth/login`)
    .send({ tenantId, email, password })
    .expect(200);
  const body = res.body as { accessToken: string; refreshToken: string; user: { id: string } };
  return {
    id: body.user.id,
    email,
    password,
    accessToken: body.accessToken,
    refreshToken: body.refreshToken,
  };
}

/** Accepteert de laatste uitnodigingsmail voor dit adres en logt in. */
export async function acceptInvitationFor(
  env: TestEnv,
  tenantId: string,
  email: string,
  password = PASSWORD,
): Promise<Account> {
  const mails = await readOutboxSecrets(env.urls.migrate, 'identity.invitation.created');
  const mail = mails.filter((m) => m.to === email).at(-1);
  if (!mail) throw new Error(`geen uitnodigingsmail voor ${email}`);
  await http(env.app)
    .post(`${API}/auth/invitations/accept`)
    .send({ token: mail.token, password })
    .expect(201);
  return login(env.app, tenantId, email, password);
}

/** Maakt via de platform-API een onderneming met eigenaar die de uitnodiging accepteert en inlogt. */
export async function provisionTenant(
  env: TestEnv,
  adminToken: string,
  planId: string,
  label: string,
): Promise<Tenant> {
  const ownerEmail = uniqueEmail(`owner-${label}`);
  const slug = `${label}-${randomUUID().slice(0, 8)}`;
  const res = await http(env.app)
    .post(`${API}/platform/tenants`)
    .set(bearer(adminToken))
    .set('Idempotency-Key', randomUUID())
    .send({ name: `Tenant ${label}`, slug, primaryColor: '#336699', planId, ownerEmail })
    .expect(201);
  const tenantId = (res.body as { tenant: { id: string } }).tenant.id;
  const owner = await acceptInvitationFor(env, tenantId, ownerEmail);
  return { id: tenantId, slug, owner };
}

/** Eigenaar nodigt een medewerker uit; die accepteert en logt in. */
export async function inviteStaff(
  env: TestEnv,
  tenant: Tenant,
  label: string,
  roleKey: 'owner' | 'trainer' = 'trainer',
): Promise<Account> {
  const email = uniqueEmail(label);
  await http(env.app)
    .post(`${API}/tenant/invitations`)
    .set(bearer(tenant.owner.accessToken))
    .send({ email, roleKey })
    .expect(201);
  return acceptInvitationFor(env, tenant.id, email);
}

export interface ClientWithAccount {
  clientId: string;
  email: string;
  account: Account;
}

/**
 * Een trainer (of eigenaar) maakt een dossier, nodigt de klant uit; de klant accepteert met alle vereiste
 * toestemmingen en logt in. Gaat via de echte endpoints en de outbox-mail.
 */
export async function createClientWithAccount(
  env: TestEnv,
  tenant: Tenant,
  staffToken: string,
  label: string,
  profile: Record<string, unknown> = {},
): Promise<ClientWithAccount> {
  const email = uniqueEmail(label);
  const created = await http(env.app)
    .post(`${API}/crm/clients`)
    .set(bearer(staffToken))
    .send({ firstName: label, lastName: 'Klant', email, ...profile })
    .expect(201);
  const clientId = (created.body as { id: string }).id;
  await http(env.app)
    .post(`${API}/crm/clients/${clientId}/invitations`)
    .set(bearer(staffToken))
    .set('Idempotency-Key', randomUUID())
    .expect(201);
  const mails = await readOutboxSecrets(env.urls.migrate, 'identity.invitation.created');
  const mail = mails.filter((m) => m.to === email).at(-1);
  if (!mail) throw new Error(`geen uitnodigingsmail voor ${email}`);
  const preview = await http(env.app).get(`${API}/auth/invitations/${mail.token}`).expect(200);
  const consents = (
    preview.body as { consents: { type: string; version: string; required: boolean }[] }
  ).consents
    .filter((c) => c.required)
    .map((c) => ({ type: c.type, version: c.version }));
  await http(env.app)
    .post(`${API}/auth/invitations/accept`)
    .send({ token: mail.token, password: PASSWORD, consents })
    .expect(201);
  return { clientId, email, account: await login(env.app, tenant.id, email) };
}
