import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { API_OPERATIONS, TENANT_API_OPERATIONS } from '@livcoach/api-client';
import { createTestEnv, type TestEnv } from './helpers.js';
import { API, http } from './world.js';

describe('OpenAPI-specificatie en typed client', () => {
  let env: TestEnv;
  beforeAll(async () => {
    env = await createTestEnv();
  });
  afterAll(async () => {
    await env?.close();
  });

  it('elke operatie die @livcoach/api-client aanroept staat in de specificatie', async () => {
    const res = await http(env.app).get(`${API}/docs-json`).expect(200);
    const paths = (res.body as { paths: Record<string, Record<string, unknown>> }).paths;
    const missing = [...API_OPERATIONS, ...TENANT_API_OPERATIONS].filter((operation) => {
      const [method, path] = operation.split(' ') as [string, string];
      return !paths[path]?.[method.toLowerCase()];
    });
    expect(missing).toEqual([]);
  });

  it('de specificatie beschrijft beide authenticatiemodi (bearer en cookie)', async () => {
    const res = await http(env.app).get(`${API}/docs-json`).expect(200);
    const schemes = (res.body as { components: { securitySchemes: Record<string, unknown> } })
      .components.securitySchemes;
    expect(Object.keys(schemes)).toEqual(expect.arrayContaining(['bearer', 'cookie']));
  });
});
