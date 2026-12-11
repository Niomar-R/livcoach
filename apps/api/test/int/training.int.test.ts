import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  EICAR,
  type FileWorkers,
  ensureBucket,
  eventually,
  pdfBytes,
  pngBytes,
  putToSignedUrl,
  queryAs,
  startFileWorkers,
  testS3,
} from './files-world.js';
import { createTestEnv, flushRateLimits, platformAdminLogin, type TestEnv } from './helpers.js';
import {
  API,
  bearer,
  createClientWithAccount,
  createPlan,
  http,
  inviteStaff,
  provisionTenant,
  type Account,
  type ClientWithAccount,
  type Tenant,
} from './world.js';

type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const MIB = 1024 * 1024;

/** Een minimale MP4: een `ftyp`-box met merk `isom`, gevolgd door vulling. */
const mp4Bytes = (): Buffer =>
  Buffer.concat([
    Buffer.from([0, 0, 0, 0x18]),
    Buffer.from('ftypisom', 'ascii'),
    Buffer.from([0, 0, 2, 0]),
    Buffer.from('isomiso2', 'ascii'),
    Buffer.alloc(64, 0x20),
  ]);

// Echte PostgreSQL, Redis, SeaweedFS en ClamAV; de scanworkers draaien mee. Alles via de echte endpoints.
// Gelijktijdigheid wordt als invariant getoetst, niet als timing.
describe('Training: oefeningendatabase (P3.1, TR-09 t/m TR-17)', () => {
  let env: TestEnv;
  let app: INestApplication;
  let workers: FileWorkers;
  let a: Tenant;
  let b: Tenant;
  let ro: Tenant;
  let trainerA: Account;
  let trainerB: Account;
  let readOnly: Account;
  let c1: ClientWithAccount;
  const s3 = testS3();

  const get = (path: string, who: Account) =>
    http(app).get(`${API}${path}`).set(bearer(who.accessToken));
  const post = (path: string, who: Account, body?: Body) =>
    http(app)
      .post(`${API}${path}`)
      .set(bearer(who.accessToken))
      .send(body ?? {});
  const put = (path: string, who: Account, body: Body) =>
    http(app).put(`${API}${path}`).set(bearer(who.accessToken)).send(body);
  const patch = (path: string, who: Account, body: Body) =>
    http(app).patch(`${API}${path}`).set(bearer(who.accessToken)).send(body);
  const del = (path: string, who: Account) =>
    http(app).delete(`${API}${path}`).set(bearer(who.accessToken));

  let seq = 0;
  const uniqueName = (label: string) => `${label} ${Date.now().toString(36)}-${(++seq).toString()}`;
  const newExercise = async (who: Account, over: Body = {}): Promise<Body> =>
    (await post('/training/exercises', who, { name: uniqueName('Oefening'), ...over }).expect(201))
      .body as Body;
  const auditActions = (tenantId: string, action: string) =>
    queryAs<{ metadata: Body; actor_id: string; target_id: string }>(
      env,
      tenantId,
      `SELECT metadata, actor_id, target_id FROM audit_logs WHERE action = $1 ORDER BY occurred_at`,
      [action],
    );

  async function uploadMedia(
    who: Account,
    exerciseId: string,
    content: Buffer,
    over: Body = {},
    contentType = 'image/png',
    filename = 'foto.png',
  ) {
    const reg = await post(`/training/exercises/${exerciseId}/media`, who, {
      filename,
      contentType,
      sizeBytes: content.length,
      ...over,
    }).expect(201);
    const body = reg.body as Body;
    const put_ = await putToSignedUrl(body.upload, content);
    expect(put_.ok).toBe(true);
    await post(`/training/exercises/${exerciseId}/media/${body.media.id}/complete`, who).expect(
      200,
    );
    return body;
  }
  const settledMedia = (who: Account, exerciseId: string, mediaId: string) =>
    eventually(async () => {
      const detail = (await get(`/training/exercises/${exerciseId}`, who).expect(200)).body as Body;
      const m = (detail.media as Body[]).find((x) => x.id === mediaId);
      return m && ['available', 'rejected'].includes(m.status as string) ? m : undefined;
    }, `scan van media ${mediaId}`);

  beforeAll(async () => {
    env = await createTestEnv();
    app = env.app;
    await ensureBucket(s3);
    const admin = await platformAdminLogin(app);
    const planId = await createPlan(app, admin.token);
    a = await provisionTenant(env, admin.token, planId, 'trn-a');
    b = await provisionTenant(env, admin.token, planId, 'trn-b');
    ro = await provisionTenant(env, admin.token, planId, 'trn-ro');
    trainerA = await inviteStaff(env, a, 'trainer-a', 'trainer');
    trainerB = await inviteStaff(env, b, 'trainer-b', 'trainer');
    readOnly = await inviteStaff(env, ro, 'trainer-ro', 'trainer');
    c1 = await createClientWithAccount(env, a, trainerA.accessToken, 'klant-een');
    // Een trainer met alleen `read`: het schrijfrecht wordt van de systeemrol van deze onderneming gehaald, vóór het
    // eerste verzoek van de gebruiker (de rechten worden per verzoek opgebouwd).
    const owner = new pg.Client({ connectionString: env.urls.migrate });
    await owner.connect();
    try {
      await owner.query('BEGIN');
      await owner.query('ALTER TABLE role_permissions NO FORCE ROW LEVEL SECURITY');
      await owner.query(
        `DELETE FROM role_permissions WHERE tenant_id = $1 AND permission_id =
           (SELECT id FROM permissions WHERE code = 'training.exercises.write')
           AND role_id = (SELECT id FROM roles WHERE tenant_id = $1 AND key = 'trainer')`,
        [ro.id],
      );
      await owner.query('ALTER TABLE role_permissions FORCE ROW LEVEL SECURITY');
      await owner.query('COMMIT');
    } finally {
      await owner.end();
    }
    workers = await startFileWorkers(env);
  });
  afterAll(async () => {
    await workers?.stop();
    await env?.close();
  });
  beforeEach(async () => flushRateLimits(env.redis));

  describe('aanmaken, lezen, wijzigen (TR-09, TR-10)', () => {
    it('maakt een oefening met spiergroepen en materiaal; het antwoord heeft de ontworpen vorm', async () => {
      const res = await post('/training/exercises', trainerA, {
        name: '  Kniebuiging  ',
        instructions: 'Voeten op schouderbreedte.',
        muscleGroups: [{ muscleGroup: 'quadriceps' }, { muscleGroup: 'glutes', role: 'secondary' }],
        equipment: ['barbell', 'bench'],
      }).expect(201);
      expect(res.body).toMatchObject({
        name: 'Kniebuiging',
        instructions: 'Voeten op schouderbreedte.',
        status: 'active',
        archivedAt: null,
        scope: 'tenant',
        mediaCount: 0,
        alternativesCount: 0,
        media: [],
        alternatives: [],
      });
      expect(res.body.muscleGroups).toEqual(
        expect.arrayContaining([
          { muscleGroup: 'quadriceps', role: 'primary' },
          { muscleGroup: 'glutes', role: 'secondary' },
        ]),
      );
      expect([...(res.body.equipment as string[])].sort()).toEqual(['barbell', 'bench']);
      expect(Object.keys(res.body)).not.toContain('tenantId');
      const created = await auditActions(a.id, 'training.exercise.created');
      expect(created.some((r) => r.target_id === res.body.id)).toBe(true);
    });

    it('een naam is hoofdletter- en spatieongevoelig uniek onder de actieve oefeningen; per onderneming', async () => {
      const name = uniqueName('Roeien');
      await post('/training/exercises', trainerA, { name }).expect(201);
      for (const dup of [name.toUpperCase(), `  ${name.replace(' ', '   ')} `]) {
        const res = await post('/training/exercises', trainerA, { name: dup }).expect(409);
        expect(res.body.code).toBe('exercise_name_taken');
      }
      await post('/training/exercises', trainerB, { name }).expect(201);
    });

    it('valideert invoer: 422 validation_failed en invalid_classification; geen tenantId uit de body', async () => {
      const bad = async (body: Body, code: string) => {
        const res = await post('/training/exercises', trainerA, body);
        expect([JSON.stringify(body).slice(0, 60), res.status, res.body.code]).toEqual([
          JSON.stringify(body).slice(0, 60),
          422,
          code,
        ]);
      };
      await bad({ name: '   ' }, 'validation_failed');
      await bad({ name: 'x'.repeat(121) }, 'validation_failed');
      await bad({ name: uniqueName('L'), instructions: 'x'.repeat(10_001) }, 'validation_failed');
      await bad(
        {
          name: uniqueName('D'),
          muscleGroups: [{ muscleGroup: 'chest' }, { muscleGroup: 'chest' }],
        },
        'validation_failed',
      );
      await bad({ name: uniqueName('E'), equipment: ['barbell', 'barbell'] }, 'validation_failed');
      await bad(
        { name: uniqueName('R'), muscleGroups: [{ muscleGroup: 'chest', role: 'tertiary' }] },
        'validation_failed',
      );
      await bad(
        { name: uniqueName('M'), muscleGroups: [{ muscleGroup: 'wings' }] },
        'invalid_classification',
      );
      await bad({ name: uniqueName('Q'), equipment: ['jetpack'] }, 'invalid_classification');
      await bad(
        {
          name: uniqueName('Veel'),
          equipment: Array.from({ length: 13 }, (_, i) => `other${i.toString()}`),
        },
        'validation_failed',
      );
      // Onbekend veld (ook tenantId) wordt geweigerd; de onderneming komt uit de sessie.
      const t = await post('/training/exercises', trainerA, {
        name: uniqueName('T'),
        tenantId: b.id,
      });
      expect(t.status).toBe(400);
      await post('/training/exercises', trainerA, {}).expect(400);
    });

    it('null in PATCH- en POST-bodies waar het niet mag is 422 validation_failed, nooit 500; instructions: null wist', async () => {
      const ex = await newExercise(trainerA, { instructions: 'x' });
      const path = `/training/exercises/${ex.id}`;
      for (const body of [
        { name: null },
        { muscleGroups: null },
        { equipment: null },
        { name: 'ok', equipment: null },
      ]) {
        const res = await patch(path, trainerA, body);
        expect([JSON.stringify(body), res.status, res.body.code]).toEqual([
          JSON.stringify(body),
          422,
          'validation_failed',
        ]);
      }
      for (const body of [
        { name: null },
        { name: 'n', muscleGroups: null },
        { name: 'n', equipment: null },
      ]) {
        const res = await post('/training/exercises', trainerA, body);
        expect(res.status, JSON.stringify(body)).toBeLessThan(500);
        expect(res.status).toBeGreaterThanOrEqual(400);
      }
      expect(
        (await patch(path, trainerA, { instructions: null }).expect(200)).body.instructions,
      ).toBeNull();
      // Te grote arrays worden begrensd (400) in plaats van volledig verwerkt.
      await patch(path, trainerA, {
        equipment: Array.from({ length: 101 }, () => 'barbell'),
      }).expect(400);
    });

    it('niet-ASCII namen zijn hoofdletterongevoelig uniek (Écarté en écarté): 409 exercise_name_taken', async () => {
      const base = `Écarté ${Date.now().toString(36)}`;
      await post('/training/exercises', trainerA, { name: base }).expect(201);
      const dup = await post('/training/exercises', trainerA, { name: base.toLowerCase() });
      expect([dup.status, dup.body.code]).toEqual([409, 'exercise_name_taken']);
    });

    it('een Idempotency-Key maakt precies één oefening; dezelfde sleutel met andere inhoud is 409', async () => {
      const key = randomUUID();
      const name = uniqueName('Idem');
      const send = (n: string) =>
        http(app)
          .post(`${API}/training/exercises`)
          .set(bearer(trainerA.accessToken))
          .set('Idempotency-Key', key)
          .send({ name: n });
      const r1 = await send(name).expect(201);
      const r2 = await send(name).expect(201);
      expect(r2.body.id).toBe(r1.body.id);
      const list = (
        await get(`/training/exercises?q=${encodeURIComponent(name)}`, trainerA).expect(200)
      ).body as Body;
      expect(list.items).toHaveLength(1);
      await send(uniqueName('Anders')).expect(409);
      expect(
        (await auditActions(a.id, 'training.exercise.created')).filter(
          (r) => r.target_id === r1.body.id,
        ),
      ).toHaveLength(1);
    });

    it('wijzigt naam en instructies; null wist; spiergroepen en materiaal worden als set vervangen; lege body is 422', async () => {
      const ex = await newExercise(trainerA, {
        instructions: 'oud',
        muscleGroups: [{ muscleGroup: 'chest' }],
        equipment: ['barbell'],
      });
      const res = await patch(`/training/exercises/${ex.id}`, trainerA, {
        name: uniqueName('Nieuwe naam'),
        instructions: null,
        muscleGroups: [{ muscleGroup: 'triceps', role: 'secondary' }],
        equipment: [],
      }).expect(200);
      expect(res.body.instructions).toBeNull();
      expect(res.body.muscleGroups).toEqual([{ muscleGroup: 'triceps', role: 'secondary' }]);
      expect(res.body.equipment).toEqual([]);
      // Alleen de naam wijzigen laat de sets staan.
      const res2 = await patch(`/training/exercises/${ex.id}`, trainerA, {
        name: uniqueName('Nog een naam'),
      }).expect(200);
      expect(res2.body.muscleGroups).toHaveLength(1);
      const empty = await patch(`/training/exercises/${ex.id}`, trainerA, {}).expect(422);
      expect(empty.body.code).toBe('validation_failed');
      // Hernoemen naar een bezette naam: 409.
      const other = await newExercise(trainerA);
      const clash = await patch(`/training/exercises/${ex.id}`, trainerA, {
        name: String(other.name).toLowerCase(),
      }).expect(409);
      expect(clash.body.code).toBe('exercise_name_taken');
      // Hernoemen naar de eigen naam met andere hoofdletters mag.
      await patch(`/training/exercises/${ex.id}`, trainerA, {
        name: String(res2.body.name).toUpperCase(),
      }).expect(200);
      const updated = await auditActions(a.id, 'training.exercise.updated');
      expect(updated.filter((r) => r.target_id === ex.id).length).toBeGreaterThanOrEqual(3);
      expect(JSON.stringify(updated.map((r) => r.metadata))).not.toContain('Nieuwe naam');
    });

    it('lijst: zoeken, filters (een van binnen een parameter, en tussen parameters), status, sortering en paginering', async () => {
      const tag = Date.now().toString(36);
      const mk = (name: string, mg: string[], eq: string[]) =>
        newExercise(trainerB, {
          name: `${name} ${tag}`,
          muscleGroups: mg.map((muscleGroup) => ({ muscleGroup })),
          equipment: eq,
        });
      const e1 = await mk('Alfa', ['chest'], ['barbell']);
      const e2 = await mk('Bravo', ['chest', 'triceps'], ['dumbbell']);
      const e3 = await mk('Charlie', ['lats'], ['barbell', 'bench']);
      const e4 = await mk('Delta', ['lats'], []);
      await post(`/training/exercises/${e4.id}/archive`, trainerB).expect(200);
      const ids = (res: { body: Body }) => (res.body.items as Body[]).map((i) => i.id);
      const q = (qs: string) => get(`/training/exercises?q=${tag}&${qs}`, trainerB).expect(200);

      expect(ids(await q(''))).toEqual([e1.id, e2.id, e3.id]);
      expect(ids(await q('status=archived'))).toEqual([e4.id]);
      expect(ids(await q('status=all'))).toEqual([e1.id, e2.id, e3.id, e4.id]);
      expect(ids(await q('muscleGroup=chest'))).toEqual([e1.id, e2.id]);
      expect(ids(await q('muscleGroup=triceps,lats'))).toEqual([e2.id, e3.id]);
      expect(ids(await q('equipment=barbell'))).toEqual([e1.id, e3.id]);
      expect(ids(await q('muscleGroup=chest&equipment=barbell'))).toEqual([e1.id]);
      expect(ids(await q('muscleGroup=chest,lats&equipment=dumbbell,bench'))).toEqual([
        e2.id,
        e3.id,
      ]);
      const search = await get(
        `/training/exercises?q=BRAVO%20${tag.toUpperCase()}`,
        trainerB,
      ).expect(200);
      expect(ids(search)).toEqual([e2.id]);
      await get('/training/exercises?muscleGroup=wings', trainerB).expect(422);
      await get(`/training/exercises?q=${'x'.repeat(101)}`, trainerB).expect(422);
      await get('/training/exercises?status=weg', trainerB).expect(400);
      await get('/training/exercises?cursor=%25%25', trainerB).expect(400);

      // Paginering: deterministisch op (naam, id); includeTotal telt zonder pagina-grens.
      const p1 = await q('status=all&limit=2&includeTotal=true');
      expect(ids(p1)).toEqual([e1.id, e2.id]);
      expect(p1.body.total).toBe(4);
      expect(p1.body.nextCursor).toBeTruthy();
      const p2 = await q(`status=all&limit=2&cursor=${p1.body.nextCursor as string}`);
      expect(ids(p2)).toEqual([e3.id, e4.id]);
      expect(p2.body.nextCursor).toBeNull();
      const item = (p1.body.items as Body[])[1] as Body;
      expect(item.muscleGroups).toHaveLength(2);
      expect(item.mediaCount).toBe(0);
    });

    it('classification: vaste codelijsten, mediagrenzen en limieten', async () => {
      const res = await get('/training/classification', trainerA).expect(200);
      expect(res.body.muscleGroups).toEqual(expect.arrayContaining(['chest', 'quadriceps']));
      expect(res.body.equipment).toEqual(expect.arrayContaining(['barbell', 'bodyweight']));
      expect(res.body.muscleRoles).toEqual(['primary', 'secondary']);
      expect(res.body.media).toMatchObject({
        image: { maxBytes: 10 * MIB },
        video: { contentTypes: ['video/mp4'], maxBytes: 100 * MIB },
        maxPerExercise: 10,
      });
      expect(res.body.limits.maxAlternatives).toBe(10);
    });
  });

  describe('archiveren en terugzetten (TR-09, TR-14)', () => {
    it('archiveert zonder te verwijderen; alleen-lezen; idempotent zonder tweede auditregel; terugzetten maakt bewerkbaar', async () => {
      const ex = await newExercise(trainerA, {
        muscleGroups: [{ muscleGroup: 'abs' }],
        equipment: ['bodyweight'],
      });
      const first = await post(`/training/exercises/${ex.id}/archive`, trainerA).expect(200);
      expect(first.body.status).toBe('archived');
      expect(first.body.archivedAt).toBeTruthy();
      const again = await post(`/training/exercises/${ex.id}/archive`, trainerA).expect(200);
      expect(again.body.archivedAt).toBe(first.body.archivedAt);
      expect(
        (await auditActions(a.id, 'training.exercise.archived')).filter(
          (r) => r.target_id === ex.id,
        ),
      ).toHaveLength(1);

      // Leesbaar maar niet in de standaardlijst; alle schrijfacties zijn 409 exercise_archived.
      const detail = (await get(`/training/exercises/${ex.id}`, trainerA).expect(200)).body as Body;
      expect(detail.status).toBe('archived');
      const list = (
        await get(`/training/exercises?q=${encodeURIComponent(ex.name)}`, trainerA).expect(200)
      ).body as Body;
      expect(list.items).toEqual([]);
      const other = await newExercise(trainerA);
      for (const res of [
        await patch(`/training/exercises/${ex.id}`, trainerA, { name: uniqueName('X') }),
        await patch(`/training/exercises/${ex.id}`, trainerA, { equipment: ['bench'] }),
        await put(`/training/exercises/${ex.id}/alternatives`, trainerA, {
          items: [{ alternativeExerciseId: other.id }],
        }),
        await post(`/training/exercises/${ex.id}/media`, trainerA, {
          filename: 'a.png',
          contentType: 'image/png',
          sizeBytes: 10,
        }),
      ]) {
        expect([res.status, res.body.code]).toEqual([409, 'exercise_archived']);
      }

      const restored = await post(`/training/exercises/${ex.id}/restore`, trainerA).expect(200);
      expect(restored.body.status).toBe('active');
      expect(restored.body.archivedAt).toBeNull();
      await post(`/training/exercises/${ex.id}/restore`, trainerA).expect(200);
      expect(
        (await auditActions(a.id, 'training.exercise.restored')).filter(
          (r) => r.target_id === ex.id,
        ),
      ).toHaveLength(1);
      await patch(`/training/exercises/${ex.id}`, trainerA, {
        instructions: 'weer bewerkbaar',
      }).expect(200);
    });

    it('terugzetten met een intussen bezette naam is 409 exercise_name_taken; archiveren geeft de naam vrij', async () => {
      const name = uniqueName('Hergebruik');
      const old = (await post('/training/exercises', trainerA, { name }).expect(201)).body as Body;
      await post(`/training/exercises/${old.id}/archive`, trainerA).expect(200);
      await post('/training/exercises', trainerA, { name }).expect(201);
      const res = await post(`/training/exercises/${old.id}/restore`, trainerA).expect(409);
      expect(res.body.code).toBe('exercise_name_taken');
      expect(
        ((await get(`/training/exercises/${old.id}`, trainerA).expect(200)).body as Body).status,
      ).toBe('archived');
    });

    it('gelijktijdig: dezelfde naam aanmaken geeft precies één 201, de rest 409; geen 500', async () => {
      const name = uniqueName('Race');
      const results = await Promise.all(
        Array.from({ length: 6 }, () => post('/training/exercises', trainerA, { name })),
      );
      const statuses = results.map((r) => r.status).sort();
      expect(statuses.filter((s) => s === 201)).toHaveLength(1);
      expect(statuses.filter((s) => s === 409)).toHaveLength(5);
      const list = (
        await get(`/training/exercises?q=${encodeURIComponent(name)}`, trainerA).expect(200)
      ).body as Body;
      expect(list.items).toHaveLength(1);
    });

    it('gelijktijdig: twee gearchiveerde oefeningen met dezelfde naam terugzetten laat er hoogstens één actief', async () => {
      const name = uniqueName('Dubbel');
      const first = (await post('/training/exercises', trainerA, { name }).expect(201))
        .body as Body;
      await post(`/training/exercises/${first.id}/archive`, trainerA).expect(200);
      const second = (await post('/training/exercises', trainerA, { name }).expect(201))
        .body as Body;
      await post(`/training/exercises/${second.id}/archive`, trainerA).expect(200);
      const res = await Promise.all([
        post(`/training/exercises/${first.id}/restore`, trainerA),
        post(`/training/exercises/${second.id}/restore`, trainerA),
      ]);
      expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
      const list = (
        await get(`/training/exercises?q=${encodeURIComponent(name)}`, trainerA).expect(200)
      ).body as Body;
      expect(list.items).toHaveLength(1);
    });
  });

  describe('alternatieven (TR-12, D-138, D-141)', () => {
    it('legt een gerichte, geordende lijst vast; vervangen is herhaalbaar; omgekeerd is niet vanzelf', async () => {
      const x = await newExercise(trainerA);
      const y = await newExercise(trainerA);
      const z = await newExercise(trainerA);
      const res = await put(`/training/exercises/${x.id}/alternatives`, trainerA, {
        items: [
          { alternativeExerciseId: z.id, note: 'bij schouderklachten' },
          { alternativeExerciseId: y.id },
        ],
      }).expect(200);
      expect(res.body.items).toEqual([
        {
          alternativeExerciseId: z.id,
          name: z.name,
          status: 'active',
          position: 0,
          note: 'bij schouderklachten',
        },
        { alternativeExerciseId: y.id, name: y.name, status: 'active', position: 1, note: null },
      ]);
      const again = await put(`/training/exercises/${x.id}/alternatives`, trainerA, {
        items: [
          { alternativeExerciseId: z.id, note: 'bij schouderklachten' },
          { alternativeExerciseId: y.id },
        ],
      }).expect(200);
      expect(again.body).toEqual(res.body);
      expect(
        (await get(`/training/exercises/${x.id}/alternatives`, trainerA).expect(200)).body,
      ).toEqual(res.body);
      const detail = (await get(`/training/exercises/${x.id}`, trainerA).expect(200)).body as Body;
      expect(detail.alternativesCount).toBe(2);
      expect(detail.alternatives).toHaveLength(2);
      // Gericht: y heeft x niet als alternatief.
      expect(
        ((await get(`/training/exercises/${y.id}/alternatives`, trainerA).expect(200)).body as Body)
          .items,
      ).toEqual([]);
      // Herordenen en leegmaken.
      const order = await put(`/training/exercises/${x.id}/alternatives`, trainerA, {
        items: [{ alternativeExerciseId: y.id }, { alternativeExerciseId: z.id }],
      }).expect(200);
      expect((order.body.items as Body[]).map((i) => i.alternativeExerciseId)).toEqual([
        y.id,
        z.id,
      ]);
      expect(
        (
          (
            await put(`/training/exercises/${x.id}/alternatives`, trainerA, { items: [] }).expect(
              200,
            )
          ).body as Body
        ).items,
      ).toEqual([]);
      expect(
        (await auditActions(a.id, 'training.exercise_alternatives.replaced')).filter(
          (r) => r.target_id === x.id,
        ).length,
      ).toBe(4);
    });

    it('weigert zelfverwijzing, dubbel, meer dan 10, gearchiveerd, onbekend en van een andere onderneming (zelfde antwoord)', async () => {
      const x = await newExercise(trainerA);
      const archived = await newExercise(trainerA);
      await post(`/training/exercises/${archived.id}/archive`, trainerA).expect(200);
      const foreign = await newExercise(trainerB);
      const y = await newExercise(trainerA);
      const bad = async (items: Body[]) => {
        const res = await put(`/training/exercises/${x.id}/alternatives`, trainerA, { items });
        return [res.status, res.body.code, res.body.title ?? res.body.detail];
      };
      const codes = await Promise.all([
        bad([{ alternativeExerciseId: x.id }]),
        bad([{ alternativeExerciseId: y.id }, { alternativeExerciseId: y.id }]),
        bad([{ alternativeExerciseId: archived.id }]),
        bad([{ alternativeExerciseId: randomUUID() }]),
        bad([{ alternativeExerciseId: foreign.id }]),
        bad(Array.from({ length: 11 }, () => ({ alternativeExerciseId: randomUUID() }))),
      ]);
      for (const [status, code] of codes)
        expect([status, code]).toEqual([422, 'invalid_alternative']);
      // Onbekend en van een andere onderneming zijn niet te onderscheiden.
      expect(codes[3]).toEqual(codes[4]);
      const note = await put(`/training/exercises/${x.id}/alternatives`, trainerA, {
        items: [{ alternativeExerciseId: y.id, note: 'n'.repeat(201) }],
      });
      expect([note.status, note.body.code]).toEqual([422, 'validation_failed']);
      await put(`/training/exercises/${x.id}/alternatives`, trainerA, { items: [{}] }).expect(400);
    });

    it('precies 10 mag; een later gearchiveerd alternatief blijft staan; gelijktijdig vervangen houdt de invariant', async () => {
      const x = await newExercise(trainerA);
      const others: Body[] = [];
      for (let i = 0; i < 10; i += 1) others.push(await newExercise(trainerA));
      await put(`/training/exercises/${x.id}/alternatives`, trainerA, {
        items: others.map((o) => ({ alternativeExerciseId: o.id })),
      }).expect(200);
      await post(`/training/exercises/${(others[3] as Body).id}/archive`, trainerA).expect(200);
      const kept = (await get(`/training/exercises/${x.id}/alternatives`, trainerA).expect(200))
        .body as Body;
      expect(kept.items).toHaveLength(10);
      expect((kept.items as Body[])[3]).toMatchObject({ status: 'archived' });

      // Gelijktijdig: wie het ook wint, de uitkomst is één van de twee lijsten, nooit een mengsel of meer dan 10.
      const listA = others.slice(0, 5).map((o) => ({ alternativeExerciseId: o.id }));
      const listB = others
        .slice(5)
        .filter((o) => o.id !== (others[3] as Body).id)
        .map((o) => ({ alternativeExerciseId: o.id }));
      const res = await Promise.all([
        put(`/training/exercises/${x.id}/alternatives`, trainerA, { items: listA }),
        put(`/training/exercises/${x.id}/alternatives`, trainerA, { items: listB }),
        put(`/training/exercises/${x.id}/alternatives`, trainerA, { items: listA }),
      ]);
      for (const r of res)
        expect([r.status === 200 || r.status === 422, r.status]).toEqual([true, r.status]);
      expect(res.some((r) => r.status === 200)).toBe(true);
      const final = (
        (await get(`/training/exercises/${x.id}/alternatives`, trainerA).expect(200)).body as Body
      ).items as Body[];
      const finalIds = final.map((i) => i.alternativeExerciseId as string);
      expect(finalIds.length).toBeLessThanOrEqual(10);
      expect(new Set(finalIds).size).toBe(finalIds.length);
      const expectA = listA.map((i) => i.alternativeExerciseId);
      const expectB = listB.map((i) => i.alternativeExerciseId);
      expect([JSON.stringify(expectA), JSON.stringify(expectB)]).toContain(
        JSON.stringify(finalIds),
      );
    });

    it('gelijktijdig archiveren van de oefening en het toevoegen van een alternatief: geen alternatief bij een gearchiveerde oefening ontstaat onopgemerkt', async () => {
      const x = await newExercise(trainerA);
      const y = await newExercise(trainerA);
      const res = await Promise.all([
        post(`/training/exercises/${x.id}/archive`, trainerA),
        put(`/training/exercises/${x.id}/alternatives`, trainerA, {
          items: [{ alternativeExerciseId: y.id }],
        }),
      ]);
      for (const r of res) expect([200, 409]).toContain(r.status);
      const detail = (await get(`/training/exercises/${x.id}`, trainerA).expect(200)).body as Body;
      expect(detail.status).toBe('archived');
      // Is de PUT gelukt, dan was dat vóór het archiveren; anders is het 409 en is er niets vastgelegd.
      expect(detail.alternatives).toHaveLength(res[1]?.status === 200 ? 1 : 0);
    });
  });

  describe('media (TR-13, D-140)', () => {
    it('afbeelding: registreren, uploaden, scannen en `available`; downloaden alleen via de Training-route', async () => {
      const ex = await newExercise(trainerA);
      const reg = await uploadMedia(trainerA, ex.id as string, pngBytes(8, 8), {
        caption: '  Startpositie ',
      });
      expect(reg.media).toMatchObject({
        kind: 'image',
        caption: 'Startpositie',
        position: 0,
        contentType: 'image/png',
        status: 'pending_upload',
      });
      const m = await settledMedia(trainerA, ex.id as string, reg.media.id as string);
      expect(m).toMatchObject({ status: 'available', kind: 'image', contentType: 'image/png' });
      expect(
        ((await get(`/training/exercises/${ex.id}`, trainerA).expect(200)).body as Body).mediaCount,
      ).toBe(1);

      const dl = await post(
        `/training/exercises/${ex.id}/media/${reg.media.id}/download-url`,
        trainerA,
      ).expect(200);
      const fetched = await fetch(dl.body.url as string);
      expect(fetched.status).toBe(200);
      expect(Buffer.from(await fetched.arrayBuffer()).equals(pngBytes(8, 8))).toBe(true);
      const logged = await auditActions(a.id, 'training.exercise_media.downloaded');
      expect(logged.at(-1)?.target_id).toBe(ex.id);
      expect(JSON.stringify(logged.at(-1)?.metadata)).not.toContain('http');

      // Niet bereikbaar via de algemene Files-endpoints (alleen purpose `document`).
      const fileId = (reg.upload as Body).fileId ?? undefined;
      const rows = await queryAs<{ id: string }>(
        env,
        a.id,
        `SELECT file_id AS id FROM exercise_media WHERE id = $1`,
        [reg.media.id],
      );
      const dbFileId = (fileId as string | undefined) ?? rows[0]?.id;
      // De trainer heeft geen Files-rechten (403); met rechten zou het 404 zijn (alleen purpose `document`).
      expect([403, 404]).toContain((await get(`/files/${dbFileId as string}`, trainerA)).status);
      expect([403, 404]).toContain(
        (await post(`/files/${dbFileId as string}/download-url`, trainerA)).status,
      );
      expect((await get(`/files/${dbFileId as string}`, a.owner)).status).toBe(404);
      expect((await post(`/files/${dbFileId as string}/download-url`, a.owner)).status).toBe(404);
      await post('/files/uploads', a.owner, {
        purpose: 'exercise_media',
        filename: 'x.png',
        contentType: 'image/png',
        sizeBytes: 10,
      }).expect(422);
    });

    it('video (MP4): wordt herkend en `available`; positie loopt op; PATCH wijzigt onderschrift en positie; DELETE ruimt op', async () => {
      const ex = await newExercise(trainerA);
      const img = await uploadMedia(trainerA, ex.id as string, pngBytes(4, 4));
      const vid = await uploadMedia(
        trainerA,
        ex.id as string,
        mp4Bytes(),
        {},
        'video/mp4',
        'clip.mp4',
      );
      expect(vid.media).toMatchObject({ kind: 'video', position: 1 });
      expect(await settledMedia(trainerA, ex.id as string, vid.media.id as string)).toMatchObject({
        status: 'available',
        kind: 'video',
        contentType: 'video/mp4',
      });
      await settledMedia(trainerA, ex.id as string, img.media.id as string);
      const upd = await patch(`/training/exercises/${ex.id}/media/${vid.media.id}`, trainerA, {
        caption: 'Hele beweging',
        position: 0,
      }).expect(200);
      expect(upd.body).toMatchObject({ caption: 'Hele beweging', position: 0, kind: 'video' });
      const detail = (await get(`/training/exercises/${ex.id}`, trainerA).expect(200)).body as Body;
      // Beide staan nu op positie 0: de volgorde is (positie, id), dus de id's bepalen de rest.
      const mediaIds = (detail.media as Body[]).map((x) => x.id as string);
      expect(mediaIds).toEqual([vid.media.id, img.media.id].sort() as string[]);
      await patch(`/training/exercises/${ex.id}/media/${vid.media.id}`, trainerA, {}).expect(422);
      await patch(`/training/exercises/${ex.id}/media/${vid.media.id}`, trainerA, {
        caption: 'x'.repeat(201),
      }).expect(422);
      await patch(`/training/exercises/${ex.id}/media/${vid.media.id}`, trainerA, {
        position: -1,
      }).expect(400);

      await del(`/training/exercises/${ex.id}/media/${img.media.id}`, trainerA).expect(204);
      await del(`/training/exercises/${ex.id}/media/${img.media.id}`, trainerA).expect(404);
      expect(
        ((await get(`/training/exercises/${ex.id}`, trainerA).expect(200)).body as Body).mediaCount,
      ).toBe(1);
      const files = await queryAs<{ status: string }>(
        env,
        a.id,
        `SELECT f.status FROM file_assets f WHERE f.purpose = 'exercise_media' AND f.owner_ref = $1 ORDER BY f.created_at`,
        [ex.id],
      );
      expect(files.map((f) => f.status)).toContain('deleted');
      expect(
        (await auditActions(a.id, 'training.exercise_media.removed')).some(
          (r) => r.target_id === ex.id,
        ),
      ).toBe(true);
    });

    it('weigert verkeerd type, te grote afbeelding en een leugen over het type; EICAR wordt `rejected`', async () => {
      const ex = await newExercise(trainerA);
      const reg = (body: Body) => post(`/training/exercises/${ex.id}/media`, trainerA, body);
      const wrong = await reg({ filename: 'a.pdf', contentType: 'application/pdf', sizeBytes: 10 });
      expect([wrong.status, wrong.body.code]).toEqual([422, 'file_type_not_allowed']);
      const big = await reg({ filename: 'a.png', contentType: 'image/png', sizeBytes: 11 * MIB });
      expect([big.status, big.body.code]).toEqual([422, 'file_too_large']);
      const bigVideo = await reg({
        filename: 'a.mp4',
        contentType: 'video/mp4',
        sizeBytes: 101 * MIB,
      });
      expect([bigVideo.status, bigVideo.body.code]).toEqual([422, 'file_too_large']);
      await reg({ filename: 'a.png', contentType: 'image/png', sizeBytes: 0 }).expect(400);
      expect(
        ((await get(`/training/exercises/${ex.id}`, trainerA).expect(200)).body as Body).mediaCount,
      ).toBe(0);

      // Een PDF die zich als PNG voordoet: de worker bepaalt het type uit de bytes.
      const liar = await uploadMedia(trainerA, ex.id as string, pdfBytes());
      expect((await settledMedia(trainerA, ex.id as string, liar.media.id as string)).status).toBe(
        'rejected',
      );
      const virus = await uploadMedia(trainerA, ex.id as string, EICAR);
      const rejected = await settledMedia(trainerA, ex.id as string, virus.media.id as string);
      expect(rejected.status).toBe('rejected');
      expect(JSON.stringify(rejected)).not.toMatch(/eicar/i);
      const dl = await post(
        `/training/exercises/${ex.id}/media/${virus.media.id}/download-url`,
        trainerA,
      );
      expect([dl.status, dl.body.code]).toEqual([409, 'file_not_available']);
    });

    it('download-url voor een nog niet beschikbaar bestand is 409 file_not_available', async () => {
      const ex = await newExercise(trainerA);
      const reg = (
        await post(`/training/exercises/${ex.id}/media`, trainerA, {
          filename: 'a.png',
          contentType: 'image/png',
          sizeBytes: pngBytes(2, 2).length,
        }).expect(201)
      ).body as Body;
      const dl = await post(
        `/training/exercises/${ex.id}/media/${reg.media.id}/download-url`,
        trainerA,
      );
      expect([dl.status, dl.body.code]).toEqual([409, 'file_not_available']);
    });

    it('idempotent registreren: dezelfde media-id, telkens een verse geldige upload-URL; de URL staat niet in idempotency_keys', async () => {
      const ex = await newExercise(trainerA);
      const key = randomUUID();
      const send = () =>
        http(app)
          .post(`${API}/training/exercises/${ex.id}/media`)
          .set(bearer(trainerA.accessToken))
          .set('Idempotency-Key', key)
          .send({ filename: 'i.png', contentType: 'image/png', sizeBytes: 100 });
      const r1 = await send().expect(201);
      const r2 = await send().expect(201);
      expect(r2.body.media.id).toBe(r1.body.media.id);
      for (const r of [r1, r2]) {
        expect(r.body.upload.url).toMatch(/^https?:\/\//u);
        expect(new Date(r.body.upload.expiresAt as string).getTime()).toBeGreaterThan(Date.now());
      }
      const stored = await queryAs<{ response: string | null }>(
        env,
        a.id,
        `SELECT response::text AS response FROM idempotency_keys WHERE response IS NOT NULL`,
      );
      expect(stored.length).toBeGreaterThan(0);
      for (const row of stored) {
        expect(row.response ?? '').not.toContain(r1.body.upload.url as string);
        expect(row.response ?? '').not.toContain('Signature');
      }
      expect(
        ((await get(`/training/exercises/${ex.id}`, trainerA).expect(200)).body as Body).mediaCount,
      ).toBe(1);
    });

    it('PATCH media: position buiten 0 tot 9, null of een gigantisch getal is 422/400, nooit 500', async () => {
      const ex = await newExercise(trainerA);
      const m = await post(`/training/exercises/${ex.id}/media`, trainerA, {
        filename: 'p.png',
        contentType: 'image/png',
        sizeBytes: 100,
      }).expect(201);
      const path = `/training/exercises/${ex.id}/media/${m.body.media.id}`;
      for (const body of [{ position: null }, { position: 3_000_000_000 }, { position: 10 }]) {
        const res = await patch(path, trainerA, body);
        expect([JSON.stringify(body), res.status, res.body.code]).toEqual([
          JSON.stringify(body),
          422,
          'validation_failed',
        ]);
      }
      await patch(path, trainerA, { position: 1.5 }).expect(400);
      expect(
        (await patch(path, trainerA, { caption: null, position: 9 }).expect(200)).body.position,
      ).toBe(9);
    });

    it('hoogstens 10 media per oefening (422 media_limit_reached), ook gelijktijdig; een Idempotency-Key maakt één regel', async () => {
      const ex = await newExercise(trainerA);
      const key = randomUUID();
      const send = () =>
        http(app)
          .post(`${API}/training/exercises/${ex.id}/media`)
          .set(bearer(trainerA.accessToken))
          .set('Idempotency-Key', key)
          .send({ filename: 'a.png', contentType: 'image/png', sizeBytes: 100 });
      const r1 = await send().expect(201);
      const r2 = await send().expect(201);
      expect(r2.body.media.id).toBe(r1.body.media.id);
      const body = { filename: 'b.png', contentType: 'image/png', sizeBytes: 100 };
      const results = await Promise.all(
        Array.from({ length: 12 }, () =>
          post(`/training/exercises/${ex.id}/media`, trainerA, body),
        ),
      );
      const created = results.filter((r) => r.status === 201).length;
      expect(created).toBe(9);
      for (const r of results.filter((x) => x.status !== 201)) {
        expect([r.status, r.body.code]).toEqual([422, 'media_limit_reached']);
      }
      expect(
        ((await get(`/training/exercises/${ex.id}`, trainerA).expect(200)).body as Body).mediaCount,
      ).toBe(10);
      const over = await post(`/training/exercises/${ex.id}/media`, trainerA, body);
      expect([over.status, over.body.code]).toEqual([422, 'media_limit_reached']);
    });
  });

  describe('isolatie tussen ondernemingen (TR-15)', () => {
    it('onderneming B ziet en wijzigt niets van A, ook niet met een gemanipuleerde identifier: overal 404', async () => {
      const ex = await newExercise(trainerA, { muscleGroups: [{ muscleGroup: 'chest' }] });
      const own = await newExercise(trainerB);
      const media = await uploadMedia(trainerA, ex.id as string, pngBytes(3, 3));
      const mid = media.media.id as string;
      const ownMedia = await uploadMedia(trainerB, own.id as string, pngBytes(3, 3));
      const attempts: [string, string, Body | undefined][] = [
        ['get', `/training/exercises/${ex.id}`, undefined],
        ['patch', `/training/exercises/${ex.id}`, { name: 'gekaapt' }],
        ['post', `/training/exercises/${ex.id}/archive`, undefined],
        ['post', `/training/exercises/${ex.id}/restore`, undefined],
        ['get', `/training/exercises/${ex.id}/alternatives`, undefined],
        ['put', `/training/exercises/${ex.id}/alternatives`, { items: [] }],
        [
          'post',
          `/training/exercises/${ex.id}/media`,
          { filename: 'a.png', contentType: 'image/png', sizeBytes: 10 },
        ],
        ['post', `/training/exercises/${ex.id}/media/${mid}/complete`, undefined],
        ['patch', `/training/exercises/${ex.id}/media/${mid}`, { caption: 'x' }],
        ['delete', `/training/exercises/${ex.id}/media/${mid}`, undefined],
        ['post', `/training/exercises/${ex.id}/media/${mid}/download-url`, undefined],
        // Eigen oefening, mediaregel van A.
        ['post', `/training/exercises/${own.id}/media/${mid}/download-url`, undefined],
        ['patch', `/training/exercises/${own.id}/media/${mid}`, { caption: 'x' }],
        ['delete', `/training/exercises/${own.id}/media/${mid}`, undefined],
        // Eigen mediaregel onder andermans oefening.
        ['post', `/training/exercises/${ex.id}/media/${ownMedia.media.id}/download-url`, undefined],
      ];
      for (const [method, path, body] of attempts) {
        const req =
          method === 'get'
            ? get(path, trainerB)
            : method === 'delete'
              ? del(path, trainerB)
              : method === 'put'
                ? put(path, trainerB, body ?? {})
                : method === 'patch'
                  ? patch(path, trainerB, body ?? {})
                  : post(path, trainerB, body);
        const res = await req;
        expect([method, path, res.status]).toEqual([method, path, 404]);
      }
      // Een alternatief van A binnen B is hetzelfde antwoord als een onbekend alternatief.
      const mine = await put(`/training/exercises/${own.id}/alternatives`, trainerB, {
        items: [{ alternativeExerciseId: ex.id }],
      });
      expect([mine.status, mine.body.code]).toEqual([422, 'invalid_alternative']);
      // Niets is gewijzigd en B's lijst bevat niets van A.
      const intact = (await get(`/training/exercises/${ex.id}`, trainerA).expect(200)).body as Body;
      expect(intact).toMatchObject({ status: 'active', mediaCount: 1 });
      expect(intact.name).toBe(ex.name);
      const listB = (await get('/training/exercises?status=all&limit=100', trainerB).expect(200))
        .body as Body;
      expect((listB.items as Body[]).some((i) => i.id === ex.id)).toBe(false);
      // Op databaseniveau: zonder tenantcontext of met een vreemde context nul rijen.
      expect(await queryAs(env, b.id, 'SELECT 1 FROM exercises WHERE id = $1', [ex.id])).toEqual(
        [],
      );
      expect(await queryAs(env, b.id, 'SELECT 1 FROM exercise_media WHERE id = $1', [mid])).toEqual(
        [],
      );
    });
  });

  describe('autorisatie en module (TR-16)', () => {
    const routes = (
      id: string,
      mid: string,
    ): [string, string, Body | undefined, 'read' | 'write'][] => [
      ['get', '/training/classification', undefined, 'read'],
      ['get', '/training/exercises', undefined, 'read'],
      ['post', '/training/exercises', { name: 'x' }, 'write'],
      ['get', `/training/exercises/${id}`, undefined, 'read'],
      ['patch', `/training/exercises/${id}`, { name: 'x' }, 'write'],
      ['post', `/training/exercises/${id}/archive`, undefined, 'write'],
      ['post', `/training/exercises/${id}/restore`, undefined, 'write'],
      ['get', `/training/exercises/${id}/alternatives`, undefined, 'read'],
      ['put', `/training/exercises/${id}/alternatives`, { items: [] }, 'write'],
      [
        'post',
        `/training/exercises/${id}/media`,
        { filename: 'a.png', contentType: 'image/png', sizeBytes: 10 },
        'write',
      ],
      ['post', `/training/exercises/${id}/media/${mid}/complete`, undefined, 'write'],
      ['patch', `/training/exercises/${id}/media/${mid}`, { caption: 'x' }, 'write'],
      ['delete', `/training/exercises/${id}/media/${mid}`, undefined, 'write'],
      ['post', `/training/exercises/${id}/media/${mid}/download-url`, undefined, 'read'],
    ];
    const call = (method: string, path: string, who: Account, body: Body | undefined) =>
      method === 'get'
        ? get(path, who)
        : method === 'delete'
          ? del(path, who)
          : method === 'put'
            ? put(path, who, body ?? {})
            : method === 'patch'
              ? patch(path, who, body ?? {})
              : post(path, who, body);

    it('zonder sessie is elke route 401', async () => {
      const id = randomUUID();
      for (const [method, path, body] of routes(id, id)) {
        const req = http(app)[method as 'get'](`${API}${path}`);
        const res = await (body ? req.send(body) : req);
        expect([method, path, res.status]).toEqual([method, path, 401]);
      }
    });

    it('een klantaccount krijgt 403 op elke route (ook met een bestaande oefening)', async () => {
      const ex = await newExercise(trainerA);
      for (const [method, path, body] of routes(ex.id as string, randomUUID())) {
        const res = await call(method, path, c1.account, body);
        expect([method, path, res.status]).toEqual([method, path, 403]);
      }
    });

    it('met alleen `read` werken de leesroutes en zijn alle schrijfroutes 403', async () => {
      const ex = await newExercise(trainerA);
      // `readOnly` hoort bij een andere onderneming: eerst een eigen oefening via een eigenaar maken.
      const own = (
        await post('/training/exercises', ro.owner, { name: uniqueName('Ro') }).expect(201)
      ).body as Body;
      await get('/training/classification', readOnly).expect(200);
      await get('/training/exercises', readOnly).expect(200);
      await get(`/training/exercises/${own.id}`, readOnly).expect(200);
      await get(`/training/exercises/${own.id}/alternatives`, readOnly).expect(200);
      for (const [method, path, body, need] of routes(own.id as string, randomUUID())) {
        if (need !== 'write') continue;
        const res = await call(method, path, readOnly, body);
        expect([method, path, res.status]).toEqual([method, path, 403]);
      }
      expect(ex.id).toBeTruthy();
    });

    it('is de module `training` uitgeschakeld, dan is elke route 403 module_disabled, ook voor de eigenaar; weer aan herstelt', async () => {
      const ex = await newExercise(trainerA);
      await put('/tenant/modules/training', a.owner, { enabled: false }).expect(200);
      try {
        for (const who of [trainerA, a.owner, c1.account]) {
          for (const [method, path, body] of routes(ex.id as string, randomUUID())) {
            const res = await call(method, path, who, body);
            expect([method, path, res.status, res.body.code]).toEqual([
              method,
              path,
              403,
              'module_disabled',
            ]);
          }
        }
      } finally {
        await put('/tenant/modules/training', a.owner, { enabled: true }).expect(200);
      }
      await get(`/training/exercises/${ex.id}`, trainerA).expect(200);
    });

    it('de eigenaar en de trainer hebben beide rechten; de klant geen van beide', async () => {
      for (const who of [a.owner, trainerA]) {
        const perms = (await get('/tenant/access', who).expect(200)).body.permissions as string[];
        expect(perms).toEqual(
          expect.arrayContaining(['training.exercises.read', 'training.exercises.write']),
        );
      }
      const client = (await get('/tenant/access', c1.account).expect(200)).body
        .permissions as string[];
      expect(client.filter((p) => p.startsWith('training.'))).toEqual([]);
    });
  });
});
