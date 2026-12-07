import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAppDatabase, createPlatformDatabase } from '../../src/index.js';
import type { AppDatabase, PlatformDatabase } from '../../src/index.js';
import { createScratchDatabase, uniqueSuffix, type ScratchDatabase } from './helpers.js';

// Wachtwoordherstel vanuit de Control Plane (P2.1b, D-061): de platformrol heeft geen grant op
// password_reset_tokens of outbox_events en komt alleen via `platform_start_password_reset` aan beide.
describe('platform_start_password_reset: smalle functie voor de platformrol (P2.1b)', () => {
  let scratch: ScratchDatabase;
  let app: AppDatabase;
  let platform: PlatformDatabase;
  let platformRaw: pg.Pool;
  let workerRaw: pg.Pool;
  let tenantActive: string;
  let tenantBlocked: string;
  let userActive: string;
  let userDeactivated: string;
  let userOther: string;

  const hash = () => `h-${uniqueSuffix()}-${Math.random().toString(36).slice(2)}`;
  const inMinutes = (m: number) => new Date(Date.now() + m * 60_000);
  const start = (
    tenantId: string,
    userId: string,
    over: Partial<{ tokenHash: string; expiresAt: Date; payload: Record<string, unknown> }> = {},
  ) =>
    platform.transaction((tx) =>
      platform.startPasswordReset(tx, {
        tenantId,
        userId,
        tokenHash: over.tokenHash ?? hash(),
        expiresAt: over.expiresAt ?? inMinutes(60),
        eventPayload: over.payload ?? { template: 'password_reset', secret: 'sealed' },
      }),
    );
  const tokensOf = (tenantId: string, userId: string) =>
    app.withTenant(tenantId, (tx) =>
      tx.passwordResetToken.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } }),
    );
  const eventsOf = (tenantId: string) =>
    app.withTenant(tenantId, (tx) =>
      tx.outboxEvent.findMany({ where: { eventType: 'identity.password_reset.requested' } }),
    );

  beforeAll(async () => {
    scratch = await createScratchDatabase();
    app = createAppDatabase(scratch.urls.app);
    platform = createPlatformDatabase(scratch.urls.platform);
    platformRaw = new pg.Pool({ connectionString: scratch.urls.platform, max: 1 });
    workerRaw = new pg.Pool({ connectionString: scratch.urls.worker, max: 1 });
    const s = uniqueSuffix();
    const make = (label: string, status: string) =>
      platform.transaction(
        async (tx) =>
          (
            await tx.tenant.create({
              data: {
                name: `T ${label}`,
                slug: `${label}-${s}`,
                loginCode: `${label}${s}`,
                status,
              },
            })
          ).id,
      );
    tenantActive = await make('pa', 'active');
    tenantBlocked = await make('pb', 'suspended');
    const mkUser = (tenantId: string, label: string, status: string) =>
      app.withTenant(
        tenantId,
        async (tx) =>
          (
            await tx.user.create({
              data: {
                tenantId,
                email: `${label}-${s}@example.com`,
                emailNormalized: `${label}-${s}@example.com`,
                passwordHash: 'x',
                status,
              },
            })
          ).id,
      );
    userActive = await mkUser(tenantActive, 'ua', 'active');
    userDeactivated = await mkUser(tenantActive, 'ud', 'deactivated');
    userOther = await mkUser(tenantBlocked, 'ub', 'active');
  });
  afterAll(async () => {
    await platformRaw?.end();
    await workerRaw?.end();
    await app?.disconnect();
    await platform?.disconnect();
    await scratch?.drop();
  });

  it('maakt een token (alleen de hash) en een mail-event voor een actief account', async () => {
    const tokenHash = hash();
    await start(tenantActive, userActive, { tokenHash });
    const tokens = await tokensOf(tenantActive, userActive);
    expect(tokens).toHaveLength(1);
    expect(tokens[0]?.tokenHash).toBe(tokenHash);
    expect(tokens[0]?.usedAt).toBeNull();
    const events = await eventsOf(tenantActive);
    expect(events.length).toBeGreaterThanOrEqual(1);
    expect(events.at(-1)?.payload).toMatchObject({ template: 'password_reset' });
  });

  it('laat eerdere openstaande tokens van dat account vervallen; alleen de nieuwste werkt', async () => {
    await start(tenantActive, userActive);
    await start(tenantActive, userActive);
    const tokens = await tokensOf(tenantActive, userActive);
    const open = tokens.filter((t) => t.usedAt === null);
    expect(open).toHaveLength(1);
    expect(tokens.length).toBeGreaterThan(1);
  });

  it('raakt tokens van andere accounts en ondernemingen niet', async () => {
    const before = await tokensOf(tenantActive, userDeactivated);
    await start(tenantActive, userActive);
    expect(await tokensOf(tenantActive, userDeactivated)).toEqual(before);
  });

  it('weigert een gedeactiveerd account, een account van een andere onderneming en een onbekend account', async () => {
    await expect(start(tenantActive, userDeactivated)).rejects.toThrow(/account is not active/iu);
    await expect(start(tenantActive, userOther)).rejects.toThrow(/account is not active/iu);
    await expect(start(tenantActive, '019a0000-0000-7000-8000-00000000dead')).rejects.toThrow(
      /account is not active/iu,
    );
  });

  it('weigert een onderneming die niet actief is', async () => {
    await expect(start(tenantBlocked, userOther)).rejects.toThrow(/tenant is not active/iu);
  });

  it('weigert een vervaldatum in het verleden of ver in de toekomst', async () => {
    await expect(start(tenantActive, userActive, { expiresAt: inMinutes(-1) })).rejects.toThrow(
      /invalid expiry/iu,
    );
    await expect(
      start(tenantActive, userActive, { expiresAt: inMinutes(60 * 24 * 30) }),
    ).rejects.toThrow(/invalid expiry/iu);
  });

  it('een weigering schrijft niets: geen token en geen event', async () => {
    const tokens = (await tokensOf(tenantActive, userDeactivated)).length;
    const events = (await eventsOf(tenantActive)).length;
    await expect(start(tenantActive, userDeactivated)).rejects.toThrow();
    expect((await tokensOf(tenantActive, userDeactivated)).length).toBe(tokens);
    expect((await eventsOf(tenantActive)).length).toBe(events);
  });

  it('de platformrol heeft zelf geen toegang tot password_reset_tokens en outbox_events', async () => {
    for (const table of ['password_reset_tokens', 'outbox_events']) {
      await expect(platformRaw.query(`SELECT * FROM ${table}`)).rejects.toThrow(
        /permission denied/iu,
      );
      await expect(platformRaw.query(`DELETE FROM ${table}`)).rejects.toThrow(
        /permission denied/iu,
      );
    }
    await expect(
      platformRaw.query(
        `INSERT INTO password_reset_tokens (id, tenant_id, user_id, token_hash, expires_at)
         VALUES (uuidv7(), $1::uuid, $2::uuid, 'x', now() + interval '1 hour')`,
        [tenantActive, userActive],
      ),
    ).rejects.toThrow(/permission denied/iu);
    await expect(
      platformRaw.query(
        `INSERT INTO outbox_events (id, tenant_id, event_type, payload)
         VALUES (uuidv7(), $1::uuid, 'identity.password_reset.requested', '{}')`,
        [tenantActive],
      ),
    ).rejects.toThrow(/permission denied/iu);
  });

  it('alleen de platformrol mag de functie uitvoeren (niet app, worker of PUBLIC)', async () => {
    const q = (pool: pg.Pool) =>
      pool.query(
        `SELECT platform_start_password_reset($1::uuid, $2::uuid, 'h', now() + interval '1 hour', '{}'::jsonb)`,
        [tenantActive, userActive],
      );
    await expect(q(workerRaw)).rejects.toThrow(/permission denied/iu);
    const appRaw = new pg.Pool({ connectionString: scratch.urls.app, max: 1 });
    try {
      await expect(q(appRaw)).rejects.toThrow(/permission denied/iu);
    } finally {
      await appRaw.end();
    }
  });

  it('de functie schrijft alleen het ene eventtype en laat de platformrol geen ander event uitgeven', async () => {
    // Het mail-event heeft een vast type; de functie kent geen parameter om dat te wijzigen. Het
    // vangnet is de eigenaarpolicy: alleen identity.password_reset.requested.
    const { rows } = await platformRaw.query(
      `SELECT polname FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
        WHERE c.relname = 'outbox_events' AND p.polname = 'pwreset_emit_definer_insert'`,
    );
    expect(rows).toHaveLength(1);
  });
});
