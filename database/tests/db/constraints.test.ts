import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPlatformDatabase } from '../../src/index.js';
import type { PlatformDatabase } from '../../src/index.js';
import { createScratchDatabase, uniqueSuffix, type ScratchDatabase } from './helpers.js';

describe('constraints van de module Tenants', () => {
  let scratch: ScratchDatabase;
  let platform: PlatformDatabase;
  const s = uniqueSuffix();
  let n = 0;
  const base = () => ({ name: 'T', slug: `ok-${s}-${n}`, loginCode: `C${s}${n++}` });

  beforeAll(async () => {
    scratch = await createScratchDatabase();
    platform = createPlatformDatabase(scratch.urls.platform);
  });
  afterAll(async () => {
    await platform?.disconnect();
    await scratch?.drop();
  });

  const create = (data: Record<string, unknown>) =>
    platform.transaction((tx) => tx.tenant.create({ data: { ...base(), ...data } }));

  it('slug: gereserveerde namen en ongeldig formaat worden geweigerd', async () => {
    for (const slug of ['admin', 'api', 'www', 'app', 'mail', 'static']) {
      await expect(create({ slug }), slug).rejects.toThrow(/tenants_slug_reserved_check/);
    }
    for (const slug of [
      '',
      'Hoofdletter',
      '-begin',
      'eind-',
      'a b',
      'a_b',
      'a.b',
      'x'.repeat(64),
    ]) {
      await expect(create({ slug }), slug).rejects.toThrow(/tenants_slug_format_check/);
    }
    await expect(create({ slug: `gerr-${s}` })).resolves.toBeDefined();
  });

  it('status: alleen pending, active, suspended, closed; standaard pending', async () => {
    await expect(create({ status: 'deleted' })).rejects.toThrow(/tenants_status_check/);
    for (const status of ['active', 'suspended', 'closed']) {
      await expect(create({ status })).resolves.toBeDefined();
    }
    expect((await create({})).status).toBe('pending');
  });

  it('slug en login_code zijn uniek', async () => {
    const t = await create({});
    await expect(create({ slug: t.slug })).rejects.toThrow(/Unique constraint/i);
    await expect(create({ loginCode: t.loginCode })).rejects.toThrow(/Unique constraint/i);
  });

  it('id is een UUIDv7 en tijden zijn timestamptz', async () => {
    const t = await create({});
    expect(t.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    const rows = await platform.transaction(
      (tx) =>
        tx.$queryRaw<{ column_name: string; data_type: string }[]>`
        SELECT column_name, data_type FROM information_schema.columns
        WHERE table_name IN ('tenants','tenant_settings','tenant_branding')
          AND column_name IN ('created_at','updated_at')`,
    );
    expect(rows.length).toBe(6);
    expect(new Set(rows.map((r) => r.data_type))).toEqual(new Set(['timestamp with time zone']));
  });

  it('primary_color: alleen #RRGGBB; één branding-rij per onderneming; logo alleen naar een beschikbaar bestand', async () => {
    const t = await create({});
    for (const primaryColor of ['red', '#12345', '#1234567', '112233', '#GGGGGG']) {
      await expect(
        platform.transaction((tx) =>
          tx.tenantBranding.create({ data: { tenantId: t.id, primaryColor } }),
        ),
        primaryColor,
      ).rejects.toThrow(/tenant_branding_primary_color_check/);
    }
    const ok = await platform.transaction((tx) =>
      tx.tenantBranding.create({
        data: { tenantId: t.id, primaryColor: '#0a1B2c' },
      }),
    );
    expect(ok.primaryColor).toBe('#0a1B2c');
    // Een logo verwijst naar een beschikbaar logobestand (P2.1); een onbekend id wordt geweigerd.
    await expect(
      platform.transaction((tx) =>
        tx.tenantBranding.update({
          where: { tenantId: t.id },
          data: { logoFileId: crypto.randomUUID() },
        }),
      ),
    ).rejects.toThrow(/beschikbaar logobestand/);
    await expect(
      platform.transaction((tx) =>
        tx.tenantBranding.create({ data: { tenantId: t.id, primaryColor: '#000000' } }),
      ),
    ).rejects.toThrow(/Unique constraint/i);
  });

  it('tenant_settings: UNIQUE (tenant_id, key) en FK naar tenants', async () => {
    const t = await create({});
    const add = (tenantId: string, key: string) =>
      platform.transaction((tx) => tx.tenantSetting.create({ data: { tenantId, key, value: {} } }));
    await add(t.id, 'k');
    await expect(add(t.id, 'k')).rejects.toThrow(/Unique constraint/i);
    await expect(add(crypto.randomUUID(), 'k')).rejects.toThrow(/Foreign key/i);
  });
});
