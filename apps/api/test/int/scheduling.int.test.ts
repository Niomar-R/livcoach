import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createWorkerDatabase } from '@livcoach/database';
import { CrmPrivacyService } from '../../src/modules/crm/application/crm-privacy.service.js';
import { SchedulingPrivacyService } from '../../src/modules/scheduling/application/scheduling-privacy.service.js';
import { queryAs } from './files-world.js';
import { createTestEnv, flushRateLimits, platformAdminLogin, type TestEnv } from './helpers.js';
import {
  API,
  bearer,
  createClientWithAccount,
  createPlan,
  http,
  inviteStaff,
  provisionTenant,
  uniqueEmail,
  type Account,
  type ClientWithAccount,
  type Tenant,
} from './world.js';

type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

// Vaste tijdstippen ver in het verleden of de toekomst, zodat geen test van de klok afhangt.
const PAST = Date.parse('2020-01-06T09:00:00Z');
const FUTURE = Date.parse('2040-01-07T09:00:00Z');
const iso = (base: number, minutes: number) => new Date(base + minutes * 60_000).toISOString();
let slot = 0;
/** Een eigen, nooit overlappend uur per aanroep (elke test krijgt vrije tijd). */
const freshSlot = (base = FUTURE) => {
  slot += 1;
  return { startsAt: iso(base, slot * 120), endsAt: iso(base, slot * 120 + 60) };
};

// Echte PostgreSQL en Redis. Alles via de echte endpoints; gelijktijdigheid wordt als invariant getoetst.
describe('Pakketten en afspraken (P2.3)', () => {
  let env: TestEnv;
  let app: INestApplication;
  let a: Tenant;
  let b: Tenant;
  let trainerA: Account;
  let trainer2A: Account;
  let trainerB: Account;
  let c1: ClientWithAccount;
  let c2: ClientWithAccount;
  let clientB: string;

  const get = (path: string, who: Account) =>
    http(app).get(`${API}${path}`).set(bearer(who.accessToken));
  const post = (path: string, who: Account, body?: Body) =>
    http(app)
      .post(`${API}${path}`)
      .set(bearer(who.accessToken))
      .send(body ?? {});
  const patch = (path: string, who: Account, body: Body) =>
    http(app).patch(`${API}${path}`).set(bearer(who.accessToken)).send(body);
  const del = (path: string, who: Account) =>
    http(app).delete(`${API}${path}`).set(bearer(who.accessToken));
  const put = (path: string, who: Account, body: Body) =>
    http(app).put(`${API}${path}`).set(bearer(who.accessToken)).send(body);

  const newPackage = async (who: Account, over: Body = {}): Promise<Body> =>
    (
      await post('/crm/packages', who, {
        name: 'Basis',
        priceCents: 12900,
        durationDays: 30,
        ...over,
      }).expect(201)
    ).body as Body;
  const newAppointment = async (who: Account, clientId: string, over: Body = {}): Promise<Body> =>
    (
      await post('/scheduling/appointments', who, {
        clientId,
        ...freshSlot(),
        ...over,
      }).expect(201)
    ).body as Body;
  const newClient = async (who: Account, label: string): Promise<string> =>
    (
      (
        await post('/crm/clients', who, {
          firstName: label,
          lastName: 'Test',
          email: uniqueEmail(label),
        }).expect(201)
      ).body as Body
    ).id as string;
  const auditActions = (tenantId: string, action: string) =>
    queryAs<{ metadata: Body; actor_id: string }>(
      env,
      tenantId,
      `SELECT metadata, actor_id FROM audit_logs WHERE action = $1 ORDER BY occurred_at`,
      [action],
    );

  beforeAll(async () => {
    env = await createTestEnv();
    app = env.app;
    const admin = await platformAdminLogin(app);
    const planId = await createPlan(app, admin.token);
    a = await provisionTenant(env, admin.token, planId, 'sch-a');
    b = await provisionTenant(env, admin.token, planId, 'sch-b');
    trainerA = await inviteStaff(env, a, 'trainer-a', 'trainer');
    trainer2A = await inviteStaff(env, a, 'trainer-a2', 'trainer');
    trainerB = await inviteStaff(env, b, 'trainer-b', 'trainer');
    c1 = await createClientWithAccount(env, a, trainerA.accessToken, 'klant-een');
    c2 = await createClientWithAccount(env, a, trainerA.accessToken, 'klant-twee');
    clientB = await newClient(trainerB, 'klant-b');
  });
  afterAll(async () => {
    await env?.close();
  });
  beforeEach(async () => flushRateLimits(env.redis));

  describe('pakketten (D-117, CL-09 t/m CL-12)', () => {
    it('definieert, wijzigt, archiveert en pagineert pakketten; een Idempotency-Key maakt er precies één', async () => {
      const key = randomUUID();
      const body = { name: 'Idem', priceCents: 5000, currency: 'EUR' };
      const send = () =>
        http(app)
          .post(`${API}/crm/packages`)
          .set(bearer(trainerA.accessToken))
          .set('Idempotency-Key', key)
          .send(body)
          .expect(201);
      const r1 = await send();
      const r2 = await send();
      expect(r2.body.id).toBe(r1.body.id);
      expect(r1.body).toMatchObject({
        name: 'Idem',
        priceCents: 5000,
        currency: 'EUR',
        status: 'active',
      });

      const p = await newPackage(trainerA, { name: 'Wijzig' });
      const updated = (
        await patch(`/crm/packages/${p.id}`, trainerA, {
          name: 'Gewijzigd',
          description: 'Omschrijving',
        }).expect(200)
      ).body as Body;
      expect(updated).toMatchObject({ name: 'Gewijzigd', description: 'Omschrijving' });
      await patch(`/crm/packages/${p.id}`, trainerA, { archived: true }).expect(200);
      const active = (await get('/crm/packages?includeTotal=true', trainerA).expect(200))
        .body as Body;
      expect(active.items.map((x: Body) => x.id)).not.toContain(p.id);
      const archived = (await get('/crm/packages?archived=true', trainerA).expect(200))
        .body as Body;
      expect(archived.items.map((x: Body) => x.id)).toContain(p.id);
      await patch(`/crm/packages/${p.id}`, trainerA, { archived: false }).expect(200);

      // Paginering met een cursor: alle pakketten komen precies één keer langs.
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const page = (
          await get(`/crm/packages?limit=2${cursor ? `&cursor=${cursor}` : ''}`, trainerA).expect(
            200,
          )
        ).body as Body;
        seen.push(...page.items.map((x: Body) => x.id));
        cursor = page.nextCursor;
      } while (cursor);
      expect(new Set(seen).size).toBe(seen.length);
      expect(seen).toContain(p.id);
      for (const bad of [
        { name: '', priceCents: 1 },
        { name: 'x', priceCents: -1 },
        { name: 'x', priceCents: 1.5 },
        { name: 'x', priceCents: 1, currency: 'euro' },
        { name: 'x', priceCents: 1, durationDays: 0 },
      ]) {
        await post('/crm/packages', trainerA, bad).expect(400);
      }
    });

    it('koppelen aan een klant legt een momentopname vast: een prijswijziging verandert de bestaande koppeling niet', async () => {
      const p = await newPackage(trainerA, { name: 'Start', priceCents: 10000, durationDays: 28 });
      const linked = (
        await post(`/crm/clients/${c1.clientId}/packages`, trainerA, {
          packageId: p.id,
          startsOn: '2030-03-01',
        }).expect(201)
      ).body as Body;
      expect(linked).toMatchObject({
        clientId: c1.clientId,
        packageId: p.id,
        name: 'Start',
        priceCents: 10000,
        currency: 'EUR',
        durationDays: 28,
        startsOn: '2030-03-01',
        endsOn: '2030-03-29',
        status: 'active',
      });
      await patch(`/crm/packages/${p.id}`, trainerA, {
        priceCents: 19900,
        name: 'Start plus',
      }).expect(200);
      const list = (await get(`/crm/clients/${c1.clientId}/packages`, trainerA).expect(200))
        .body as Body[];
      expect(list.find((x) => x.id === linked.id)).toMatchObject({
        name: 'Start',
        priceCents: 10000,
      });
      // Een nieuwe koppeling krijgt de nieuwe prijs.
      const again = (
        await post(`/crm/clients/${c2.clientId}/packages`, trainerA, {
          packageId: p.id,
          startsOn: '2030-03-01',
        }).expect(201)
      ).body as Body;
      expect(again).toMatchObject({ name: 'Start plus', priceCents: 19900 });
      // De klant ziet de momentopname.
      const own = (await get('/crm/me/packages', c1.account).expect(200)).body as Body[];
      expect(own.find((x) => x.id === linked.id)).toMatchObject({
        name: 'Start',
        priceCents: 10000,
      });
    });

    it('koppelen: een Idempotency-Key geeft één koppeling; een gearchiveerd pakket, een slechte periode en een afgesloten koppeling worden geweigerd', async () => {
      const p = await newPackage(trainerA, { name: 'Idem koppel' });
      const key = randomUUID();
      const send = () =>
        http(app)
          .post(`${API}/crm/clients/${c1.clientId}/packages`)
          .set(bearer(trainerA.accessToken))
          .set('Idempotency-Key', key)
          .send({ packageId: p.id, startsOn: '2030-04-01' })
          .expect(201);
      const [r1, r2] = [await send(), await send()];
      expect(r2.body.id).toBe(r1.body.id);
      const mine = (await get(`/crm/clients/${c1.clientId}/packages`, trainerA).expect(200))
        .body as Body[];
      expect(mine.filter((x) => x.packageId === p.id)).toHaveLength(1);

      await post(`/crm/clients/${c1.clientId}/packages`, trainerA, {
        packageId: p.id,
        startsOn: '2030-04-10',
        endsOn: '2030-04-01',
      }).expect(400);
      await patch(`/crm/packages/${p.id}`, trainerA, { archived: true }).expect(200);
      const refused = await post(`/crm/clients/${c2.clientId}/packages`, trainerA, {
        packageId: p.id,
        startsOn: '2030-04-01',
      }).expect(409);
      expect(refused.body.code).toBe('package_archived');

      const id = r1.body.id as string;
      const ended = (
        await patch(`/crm/clients/${c1.clientId}/packages/${id}`, trainerA, {
          status: 'ended',
        }).expect(200)
      ).body as Body;
      expect(ended).toMatchObject({ status: 'ended' });
      expect(ended.endedAt).not.toBeNull();
      const closed = await patch(`/crm/clients/${c1.clientId}/packages/${id}`, trainerA, {
        status: 'cancelled',
      }).expect(409);
      expect(closed.body.code).toBe('client_package_closed');
      await patch(`/crm/clients/${c1.clientId}/packages/${id}`, trainerA, {
        endsOn: '2031-01-01',
      }).expect(409);
    });

    it('een klant kan geen pakket definiëren, wijzigen, koppelen of afsluiten (403) en ziet alleen de eigen pakketten', async () => {
      const p = await newPackage(trainerA, { name: 'Alleen trainer' });
      const mine = (
        await post(`/crm/clients/${c1.clientId}/packages`, trainerA, {
          packageId: p.id,
          startsOn: '2030-05-01',
        }).expect(201)
      ).body as Body;
      for (const [method, path] of [
        ['get', '/crm/packages'],
        ['post', '/crm/packages'],
        ['get', `/crm/packages/${p.id}`],
        ['patch', `/crm/packages/${p.id}`],
        ['get', `/crm/clients/${c1.clientId}/packages`],
        ['post', `/crm/clients/${c1.clientId}/packages`],
        ['patch', `/crm/clients/${c1.clientId}/packages/${mine.id}`],
      ] as const) {
        const res = await http(app)
          [method](`${API}${path}`)
          .set(bearer(c1.account.accessToken))
          .send({});
        expect([method, path, res.status, res.body.code]).toEqual([
          method,
          path,
          403,
          'permission_denied',
        ]);
      }
      const own1 = (await get('/crm/me/packages', c1.account).expect(200)).body as Body[];
      expect(own1.map((x) => x.id)).toContain(mine.id);
      const own2 = (await get('/crm/me/packages', c2.account).expect(200)).body as Body[];
      expect(own2.map((x) => x.id)).not.toContain(mine.id);
      expect(Object.keys(own1[0] as Body).sort()).toEqual([
        'currency',
        'description',
        'durationDays',
        'endsOn',
        'id',
        'name',
        'priceCents',
        'startsOn',
        'status',
      ]);
      // Schrijven op de klantroute bestaat niet.
      for (const method of ['post', 'patch', 'put', 'delete'] as const) {
        const res = await http(app)
          [method](`${API}/crm/me/packages`)
          .set(bearer(c1.account.accessToken))
          .send({});
        expect([method, res.status]).toEqual([method, 404]);
      }
      // Personeel zonder dossier heeft geen eigen pakketten: de route is voor klanten.
      await get('/crm/me/packages', trainerA).expect(403);
    });
  });

  describe('afspraken (D-114, PL-01 t/m PL-04)', () => {
    it('maakt, wijzigt, annuleert en rondt af; de trainer is standaard de aanmaker; validatie van tijden', async () => {
      const s = freshSlot();
      const created = (
        await post('/scheduling/appointments', trainerA, {
          clientId: c1.clientId,
          ...s,
          title: 'Intake',
          location: 'Sportschool',
          notes: 'intern',
        }).expect(201)
      ).body as Body;
      expect(created).toMatchObject({
        clientId: c1.clientId,
        trainerUserId: trainerA.id,
        status: 'planned',
        title: 'Intake',
        location: 'Sportschool',
        isOnline: false,
        notes: 'intern',
        startsAt: s.startsAt,
        endsAt: s.endsAt,
      });
      expect(created.clientName).toContain('klant-een');
      const moved = freshSlot();
      const upd = (
        await patch(`/scheduling/appointments/${created.id}`, trainerA, {
          ...moved,
          isOnline: true,
        }).expect(200)
      ).body as Body;
      expect(upd).toMatchObject({ ...moved, isOnline: true });
      const cancelled = (
        await post(`/scheduling/appointments/${created.id}/cancel`, trainerA).expect(200)
      ).body as Body;
      expect(cancelled.status).toBe('cancelled');
      expect(cancelled.cancelledAt).not.toBeNull();
      const closed = await patch(`/scheduling/appointments/${created.id}`, trainerA, {
        title: 'x',
      }).expect(409);
      expect(closed.body.code).toBe('appointment_closed');
      await post(`/scheduling/appointments/${created.id}/cancel`, trainerA).expect(409);
      // De interne notitie blijft bewerkbaar.
      await patch(`/scheduling/appointments/${created.id}`, trainerA, { notes: 'achteraf' }).expect(
        200,
      );

      const past = (
        await post('/scheduling/appointments', trainerA, {
          clientId: c1.clientId,
          startsAt: iso(PAST, 0),
          endsAt: iso(PAST, 60),
        }).expect(201)
      ).body as Body;
      expect(
        (
          (await post(`/scheduling/appointments/${past.id}/complete`, trainerA).expect(200))
            .body as Body
        ).status,
      ).toBe('completed');
      const future = await newAppointment(trainerA, c1.clientId);
      const early = await post(`/scheduling/appointments/${future.id}/complete`, trainerA).expect(
        409,
      );
      expect(early.body.code).toBe('appointment_not_started');

      const base = { clientId: c1.clientId, ...freshSlot() };
      await post('/scheduling/appointments', trainerA, { ...base, endsAt: base.startsAt }).expect(
        400,
      );
      await post('/scheduling/appointments', trainerA, {
        ...base,
        endsAt: iso(Date.parse(base.startsAt), -5),
      }).expect(400);
      await post('/scheduling/appointments', trainerA, {
        ...base,
        endsAt: iso(Date.parse(base.startsAt), 25 * 60),
      }).expect(400);
      await post('/scheduling/appointments', trainerA, {
        ...base,
        startsAt: '2040-01-01T10:00:00',
      }).expect(400);
      await post('/scheduling/appointments', trainerA, { ...base, startsAt: 'morgen' }).expect(400);
      await post('/scheduling/appointments', trainerA, {
        clientId: 'geen-uuid',
        ...freshSlot(),
      }).expect(400);
    });

    it('een Idempotency-Key maakt precies één afspraak', async () => {
      const key = randomUUID();
      const body = { clientId: c2.clientId, ...freshSlot() };
      const send = () =>
        http(app)
          .post(`${API}/scheduling/appointments`)
          .set(bearer(trainerA.accessToken))
          .set('Idempotency-Key', key)
          .send(body)
          .expect(201);
      const [r1, r2] = [await send(), await send()];
      expect(r2.body.id).toBe(r1.body.id);
      const list = (
        await get(
          `/scheduling/appointments?clientId=${c2.clientId}&from=${body.startsAt}&to=${body.endsAt}`,
          trainerA,
        ).expect(200)
      ).body as Body;
      expect(list.items).toHaveLength(1);
    });

    it('overlap: dezelfde trainer of klant niet tweemaal tegelijk (409), aansluiten mag, annuleren geeft de tijd vrij', async () => {
      const s = freshSlot();
      const first = await newAppointment(trainerA, c1.clientId, s);
      const sameTrainer = await post('/scheduling/appointments', trainerA, {
        clientId: c2.clientId,
        startsAt: iso(Date.parse(s.startsAt), 30),
        endsAt: iso(Date.parse(s.startsAt), 90),
      }).expect(409);
      expect(sameTrainer.body.code).toBe('appointment_overlap');
      const sameClient = await post('/scheduling/appointments', trainer2A, {
        clientId: c1.clientId,
        startsAt: iso(Date.parse(s.startsAt), 30),
        endsAt: iso(Date.parse(s.startsAt), 90),
      }).expect(409);
      expect(sameClient.body.code).toBe('appointment_overlap');
      // Aansluitend en een andere trainer met een andere klant: gewoon mogelijk.
      await post('/scheduling/appointments', trainerA, {
        clientId: c2.clientId,
        startsAt: s.endsAt,
        endsAt: iso(Date.parse(s.endsAt), 60),
      }).expect(201);
      await post('/scheduling/appointments', trainer2A, {
        clientId: c2.clientId,
        ...freshSlot(),
      }).expect(201);
      // Verschuiven naar een bezette tijd wordt ook geweigerd; naar een vrije tijd lukt.
      const other = await newAppointment(trainerA, c2.clientId);
      await patch(`/scheduling/appointments/${other.id}`, trainerA, s).expect(409);
      await post(`/scheduling/appointments/${first.id}/cancel`, trainerA).expect(200);
      await post('/scheduling/appointments', trainerA, { clientId: c2.clientId, ...s }).expect(201);
    });

    it('gelijktijdige aanmaak van dezelfde tijd voor één trainer: precies één lukt, de rest is 409 (invariant, geen timingaanname)', async () => {
      const s = freshSlot();
      const clients = [c1.clientId, c2.clientId];
      const results = await Promise.all(
        Array.from({ length: 3 }, (_, i) =>
          post('/scheduling/appointments', trainerA, { clientId: clients[i % 2] as string, ...s }),
        ),
      );
      const statuses = results.map((r) => r.status);
      expect(statuses.every((st) => st === 201 || st === 409)).toBe(true);
      expect(statuses.filter((st) => st === 201)).toHaveLength(1);
      const rows = await queryAs(
        env,
        a.id,
        `SELECT 1 FROM appointments WHERE trainer_user_id = $1 AND starts_at = $2`,
        [trainerA.id, s.startsAt],
      );
      expect(rows).toHaveLength(1);
    });

    it('de trainer moet actief personeel van de eigen onderneming zijn: een klantaccount of een gebruiker van een andere onderneming is 404', async () => {
      await post('/scheduling/appointments', trainerA, {
        clientId: c1.clientId,
        ...freshSlot(),
        trainerUserId: c1.account.id,
      }).expect(404);
      await post('/scheduling/appointments', trainerA, {
        clientId: c1.clientId,
        ...freshSlot(),
        trainerUserId: trainerB.id,
      }).expect(404);
      const ok = (
        await post('/scheduling/appointments', a.owner, {
          clientId: c1.clientId,
          ...freshSlot(),
          trainerUserId: trainer2A.id,
        }).expect(201)
      ).body as Body;
      expect(ok.trainerUserId).toBe(trainer2A.id);
      const other = await newAppointment(trainerA, c1.clientId);
      await patch(`/scheduling/appointments/${other.id}`, trainerA, {
        trainerUserId: trainerB.id,
      }).expect(404);
    });

    it('lijst: filter op periode, klant, trainer en status; gepagineerd op begintijd en volledig doorloopbaar', async () => {
      const client = await newClient(trainerA, 'lijst');
      const base = Date.parse('2041-03-03T08:00:00Z');
      const made: Body[] = [];
      for (let i = 0; i < 5; i += 1) {
        made.push(
          (
            await post('/scheduling/appointments', trainerA, {
              clientId: client,
              startsAt: iso(base, i * 90),
              endsAt: iso(base, i * 90 + 60),
            }).expect(201)
          ).body as Body,
        );
      }
      await post(`/scheduling/appointments/${made[4]?.id}/cancel`, trainerA).expect(200);
      const walk = async (qs: string) => {
        const ids: string[] = [];
        let cursor: string | null = null;
        do {
          const page = (
            await get(
              `/scheduling/appointments?${qs}&limit=2${cursor ? `&cursor=${cursor}` : ''}`,
              trainerA,
            ).expect(200)
          ).body as Body;
          ids.push(...page.items.map((x: Body) => x.id));
          cursor = page.nextCursor;
        } while (cursor);
        return ids;
      };
      expect(await walk(`clientId=${client}`)).toEqual(made.map((m) => m.id));
      expect(await walk(`clientId=${client}&status=cancelled`)).toEqual([made[4]?.id]);
      expect(await walk(`clientId=${client}&trainerUserId=${trainer2A.id}`)).toEqual([]);
      // Periode: afspraak 1 loopt 09:30-10:30, afspraak 2 begint 11:00.
      const slice = await walk(`clientId=${client}&from=${iso(base, 100)}&to=${iso(base, 150)}`);
      expect(slice).toEqual([made[1]?.id]);
      const total = (
        await get(
          `/scheduling/appointments?clientId=${client}&includeTotal=true&limit=1`,
          trainerA,
        ).expect(200)
      ).body as Body;
      expect(total.total).toBe(5);
      await get(
        `/scheduling/appointments?from=${iso(base, 10)}&to=${iso(base, 5)}`,
        trainerA,
      ).expect(400);
      await get('/scheduling/appointments?status=weg', trainerA).expect(400);
      await get('/scheduling/appointments?cursor=kapot', trainerA).expect(400);
    });

    it('de klant ziet alleen de eigen afspraken, alleen-lezen, zonder interne notitie of trainer; personeel gebruikt de klantroute niet', async () => {
      const mine = await newAppointment(trainerA, c1.clientId, {
        notes: 'geheim',
        title: 'Training',
      });
      const theirs = await newAppointment(trainerA, c2.clientId);
      const own = (await get('/scheduling/me/appointments', c1.account).expect(200)).body as Body;
      const ids = own.items.map((x: Body) => x.id);
      expect(ids).toContain(mine.id);
      expect(ids).not.toContain(theirs.id);
      const row = own.items.find((x: Body) => x.id === mine.id) as Body;
      expect(Object.keys(row).sort()).toEqual([
        'endsAt',
        'id',
        'isOnline',
        'location',
        'startsAt',
        'status',
        'title',
      ]);
      expect(JSON.stringify(own)).not.toContain('geheim');
      // Geen clientId in de query: onbekende parameters worden geweigerd.
      await get(`/scheduling/me/appointments?clientId=${c2.clientId}`, c1.account).expect(400);
      await get('/scheduling/me/appointments', trainerA).expect(403);
      // De eigenaar heeft het recht maar geen klantdossier: 404, zoals /crm/me.
      await get('/scheduling/me/appointments', a.owner).expect(404);
      // De klant kan niets aanmaken, wijzigen, annuleren of lezen via personeelsroutes (PL-02).
      for (const [method, path] of [
        ['get', '/scheduling/appointments'],
        ['post', '/scheduling/appointments'],
        ['get', `/scheduling/appointments/${mine.id}`],
        ['patch', `/scheduling/appointments/${mine.id}`],
        ['post', `/scheduling/appointments/${mine.id}/cancel`],
        ['post', `/scheduling/appointments/${mine.id}/complete`],
      ] as const) {
        const res = await http(app)
          [method](`${API}${path}`)
          .set(bearer(c1.account.accessToken))
          .send({});
        expect([method, path, res.status, res.body.code]).toEqual([
          method,
          path,
          403,
          'permission_denied',
        ]);
      }
      for (const method of ['post', 'patch', 'put', 'delete'] as const) {
        const res = await http(app)
          [method](`${API}/scheduling/me/appointments`)
          .set(bearer(c1.account.accessToken))
          .send({});
        expect([method, res.status]).toEqual([method, 404]);
      }
      await del(`/scheduling/appointments/${mine.id}`, a.owner).expect(404);
    });
  });

  describe('tenantisolatie (XM-01 t/m XM-04, CL-12, PL-04)', () => {
    it("een trainer van B kan geen pakket, koppeling of afspraak van A opvragen of wijzigen: overal 404, ook met geldige id's", async () => {
      const pkg = await newPackage(trainerA, { name: 'Alleen A' });
      const link = (
        await post(`/crm/clients/${c2.clientId}/packages`, trainerA, {
          packageId: pkg.id,
          startsOn: '2030-06-01',
        }).expect(201)
      ).body as Body;
      const appt = await newAppointment(trainerA, c2.clientId);
      const calls: [string, string, Body?][] = [
        ['get', `/crm/packages/${pkg.id}`],
        ['patch', `/crm/packages/${pkg.id}`, { name: 'gekaapt' }],
        ['get', `/crm/clients/${c2.clientId}/packages`],
        [
          'post',
          `/crm/clients/${c2.clientId}/packages`,
          { packageId: pkg.id, startsOn: '2030-06-01' },
        ],
        ['patch', `/crm/clients/${c2.clientId}/packages/${link.id}`, { status: 'cancelled' }],
        ['get', `/scheduling/appointments/${appt.id}`],
        ['patch', `/scheduling/appointments/${appt.id}`, { title: 'gekaapt' }],
        ['post', `/scheduling/appointments/${appt.id}/cancel`],
        ['post', `/scheduling/appointments/${appt.id}/complete`],
        ['post', '/scheduling/appointments', { clientId: c2.clientId, ...freshSlot() }],
      ];
      for (const [method, path, body] of calls) {
        const res = await http(app)
          [method as 'get'](`${API}${path}`)
          .set(bearer(trainerB.accessToken))
          .send(body ?? {});
        expect([method, path, res.status]).toEqual([method, path, 404]);
      }
      // Een eigen klant van B met een pakket of afspraak van A in de body of het pad: 404.
      await post(`/crm/clients/${clientB}/packages`, trainerB, {
        packageId: pkg.id,
        startsOn: '2030-06-01',
      }).expect(404);
      await patch(`/crm/clients/${clientB}/packages/${link.id}`, trainerB, {
        status: 'ended',
      }).expect(404);
      // En omgekeerd: A met een klant van B.
      await post(`/crm/clients/${clientB}/packages`, trainerA, {
        packageId: pkg.id,
        startsOn: '2030-06-01',
      }).expect(404);
      await post('/scheduling/appointments', trainerA, {
        clientId: clientB,
        ...freshSlot(),
      }).expect(404);
      // Niets is veranderd.
      expect(((await get(`/crm/packages/${pkg.id}`, trainerA).expect(200)).body as Body).name).toBe(
        'Alleen A',
      );
      expect(
        ((await get(`/scheduling/appointments/${appt.id}`, trainerA).expect(200)).body as Body)
          .status,
      ).toBe('planned');
    });

    it('lijsten en zoekopdrachten van B bevatten niets van A; een klant van A ziet nooit gegevens van B', async () => {
      const pkgB = await newPackage(trainerB, { name: 'Van B' });
      const apptB = await newAppointment(trainerB, clientB);
      const aPkgs = (await get('/crm/packages?limit=100', trainerA).expect(200)).body as Body;
      expect(aPkgs.items.map((x: Body) => x.id)).not.toContain(pkgB.id);
      const bPkgs = (await get('/crm/packages?limit=100', trainerB).expect(200)).body as Body;
      expect(bPkgs.items.map((x: Body) => x.name)).not.toContain('Alleen A');
      const aAppts = (await get('/scheduling/appointments?limit=100', trainerA).expect(200))
        .body as Body;
      expect(aAppts.items.map((x: Body) => x.id)).not.toContain(apptB.id);
      const bAppts = (await get('/scheduling/appointments?limit=100', trainerB).expect(200))
        .body as Body;
      expect(bAppts.items.every((x: Body) => x.clientId === clientB)).toBe(true);
      // Een filter op een klant van A door B levert niets, een filter op B door A ook niet.
      expect(
        (
          (await get(`/scheduling/appointments?clientId=${c1.clientId}`, trainerB).expect(200))
            .body as Body
        ).items,
      ).toEqual([]);
      expect(
        (
          (await get(`/scheduling/appointments?clientId=${clientB}`, trainerA).expect(200))
            .body as Body
        ).items,
      ).toEqual([]);
      const own = (await get('/scheduling/me/appointments?limit=100', c1.account).expect(200))
        .body as Body;
      expect(own.items.map((x: Body) => x.id)).not.toContain(apptB.id);
    });

    it('gemanipuleerde identifiers (tenantId, clientId, trainer in body of query) geven geen toegang en geen informatie', async () => {
      await post('/crm/packages', trainerB, { name: 'x', priceCents: 1, tenantId: a.id }).expect(
        400,
      );
      await post(`/crm/clients/${clientB}/packages`, trainerB, {
        packageId: randomUUID(),
        startsOn: '2030-01-01',
        tenantId: a.id,
      }).expect(400);
      await post('/scheduling/appointments', trainerB, {
        clientId: clientB,
        ...freshSlot(),
        tenantId: a.id,
      }).expect(400);
      await get(`/scheduling/appointments?tenantId=${a.id}`, trainerB).expect(400);
      await get(`/crm/packages?tenantId=${a.id}`, trainerB).expect(400);
      const appt = await newAppointment(trainerA, c1.clientId);
      await patch(`/scheduling/appointments/${appt.id}`, trainerA, {
        clientId: c2.clientId,
        tenantId: b.id,
      }).expect(400);
      // Het dossier van een bestaande afspraak is onveranderlijk: ook niet via een geldige, ongebruikte sleutel.
      expect(
        ((await get(`/scheduling/appointments/${appt.id}`, trainerA).expect(200)).body as Body)
          .clientId,
      ).toBe(c1.clientId);
      // Een pakket van B met een klant van A als eigen klant van B koppelen kan niet.
      const pkgB = await newPackage(trainerB, { name: 'Voor B' });
      await post(`/crm/clients/${c1.clientId}/packages`, trainerB, {
        packageId: pkgB.id,
        startsOn: '2030-01-01',
      }).expect(404);
      await post(`/crm/clients/${c1.clientId}/packages`, trainerA, {
        packageId: pkgB.id,
        startsOn: '2030-01-01',
      }).expect(404);
      expect(
        await queryAs(env, a.id, 'SELECT 1 FROM appointments WHERE tenant_id <> $1', [a.id]),
      ).toEqual([]);
      expect(
        await queryAs(env, b.id, 'SELECT 1 FROM client_packages WHERE tenant_id <> $1', [b.id]),
      ).toEqual([]);
    });

    it('RLS op databaseniveau: livcoach_app met de tenantcontext van B ziet nooit een rij van A', async () => {
      for (const t of ['coaching_packages', 'client_packages', 'appointments']) {
        const rows = await queryAs<{ tenant_id: string }>(env, b.id, `SELECT tenant_id FROM ${t}`);
        expect(
          rows.every((r) => r.tenant_id === b.id),
          t,
        ).toBe(true);
      }
    });
  });

  describe('autorisatie en modules', () => {
    it('een trainer zonder één recht krijgt 403 op precies dat endpoint; personeel zonder schrijfrecht kan lezen maar niet wijzigen', async () => {
      const readOnly = await inviteStaff(env, a, 'trainer-alleen-lezen', 'trainer');
      const appt = await newAppointment(trainerA, c1.clientId);
      const owner = new (await import('pg')).default.Client({ connectionString: env.urls.migrate });
      await owner.connect();
      const flush = async () => {
        const keys = await env.redis.keys(`*perm:${a.id}:*`);
        if (keys.length) await env.redis.del(...keys);
      };
      const where = `tenant_id = $1 AND permission_id = (SELECT id FROM permissions WHERE code = $2)
                     AND role_id = (SELECT id FROM roles WHERE tenant_id = $1 AND key = 'trainer')`;
      let removed: { id: string; permission_id: string; role_id: string }[] = [];
      try {
        await owner.query('ALTER TABLE role_permissions NO FORCE ROW LEVEL SECURITY');
        removed = (
          await owner.query(
            `DELETE FROM role_permissions WHERE ${where} RETURNING id, permission_id, role_id`,
            [a.id, 'scheduling.appointments.write'],
          )
        ).rows;
        expect(removed).toHaveLength(1);
        await flush();
        const denied = await patch(`/scheduling/appointments/${appt.id}`, readOnly, {
          title: 'x',
        }).expect(403);
        expect(denied.body.code).toBe('permission_denied');
        await post('/scheduling/appointments', readOnly, {
          clientId: c1.clientId,
          ...freshSlot(),
        }).expect(403);
        await get(`/scheduling/appointments/${appt.id}`, readOnly).expect(200);
      } finally {
        for (const r of removed) {
          await owner.query(
            'INSERT INTO role_permissions (id, tenant_id, role_id, permission_id) VALUES ($1, $2, $3, $4)',
            [r.id, a.id, r.role_id, r.permission_id],
          );
        }
        await owner.query('ALTER TABLE role_permissions FORCE ROW LEVEL SECURITY');
        await owner.end();
        await flush();
      }
      await patch(`/scheduling/appointments/${appt.id}`, readOnly, { title: 'weer' }).expect(200);
    });

    it('module scheduling uit: alle planning-endpoints 403 module_disabled (ook de eigenaar en de klant), pakketten blijven werken; weer aan herstelt', async () => {
      await put('/tenant/modules/scheduling', a.owner, { enabled: false }).expect(200);
      try {
        for (const who of [trainerA, a.owner, c1.account]) {
          for (const path of ['/scheduling/appointments', '/scheduling/me/appointments']) {
            const res = await get(path, who);
            expect([path, res.status, res.body.code]).toEqual([path, 403, 'module_disabled']);
          }
        }
        await post('/scheduling/appointments', a.owner, {
          clientId: c1.clientId,
          ...freshSlot(),
        }).expect(403);
        await get('/crm/packages', trainerA).expect(200);
        await get('/crm/me/packages', c1.account).expect(200);
      } finally {
        await put('/tenant/modules/scheduling', a.owner, { enabled: true }).expect(200);
      }
      await get('/scheduling/appointments', trainerA).expect(200);
    });

    it('module crm uit: pakketendpoints 403 module_disabled, afspraken blijven werken; weer aan herstelt', async () => {
      await put('/tenant/modules/crm', a.owner, { enabled: false }).expect(200);
      try {
        for (const who of [trainerA, a.owner]) {
          for (const path of ['/crm/packages', `/crm/clients/${c1.clientId}/packages`]) {
            const res = await get(path, who);
            expect([path, res.status, res.body.code]).toEqual([path, 403, 'module_disabled']);
          }
        }
        expect((await get('/crm/me/packages', c1.account)).status).toBe(403);
        await get('/scheduling/appointments', trainerA).expect(200);
      } finally {
        await put('/tenant/modules/crm', a.owner, { enabled: true }).expect(200);
      }
      await get('/crm/packages', trainerA).expect(200);
    });
  });

  describe('auditlog', () => {
    it("legt wijzigingen vast met id's en zonder persoonsgegevens of inhoud", async () => {
      const p = await newPackage(trainerA, {
        name: 'Audit pakket',
        description: 'vertrouwelijke omschrijving',
      });
      const l = (
        await post(`/crm/clients/${c1.clientId}/packages`, trainerA, {
          packageId: p.id,
          startsOn: '2030-07-01',
        }).expect(201)
      ).body as Body;
      const appt = await newAppointment(trainerA, c1.clientId, { notes: 'vertrouwelijke notitie' });
      await patch(`/scheduling/appointments/${appt.id}`, trainerA, { title: 'Nieuw' }).expect(200);
      await post(`/scheduling/appointments/${appt.id}/cancel`, trainerA).expect(200);
      for (const action of [
        'crm.package.created',
        'crm.client_package.linked',
        'scheduling.appointment.created',
        'scheduling.appointment.updated',
        'scheduling.appointment.cancelled',
      ]) {
        const rows = await auditActions(a.id, action);
        expect(rows.length, action).toBeGreaterThan(0);
      }
      const linked = (await auditActions(a.id, 'crm.client_package.linked')).find(
        (r) => r.metadata.clientPackageId === l.id,
      );
      expect(linked?.actor_id).toBe(trainerA.id);
      const dump = JSON.stringify(
        await queryAs(
          env,
          a.id,
          `SELECT metadata FROM audit_logs WHERE action LIKE 'scheduling.%' OR action LIKE 'crm.package%' OR action LIKE 'crm.client_package%'`,
        ),
      );
      expect(dump).not.toContain('vertrouwelijke');
      expect(dump).not.toContain('Audit pakket');
    });
  });

  describe('export en wissen voor Privacy (D-124)', () => {
    it('exporteert pakketten en afspraken van één klant via de poorten; een andere onderneming krijgt niets', async () => {
      const victim = await createClientWithAccount(env, a, trainerA.accessToken, 'export-sch');
      const p = await newPackage(trainerA, { name: 'Export', priceCents: 7700 });
      await post(`/crm/clients/${victim.clientId}/packages`, trainerA, {
        packageId: p.id,
        startsOn: '2030-08-01',
      }).expect(201);
      const appt = await newAppointment(trainerA, victim.clientId, { notes: 'exporteer mij' });
      const crm = await app.get(CrmPrivacyService).exportClient(a.id, victim.clientId);
      expect(crm.data.packages).toHaveLength(1);
      expect(crm.data.packages[0]).toMatchObject({
        name: 'Export',
        priceCents: 7700,
        currency: 'EUR',
      });
      const sch = await app.get(SchedulingPrivacyService).exportClient(a.id, victim.clientId);
      expect(sch.appointments.map((x) => x.id)).toEqual([appt.id]);
      expect(JSON.stringify(sch)).toContain('exporteer mij');
      await expect(
        app.get(SchedulingPrivacyService).exportClient(b.id, victim.clientId),
      ).rejects.toThrow();
      await expect(
        app.get(CrmPrivacyService).exportClient(b.id, victim.clientId),
      ).rejects.toThrow();
      // De API-rol mag niet wissen, ook niet met tenantcontext.
      await expect(
        queryAs(env, a.id, 'SELECT scheduling_erase_client($1)', [victim.clientId]),
      ).rejects.toThrow(/permission denied/i);
      expect(app.get(SchedulingPrivacyService)).not.toHaveProperty('eraseClient');
    });

    it('het wisproces (worker) wist eerst de afspraken en dan het dossier met koppelingen; andere klanten en ondernemingen blijven; de omgekeerde volgorde faalt dicht', async () => {
      const worker = createWorkerDatabase(env.urls.worker);
      try {
        const victim = await createClientWithAccount(env, a, trainerA.accessToken, 'wis-sch');
        const keeper = await newClient(trainerA, 'blijft-sch');
        const p = await newPackage(trainerA, { name: 'Wis' });
        await post(`/crm/clients/${victim.clientId}/packages`, trainerA, {
          packageId: p.id,
          startsOn: '2030-09-01',
        }).expect(201);
        await post(`/crm/clients/${keeper}/packages`, trainerA, {
          packageId: p.id,
          startsOn: '2030-09-01',
        }).expect(201);
        await newAppointment(trainerA, victim.clientId);
        await newAppointment(trainerA, victim.clientId);
        const keepAppt = await newAppointment(trainerA, keeper);
        const apptB = await newAppointment(trainerB, clientB);

        await expect(worker.eraseCrmClient(a.id, victim.clientId)).rejects.toThrow();
        await get(`/crm/clients/${victim.clientId}`, trainerA).expect(200);

        // Een worker met de context van B wist niets van A.
        expect((await worker.eraseSchedulingClient(b.id, victim.clientId)).appointments).toBe(0);
        expect((await worker.eraseSchedulingClient(a.id, victim.clientId)).appointments).toBe(2);
        // Opnieuw uitvoeren (herstart van de job) is veilig.
        expect((await worker.eraseSchedulingClient(a.id, victim.clientId)).appointments).toBe(0);
        const outcome = await worker.eraseCrmClient(a.id, victim.clientId);
        expect(outcome.deleted).toMatchObject({ clients: 1, client_packages: 1 });
        await get(`/crm/clients/${victim.clientId}`, trainerA).expect(404);
        for (const t of ['appointments', 'client_packages']) {
          expect(
            await queryAs(env, a.id, `SELECT 1 FROM ${t} WHERE client_id = $1`, [victim.clientId]),
            t,
          ).toEqual([]);
        }
        expect(
          await queryAs(env, a.id, 'SELECT 1 FROM appointments WHERE id = $1', [keepAppt.id]),
        ).toHaveLength(1);
        expect(
          await queryAs(env, a.id, 'SELECT 1 FROM client_packages WHERE client_id = $1', [keeper]),
        ).toHaveLength(1);
        expect(
          await queryAs(env, b.id, 'SELECT 1 FROM appointments WHERE id = $1', [apptB.id]),
        ).toHaveLength(1);
        expect((await auditActions(a.id, 'scheduling.client.erased')).length).toBeGreaterThan(0);
      } finally {
        await worker.disconnect();
      }
    });
  });
});
