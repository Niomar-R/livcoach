import { describe, expect, it, vi } from 'vitest';
import { ApiError, TENANT_API_OPERATIONS, TenantClient } from './index.js';

interface Call {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: string;
}

const json = (status: number, body: unknown) =>
  new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

function setup(
  handler: (call: Call, index: number) => Response | Promise<Response> = () => json(200, {}),
) {
  const calls: Call[] = [];
  const store = new Map<string, string>();
  const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const call: Call = {
      method: init?.method ?? 'GET',
      url: String(url),
      headers: (init?.headers ?? {}) as Record<string, string>,
      ...(typeof init?.body === 'string' ? { body: init.body } : {}),
    };
    calls.push(call);
    return handler(call, calls.length - 1);
  });
  const expired = vi.fn();
  const client = new TenantClient({
    fetch: fetchMock as unknown as typeof fetch,
    cookies: () => ({ cookie: 'a=1; lc_csrf=tok.sig; __Host-lc_pcsrf=nee' }),
    locks: () => undefined,
    storage: () => ({
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => void store.set(k, v),
    }),
    onSessionExpired: expired,
    now: () => 1_000_000,
  });
  return { client, calls, expired, store };
}

describe('TenantClient', () => {
  it('gebruikt cookiemodus en het CSRF-cookie van de tenant (niet dat van het platform)', async () => {
    const { client, calls } = setup();
    await client.listClients({ q: 'jan', status: 'active', limit: 10 });
    await client.archiveClient('c1');
    expect(calls[0]).toMatchObject({
      method: 'GET',
      url: '/api/v1/crm/clients?q=jan&status=active&limit=10',
    });
    expect(calls[0]?.headers['X-Auth-Mode']).toBe('cookie');
    expect(calls[0]?.headers['X-CSRF-Token']).toBeUndefined();
    expect(calls[1]?.headers['X-CSRF-Token']).toBe('tok.sig');
  });

  it('stuurt pad en methode per operatie en codeert padparameters', async () => {
    const { client, calls } = setup();
    await client.getClient('a/b');
    await client.setPreference('c1', 'dieet.voorkeur', 'vegetarisch');
    await client.completeAppointment('x y');
    await client.updateClientPackage('c1', 'p1', { status: 'ended' });
    await client.revokeUserSessions('u1');
    await client.setModule('scheduling', false);
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'GET /api/v1/crm/clients/a%2Fb',
      'PUT /api/v1/crm/clients/c1/preferences/dieet.voorkeur',
      'POST /api/v1/scheduling/appointments/x%20y/complete',
      'PATCH /api/v1/crm/clients/c1/packages/p1',
      'DELETE /api/v1/tenant/users/u1/sessions',
      'PUT /api/v1/tenant/modules/scheduling',
    ]);
    expect(calls[5]?.body).toBe('{"enabled":false}');
  });

  it('privacy: pad, methode, bevestigingsnaam en Idempotency-Key', async () => {
    const { client, calls } = setup();
    await client.requestClientExport('c 1', 'k1');
    await client.clientExportDownloadUrl('e1');
    await client.requestClientDeletion('c1', 'Anna de Vries', 'k2');
    await client.cancelClientDeletion('d1');
    await client.listClientDeletions({ clientId: 'c1' });
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'POST /api/v1/privacy/clients/c%201/exports',
      'POST /api/v1/privacy/exports/e1/download-url',
      'POST /api/v1/privacy/clients/c1/deletions',
      'POST /api/v1/privacy/deletions/d1/cancel',
      'GET /api/v1/privacy/deletions?clientId=c1',
    ]);
    expect(calls[0]?.headers['Idempotency-Key']).toBe('k1');
    expect(calls[2]?.body).toBe('{"confirmName":"Anna de Vries"}');
    expect(calls[2]?.headers['Idempotency-Key']).toBe('k2');
    expect(calls[3]?.headers['Idempotency-Key']).toBeUndefined();
  });

  it('laat includeArchived weg als het niet aan staat', async () => {
    const { client, calls } = setup();
    await client.listNotes('c1');
    await client.listNotes('c1', true);
    expect(calls[0]?.url).toBe('/api/v1/crm/clients/c1/notes');
    expect(calls[1]?.url).toBe('/api/v1/crm/clients/c1/notes?includeArchived=true');
  });

  it('stuurt de Idempotency-Key alleen mee als die is opgegeven', async () => {
    const { client, calls } = setup();
    await client.createClient({ firstName: 'A', lastName: 'B', email: 'a@b.nl' }, 'key-1');
    await client.createClient({ firstName: 'A', lastName: 'B', email: 'a@b.nl' });
    await client.createAppointment({ clientId: 'c', startsAt: 's', endsAt: 'e' }, 'key-2');
    expect(calls[0]?.headers['Idempotency-Key']).toBe('key-1');
    expect(calls[1]?.headers['Idempotency-Key']).toBeUndefined();
    expect(calls[2]?.headers['Idempotency-Key']).toBe('key-2');
  });

  it('ververst via het tenantendpoint en herhaalt het verzoek', async () => {
    const { client, calls, expired } = setup((call, i) =>
      i === 0
        ? json(401, { code: 'unauthenticated', message: 'weg' })
        : call.url.endsWith('/refresh')
          ? json(200, { expiresIn: 300 })
          : json(200, { permissions: [] }),
    );
    await expect(client.access()).resolves.toEqual({ permissions: [] });
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'GET /api/v1/tenant/access',
      'POST /api/v1/auth/refresh',
      'GET /api/v1/tenant/access',
    ]);
    expect(expired).not.toHaveBeenCalled();
  });

  it('opzoeken, inloggen en herstel proberen bij 401 niet te verversen', async () => {
    const { client, calls } = setup(() => json(401, { code: 'invalid_credentials', message: 'x' }));
    const error = await client
      .login({ tenantId: 't', email: 'a@b.nl', password: 'x' })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    await client.confirmPasswordReset({ token: 't', password: 'p' }).catch(() => undefined);
    await client.lookupTenant('gerr').catch(() => undefined);
    expect(calls.every((c) => !c.url.endsWith('/refresh'))).toBe(true);
    expect(calls).toHaveLength(3);
  });

  it('geeft foutcode en details van de API door (overlap)', async () => {
    const { client } = setup(() =>
      json(409, {
        code: 'appointment_overlap',
        message: 'Overlap.',
        details: { field: 'startsAt' },
      }),
    );
    const error = (await client
      .createAppointment({ clientId: 'c', startsAt: 's', endsAt: 'e' })
      .catch((e: unknown) => e)) as ApiError;
    expect(error.status).toBe(409);
    expect(error.code).toBe('appointment_overlap');
    expect(error.details).toEqual({ field: 'startsAt' });
  });

  it('training: pad, methode, codering, query en Idempotency-Key', async () => {
    const { client, calls } = setup();
    await client.listExercises({
      q: 'bank',
      muscleGroup: 'chest,triceps',
      status: 'all',
      limit: 5,
    });
    await client.createExercise({ name: 'Bankdrukken', equipment: ['barbell'] }, 'k1');
    await client.getExercise('e/1');
    await client.updateExercise('e1', { instructions: null });
    await client.archiveExercise('e1');
    await client.restoreExercise('e1');
    await client.replaceExerciseAlternatives('e1', [
      { alternativeExerciseId: 'e2', note: 'schouder' },
    ]);
    await client.registerExerciseMedia(
      'e1',
      { filename: 'a.mp4', contentType: 'video/mp4', sizeBytes: 10 },
      'k2',
    );
    await client.completeExerciseMedia('e1', 'm 1');
    await client.updateExerciseMedia('e1', 'm1', { position: 2 });
    await client.exerciseMediaDownloadUrl('e1', 'm1');
    await client.deleteExerciseMedia('e1', 'm1');
    await client.trainingClassification();
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'GET /api/v1/training/exercises?q=bank&muscleGroup=chest%2Ctriceps&status=all&limit=5',
      'POST /api/v1/training/exercises',
      'GET /api/v1/training/exercises/e%2F1',
      'PATCH /api/v1/training/exercises/e1',
      'POST /api/v1/training/exercises/e1/archive',
      'POST /api/v1/training/exercises/e1/restore',
      'PUT /api/v1/training/exercises/e1/alternatives',
      'POST /api/v1/training/exercises/e1/media',
      'POST /api/v1/training/exercises/e1/media/m%201/complete',
      'PATCH /api/v1/training/exercises/e1/media/m1',
      'POST /api/v1/training/exercises/e1/media/m1/download-url',
      'DELETE /api/v1/training/exercises/e1/media/m1',
      'GET /api/v1/training/classification',
    ]);
    expect(calls[1]?.headers['Idempotency-Key']).toBe('k1');
    expect(calls[7]?.headers['Idempotency-Key']).toBe('k2');
    expect(calls[3]?.body).toBe('{"instructions":null}');
    expect(calls[6]?.body).toBe('{"items":[{"alternativeExerciseId":"e2","note":"schouder"}]}');
    expect(calls[4]?.headers['Idempotency-Key']).toBeUndefined();
  });

  it('de operatielijst is uniek en bevat elk gebruikt pad', () => {
    expect(new Set(TENANT_API_OPERATIONS).size).toBe(TENANT_API_OPERATIONS.length);
    expect(TENANT_API_OPERATIONS).toContain('GET /api/v1/tenant/access');
    expect(TENANT_API_OPERATIONS.filter((o) => o.includes('/api/v1/training/'))).toHaveLength(14);
  });
});
