import { describe, expect, it, vi } from 'vitest';
import { ApiError, PlatformClient } from './index.js';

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

function setup(handler: (call: Call, index: number) => Response | Promise<Response>) {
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
  const client = new PlatformClient({
    fetch: fetchMock as unknown as typeof fetch,
    cookies: () => ({ cookie: 'x=1; lc_pcsrf=abc.def; y=2' }),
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

describe('PlatformClient', () => {
  it('stuurt cookiemodus en CSRF-token alleen mee op wijzigende verzoeken', async () => {
    const { client, calls } = setup(() => json(200, { items: [], nextCursor: null }));
    await client.listTenants({ search: 'gerr', limit: 10 });
    await client.changeTenantStatus('t1', 'block').catch(() => undefined);
    expect(calls[0]?.url).toBe('/api/v1/platform/tenants?search=gerr&limit=10');
    expect(calls[0]?.headers['X-Auth-Mode']).toBe('cookie');
    expect(calls[0]?.headers['X-CSRF-Token']).toBeUndefined();
    expect(calls[1]?.method).toBe('POST');
    expect(calls[1]?.headers['X-CSRF-Token']).toBe('abc.def');
  });

  it('laat lege queryparameters weg en codeert padparameters', async () => {
    const { client, calls } = setup(() => json(200, {}));
    await client.listTenants({ search: '', status: undefined });
    await client.getTenant('a/b');
    expect(calls[0]?.url).toBe('/api/v1/platform/tenants');
    expect(calls[1]?.url).toBe('/api/v1/platform/tenants/a%2Fb');
  });

  it('ververst bij 401 één keer en herhaalt het verzoek', async () => {
    const { client, calls, expired } = setup((call, i) =>
      i === 0
        ? json(401, { code: 'unauthenticated', message: 'weg' })
        : call.url.endsWith('/refresh')
          ? json(200, { expiresIn: 300 })
          : json(200, { tenants: {} }),
    );
    await expect(client.dashboard()).resolves.toEqual({ tenants: {} });
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'GET /api/v1/platform/dashboard',
      'POST /api/v1/platform/auth/refresh',
      'GET /api/v1/platform/dashboard',
    ]);
    expect(expired).not.toHaveBeenCalled();
  });

  it('meldt een verlopen sessie als verversen mislukt, en probeert het verzoek niet nogmaals', async () => {
    const { client, calls, expired } = setup(() =>
      json(401, { code: 'unauthenticated', message: 'Niet ingelogd of sessie verlopen.' }),
    );
    await expect(client.dashboard()).rejects.toMatchObject({
      status: 401,
      code: 'unauthenticated',
    });
    expect(calls).toHaveLength(2);
    expect(expired).toHaveBeenCalledOnce();
  });

  it('gelijktijdige 401-antwoorden leiden tot precies één verversing', async () => {
    let refreshes = 0;
    const seen = new Set<string>();
    const { client } = setup(async (call) => {
      if (call.url.endsWith('/refresh')) {
        refreshes += 1;
        await new Promise((r) => setTimeout(r, 10));
        return json(200, { expiresIn: 300 });
      }
      // Eerste keer per URL 401, daarna 200.
      if (!seen.has(call.url)) {
        seen.add(call.url);
        return json(401, { code: 'unauthenticated', message: 'x' });
      }
      return json(200, {});
    });
    await Promise.all([client.dashboard(), client.listPlans(), client.me()]);
    expect(refreshes).toBe(1);
  });

  it('ververst niet opnieuw als een ander tabblad dat net deed (roterend token)', async () => {
    const { client, calls, store } = setup((call, i) =>
      i === 0 ? json(401, { code: 'unauthenticated', message: 'x' }) : json(200, {}),
    );
    store.set('lc.platform.lastRefresh', String(1_000_000 - 2_000));
    await client.dashboard();
    expect(calls.some((c) => c.url.endsWith('/refresh'))).toBe(false);
    expect(calls).toHaveLength(2);
  });

  it('meldt een verlopen sessie ook als het herhaalde verzoek na een recente verversing nog 401 geeft', async () => {
    const { client, expired, store } = setup(() =>
      json(401, { code: 'unauthenticated', message: 'x' }),
    );
    store.set('lc.platform.lastRefresh', String(1_000_000 - 1_000));
    await expect(client.me()).rejects.toMatchObject({ status: 401 });
    expect(expired).toHaveBeenCalledOnce();
  });

  it('inloggen probeert bij 401 niet te verversen en geeft de foutcode door', async () => {
    const { client, calls } = setup(() =>
      json(401, { code: 'invalid_credentials', message: 'onjuist' }),
    );
    const error = await client
      .login({ email: 'a@b.nl', password: 'x', totp: '123456' })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe('invalid_credentials');
    expect(calls).toHaveLength(1);
  });

  it('geeft validatiedetails door (contrastfout met voorstel)', async () => {
    const { client } = setup(() =>
      json(422, {
        code: 'color_contrast_insufficient',
        message: 'te licht',
        details: { contrast: 1.2, required: 3, suggestion: '#887700' },
      }),
    );
    const error = (await client
      .setPrimaryColor('t', '#ffff00')
      .catch((e: unknown) => e)) as ApiError;
    expect(error.status).toBe(422);
    expect(error.details).toEqual({ contrast: 1.2, required: 3, suggestion: '#887700' });
  });

  it('stuurt de Idempotency-Key mee bij aanmaken', async () => {
    const { client, calls } = setup(() => json(201, {}));
    await client.createTenant(
      { name: 'N', slug: 'n', primaryColor: '#336699', planId: 'p', ownerEmail: 'o@x.nl' },
      'key-1',
    );
    expect(calls[0]?.headers['Idempotency-Key']).toBe('key-1');
  });

  it('vertaalt een netwerkfout naar ApiError met status 0', async () => {
    const client = new PlatformClient({
      fetch: (() => Promise.reject(new TypeError('fail'))) as unknown as typeof fetch,
      cookies: () => undefined,
      locks: () => undefined,
      storage: () => undefined,
    });
    await expect(client.dashboard()).rejects.toMatchObject({ status: 0, code: 'network_error' });
  });

  it('204 geeft undefined', async () => {
    const { client } = setup(() => json(204, null));
    await expect(client.logout()).resolves.toBeUndefined();
  });
});
