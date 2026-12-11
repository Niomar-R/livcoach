import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAppDatabase, createPlatformDatabase } from '../../src/index.js';
import type { AppDatabase, PlatformDatabase } from '../../src/index.js';
import { migrateDown } from '../../scripts/migrate-down.js';
import {
  createScratchDatabase,
  runMigrateDeploy,
  uniqueSuffix,
  type ScratchDatabase,
} from './helpers.js';

const TABLES = [
  'exercises',
  'exercise_muscle_groups',
  'exercise_equipment',
  'exercise_alternatives',
  'exercise_media',
];
const MIGRATION = '20261210120000_exercises';

// Echte PostgreSQL, als livcoach_app (nooit als eigenaar voor de beweringen, behalve het aanmaken van een
// platformrij). DATABASE_DESIGN.md §19.
describe('Oefeningendatabase: isolatie, gemengd gedrag, grants, triggers en rollback op databaseniveau (P3.1)', () => {
  let scratch: ScratchDatabase;
  let app: AppDatabase;
  let platform: PlatformDatabase;
  let appRaw: pg.Pool;
  let ownerRaw: pg.Pool;
  let a: string;
  let b: string;
  let userA: string;
  let userB: string;

  async function withPool<T extends pg.QueryResultRow = pg.QueryResultRow>(
    pool: pg.Pool,
    tenantId: string | null,
    sql: string,
    params: unknown[] = [],
  ): Promise<T[]> {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      if (tenantId) await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
      const { rows } = await c.query<T>(sql, params);
      await c.query('COMMIT');
      return rows;
    } catch (error) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      c.release();
    }
  }
  const asApp = <T extends pg.QueryResultRow = pg.QueryResultRow>(
    tenantId: string | null,
    sql: string,
    params: unknown[] = [],
  ) => withPool<T>(appRaw, tenantId, sql, params);

  const exercise = async (tenantId: string, userId: string, name: string, status = 'active') =>
    (
      await asApp<{ id: string }>(
        tenantId,
        `INSERT INTO exercises (id, tenant_id, name, status, created_by) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [randomUUID(), tenantId, name, status, userId],
      )
    )[0]?.id as string;
  const alt = (tenantId: string, userId: string, ex: string, other: string, position = 0) =>
    asApp(
      tenantId,
      `INSERT INTO exercise_alternatives (id, tenant_id, exercise_id, alternative_exercise_id, position, created_by)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [randomUUID(), tenantId, ex, other, position, userId],
    );
  const mediaFile = async (
    tenantId: string,
    userId: string,
    ownerRef: string | null,
    mime = 'image/png',
    purpose = 'exercise_media',
    ownerModule = 'training',
  ) => {
    const id = randomUUID();
    await asApp(
      tenantId,
      `INSERT INTO file_assets (id, tenant_id, purpose, owner_module, owner_ref, storage_key, mime_type, size_bytes, uploaded_by_type, uploaded_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 1, 'user', $8)`,
      [
        id,
        tenantId,
        purpose,
        ownerModule,
        ownerRef,
        `tenants/${tenantId}/files/${id}`,
        mime,
        userId,
      ],
    );
    return id;
  };
  const media = (
    tenantId: string,
    userId: string,
    ex: string,
    fileId: string,
    kind = 'image',
    position = 0,
  ) =>
    asApp(
      tenantId,
      `INSERT INTO exercise_media (id, tenant_id, exercise_id, file_id, kind, position, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [randomUUID(), tenantId, ex, fileId, kind, position, userId],
    );
  /**
   * De eigenaarsrol valt zelf onder FORCE ROW LEVEL SECURITY en heeft geen policy op deze tabellen; voor een
   * platformrij, een opruimactie of een telling zet de test FORCE tijdelijk uit, binnen één transactie.
   */
  const asOwner = async <T extends pg.QueryResultRow = pg.QueryResultRow>(
    pool: pg.Pool,
    sql: string,
    params: unknown[] = [],
    table = 'exercises',
  ): Promise<T[]> => {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await c.query(`ALTER TABLE ${table} NO FORCE ROW LEVEL SECURITY`);
      const { rows } = await c.query<T>(sql, params);
      await c.query(`ALTER TABLE ${table} FORCE ROW LEVEL SECURITY`);
      await c.query('COMMIT');
      return rows;
    } catch (error) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      c.release();
    }
  };
  /** Een platformrij kan alleen de eigenaarsrol maken (geen enkele andere rol heeft een grant of policy). */
  const platformExercise = async (name: string) => {
    const id = randomUUID();
    await asOwner(
      ownerRaw,
      `INSERT INTO exercises (id, tenant_id, name, status) VALUES ($1, NULL, $2, 'active')`,
      [id, name],
    );
    return id;
  };

  beforeAll(async () => {
    scratch = await createScratchDatabase();
    app = createAppDatabase(scratch.urls.app);
    platform = createPlatformDatabase(scratch.urls.platform);
    appRaw = new pg.Pool({ connectionString: scratch.urls.app, max: 6 });
    ownerRaw = new pg.Pool({ connectionString: scratch.urls.migrate, max: 2 });
    const s = uniqueSuffix();
    const make = (label: string) =>
      platform.transaction(async (tx) => {
        const t = await tx.tenant.create({
          data: {
            name: `T ${label}`,
            slug: `${label}-${s}`,
            loginCode: `${label.toUpperCase()}${s}`,
            status: 'active',
          },
        });
        await platform.createSystemRolesIn(tx, t.id);
        return t.id;
      });
    a = await make('ta');
    b = await make('tb');
    const user = (tenantId: string, email: string) =>
      app
        .withTenant(tenantId, (tx) =>
          tx.user.create({ data: { tenantId, email, emailNormalized: email, passwordHash: 'x' } }),
        )
        .then((u) => u.id);
    userA = await user(a, 'u1@example.com');
    userB = await user(b, 'ub@example.com');
  });

  afterAll(async () => {
    await appRaw?.end();
    await ownerRaw?.end();
    await app?.disconnect();
    await platform?.disconnect();
    await scratch?.drop();
  });

  describe('tenantisolatie en RLS', () => {
    it('elke tabel heeft RLS, FORCE, UNIQUE (tenant_id, id) en per-werkwoord-policies; zonder context nul rijen', async () => {
      const { rows } = await ownerRaw.query(
        `SELECT c.relname, c.relrowsecurity AS rls, c.relforcerowsecurity AS forced,
                (SELECT array_agg(p.polname::text ORDER BY p.polname) FROM pg_policy p WHERE p.polrelid = c.oid) AS policies,
                EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.oid AND i.indisunique
                        AND pg_get_indexdef(i.indexrelid) LIKE '%(tenant_id, id)') AS uq
         FROM pg_class c WHERE c.relname = ANY($1) AND c.relkind = 'r' ORDER BY 1`,
        [TABLES],
      );
      expect(rows).toHaveLength(5);
      for (const r of rows) {
        const expected =
          r.relname === 'exercises'
            ? ['tenant_insert', 'tenant_select', 'tenant_update']
            : ['tenant_delete', 'tenant_insert', 'tenant_select', 'tenant_update'];
        expect([r.relname, r.rls, r.forced, r.uq, r.policies]).toEqual([
          r.relname,
          true,
          true,
          true,
          expected,
        ]);
      }
      for (const t of TABLES) {
        const { rows: n } = await appRaw.query(`SELECT count(*)::int AS n FROM ${t}`);
        expect(n[0].n, t).toBe(0);
      }
    });

    it('A ziet en wijzigt niets van B, in alle vijf de tabellen', async () => {
      const exB = await exercise(b, userB, 'Eigen B');
      const exB2 = await exercise(b, userB, 'Eigen B2');
      await asApp(
        b,
        `INSERT INTO exercise_muscle_groups (id, tenant_id, exercise_id, muscle_group) VALUES ($1, $2, $3, 'chest')`,
        [randomUUID(), b, exB],
      );
      await asApp(
        b,
        `INSERT INTO exercise_equipment (id, tenant_id, exercise_id, equipment) VALUES ($1, $2, $3, 'barbell')`,
        [randomUUID(), b, exB],
      );
      await alt(b, userB, exB, exB2);
      await media(b, userB, exB, await mediaFile(b, userB, exB));
      for (const t of TABLES) {
        expect(await asApp(a, `SELECT id FROM ${t}`), t).toHaveLength(0);
        expect((await asApp(b, `SELECT id FROM ${t}`)).length, t).toBeGreaterThan(0);
      }
      expect(
        await asApp(a, `UPDATE exercises SET name = 'gekaapt' WHERE id = $1 RETURNING id`, [exB]),
      ).toHaveLength(0);
      expect(
        await asApp(a, `UPDATE exercise_muscle_groups SET role = 'secondary' RETURNING id`),
      ).toHaveLength(0);
      expect(await asApp(a, `DELETE FROM exercise_equipment RETURNING id`)).toHaveLength(0);
      expect(await asApp(a, `DELETE FROM exercise_alternatives RETURNING id`)).toHaveLength(0);
      expect(await asApp(a, `DELETE FROM exercise_media RETURNING id`)).toHaveLength(0);
    });

    it('INSERT met de tenant_id van een ander of met een lege tenant_id wordt geweigerd', async () => {
      await expect(
        asApp(
          a,
          `INSERT INTO exercises (id, tenant_id, name, created_by) VALUES ($1, $2, 'x', $3)`,
          [randomUUID(), b, userB],
        ),
      ).rejects.toThrow(/row-level security/i);
      await expect(
        asApp(a, `INSERT INTO exercises (id, tenant_id, name) VALUES ($1, NULL, 'platform')`, [
          randomUUID(),
        ]),
      ).rejects.toThrow(/row-level security/i);
    });

    it('zonder tenantcontext geeft ook een met de eigenaarsrol gemaakte platformrij geen rijen (faalt dicht)', async () => {
      const p = await platformExercise('Zonder context');
      expect(await asApp(null, `SELECT id FROM exercises WHERE id = $1`, [p])).toHaveLength(0);
      expect(await asApp(a, `SELECT id FROM exercises WHERE id = $1`, [p])).toHaveLength(1);
    });
  });

  describe('gemengd gedrag: een platformrij', () => {
    it('is leesbaar voor elke onderneming, maar niet te wijzigen, archiveren of verwijderen', async () => {
      const p = await platformExercise('Platform squat');
      for (const t of [a, b]) {
        expect(await asApp(t, `SELECT id FROM exercises WHERE id = $1`, [p])).toHaveLength(1);
        expect(
          await asApp(t, `UPDATE exercises SET name = 'x' WHERE id = $1 RETURNING id`, [p]),
        ).toHaveLength(0);
        expect(
          await asApp(t, `UPDATE exercises SET status = 'archived' WHERE id = $1 RETURNING id`, [
            p,
          ]),
        ).toHaveLength(0);
      }
      const rows = await asOwner(ownerRaw, `SELECT name, status FROM exercises WHERE id = $1`, [p]);
      expect(rows[0]).toEqual({ name: 'Platform squat', status: 'active' });
      await expect(asApp(a, `DELETE FROM exercises WHERE id = $1`, [p])).rejects.toThrow(
        /permission denied/i,
      );
    });

    it('een kindrij bij een platformrij is door de app-rol niet aan te maken, ook niet met een tenant_id', async () => {
      const p = await platformExercise('Platform bank');
      await expect(
        asApp(
          a,
          `INSERT INTO exercise_muscle_groups (id, tenant_id, exercise_id, muscle_group) VALUES ($1, NULL, $2, 'chest')`,
          [randomUUID(), p],
        ),
      ).rejects.toThrow(/row-level security|niet gevonden/i);
      await expect(
        asApp(
          a,
          `INSERT INTO exercise_muscle_groups (id, tenant_id, exercise_id, muscle_group) VALUES ($1, $2, $3, 'chest')`,
          [randomUUID(), a, p],
        ),
      ).rejects.toThrow(/tenant_mismatch|niet gevonden/);
    });

    it('een platformrij is geen alternatief voor een eigen oefening en andersom (D-065: eigen kopie)', async () => {
      const p = await platformExercise('Platform alt');
      const mine = await exercise(a, userA, 'Eigen met platformalt');
      const mine2 = await exercise(a, userA, 'Eigen met platformalt 2');
      await expect(alt(a, userA, mine, p)).rejects.toThrow(/tenant_mismatch|invalid_alternative/);
      await expect(alt(a, userA, p, mine2)).rejects.toThrow(
        /tenant_mismatch|niet gevonden|row-level security|foreign key/i,
      );
    });

    it('de naam van een platformrij is uniek onder de actieve platformrijen en botst niet met een onderneming', async () => {
      await platformExercise('Dubbel platform');
      await expect(platformExercise('DUBBEL  platform')).rejects.toThrow(
        /exercises_active_name_platform_key/,
      );
      await exercise(a, userA, 'Dubbel platform');
    });
  });

  describe('naam, archivering en onveranderlijke velden', () => {
    it('de database zet name_normalized; uniek per onderneming, hoofdletterongevoelig, niet over ondernemingen', async () => {
      const id = await exercise(a, userA, '  Bench   PRESS ');
      const [row] = await asApp(a, `SELECT name_normalized FROM exercises WHERE id = $1`, [id]);
      expect(row?.name_normalized).toBe('bench press');
      await expect(exercise(a, userA, 'bench press')).rejects.toThrow(
        /exercises_active_name_tenant_key/,
      );
      await expect(exercise(a, userA, 'BENCH\tPress')).rejects.toThrow(
        /exercises_active_name_tenant_key/,
      );
      await exercise(b, userB, 'Bench Press');
    });

    it('naam leeg of te lang, status en instructielengte worden gecontroleerd', async () => {
      await expect(exercise(a, userA, '   ')).rejects.toThrow(/exercises_name_check/);
      await expect(exercise(a, userA, 'x'.repeat(121))).rejects.toThrow(/exercises_name_check/);
      await expect(exercise(a, userA, 'Status', 'weg')).rejects.toThrow(/exercises_status_check/);
      await expect(
        asApp(
          a,
          `INSERT INTO exercises (id, tenant_id, name, instructions, created_by) VALUES ($1, $2, 'Lang', $3, $4)`,
          [randomUUID(), a, 'x'.repeat(10001), userA],
        ),
      ).rejects.toThrow(/exercises_instructions_check/);
      await expect(
        asApp(a, `INSERT INTO exercises (id, tenant_id, name) VALUES ($1, $2, 'Zonder maker')`, [
          randomUUID(),
          a,
        ]),
      ).rejects.toThrow(/exercises_created_by_check/);
    });

    it('archiveren zet archived_at (door de trigger), geeft de naam vrij en is terug te zetten', async () => {
      const id = await exercise(a, userA, 'Deadlift');
      const [arch] = await asApp(
        a,
        `UPDATE exercises SET status = 'archived' WHERE id = $1 RETURNING archived_at`,
        [id],
      );
      expect(arch?.archived_at).toBeTruthy();
      // Een gearchiveerde naam komt vrij.
      const again = await exercise(a, userA, 'deadlift');
      // Terugzetten botst nu op de naam; na hernoemen van de actieve kan het wel.
      await expect(
        asApp(a, `UPDATE exercises SET status = 'active' WHERE id = $1`, [id]),
      ).rejects.toThrow(/exercises_active_name_tenant_key/);
      await asApp(a, `UPDATE exercises SET name = 'Deadlift 2' WHERE id = $1`, [again]);
      const [back] = await asApp(
        a,
        `UPDATE exercises SET status = 'active' WHERE id = $1 RETURNING archived_at`,
        [id],
      );
      expect(back?.archived_at).toBeNull();
    });

    it('een gearchiveerde oefening is alleen-lezen voor naam en instructies', async () => {
      const id = await exercise(a, userA, 'Alleen lezen', 'archived');
      await expect(
        asApp(a, `UPDATE exercises SET name = 'anders' WHERE id = $1`, [id]),
      ).rejects.toThrow(/exercise_archived/);
      await expect(
        asApp(a, `UPDATE exercises SET instructions = 'anders' WHERE id = $1`, [id]),
      ).rejects.toThrow(/exercise_archived/);
    });

    it('tenant_id, created_by, id en created_at zijn niet te wijzigen (geen kolomrecht)', async () => {
      const id = await exercise(a, userA, 'Onveranderlijk');
      for (const col of ['tenant_id', 'created_by', 'created_at', 'id']) {
        await expect(
          asApp(a, `UPDATE exercises SET ${col} = ${col} WHERE id = $1`, [id]),
        ).rejects.toThrow(/permission denied/i);
      }
    });
  });

  describe('grants', () => {
    it('livcoach_app heeft geen DELETE op exercises; de kindtabellen wel; UPDATE alleen op de ontworpen kolommen', async () => {
      const q = (priv: string, table: string, role = 'livcoach_app') =>
        ownerRaw
          .query(`SELECT has_table_privilege($1, $2, $3) AS ok`, [role, table, priv])
          .then((r) => r.rows[0].ok as boolean);
      expect(await q('DELETE', 'exercises')).toBe(false);
      for (const t of TABLES.slice(1)) expect(await q('DELETE', t), t).toBe(true);
      for (const t of TABLES) {
        expect(await q('SELECT', t), t).toBe(true);
        expect(await q('INSERT', t), t).toBe(true);
        expect(await q('UPDATE', t), t).toBe(false); // alleen kolomrechten
      }
      const cols = await ownerRaw.query(
        `SELECT table_name, array_agg(column_name::text ORDER BY column_name) AS cols
         FROM information_schema.column_privileges
         WHERE grantee = 'livcoach_app' AND privilege_type = 'UPDATE' AND table_name = ANY($1)
         GROUP BY table_name ORDER BY 1`,
        [TABLES],
      );
      expect(Object.fromEntries(cols.rows.map((r) => [r.table_name, r.cols]))).toEqual({
        exercises: [
          'archived_at',
          'instructions',
          'name',
          'name_normalized',
          'status',
          'updated_at',
        ],
        exercise_muscle_groups: ['role', 'updated_at'],
        exercise_alternatives: ['note', 'position', 'updated_at'],
        exercise_media: ['caption', 'position', 'updated_at'],
      });
    });

    it('platform, worker en readonly hebben geen enkele grant op de vijf tabellen', async () => {
      for (const role of ['livcoach_platform', 'livcoach_worker', 'livcoach_readonly']) {
        for (const t of TABLES) {
          const { rows } = await ownerRaw.query(
            `SELECT has_any_column_privilege($1, $2, 'SELECT, INSERT, UPDATE, REFERENCES') AS ok,
                    has_table_privilege($1, $2, 'DELETE, TRUNCATE') AS del`,
            [role, t],
          );
          expect([role, t, rows[0].ok, rows[0].del]).toEqual([role, t, false, false]);
        }
      }
    });

    it('de app-rol kan niet leegmaken of alles verwijderen', async () => {
      await expect(asApp(a, `TRUNCATE exercises`)).rejects.toThrow(/permission denied/i);
      await expect(asApp(a, `DELETE FROM exercises`)).rejects.toThrow(/permission denied/i);
    });
  });

  describe('kindrijen en triggers', () => {
    it('spiergroep en materiaal: formaat, rol, uniciteit, tenantgelijkheid en onveranderlijke oefening', async () => {
      const ex = await exercise(a, userA, 'Kind test');
      const mg = (code: string, role = 'primary', tenant = a, exId = ex) =>
        asApp(
          tenant,
          `INSERT INTO exercise_muscle_groups (id, tenant_id, exercise_id, muscle_group, role) VALUES ($1, $2, $3, $4, $5)`,
          [randomUUID(), tenant, exId, code, role],
        );
      await mg('quadriceps');
      await expect(mg('quadriceps', 'secondary')).rejects.toThrow(
        /exercise_muscle_groups_exercise_id_muscle_group_key/,
      );
      await expect(mg('Quad')).rejects.toThrow(/exercise_muscle_groups_code_check/);
      await expect(mg('1abc')).rejects.toThrow(/exercise_muscle_groups_code_check/);
      await expect(mg('glutes', 'tertiary')).rejects.toThrow(/exercise_muscle_groups_role_check/);
      // Een oefening van B is voor A niet bruikbaar (RLS), ook niet als kindrij van een eigen rij.
      const exB = await exercise(b, userB, 'Kind test B');
      await expect(mg('glutes', 'primary', a, exB)).rejects.toThrow(
        /violates foreign key|tenant_mismatch|niet gevonden/i,
      );
      const eq = (code: string) =>
        asApp(
          a,
          `INSERT INTO exercise_equipment (id, tenant_id, exercise_id, equipment) VALUES ($1, $2, $3, $4)`,
          [randomUUID(), a, ex, code],
        );
      await eq('barbell');
      await expect(eq('barbell')).rejects.toThrow(/exercise_equipment_exercise_id_equipment_key/);
      await expect(eq('Bar-bell')).rejects.toThrow(/exercise_equipment_code_check/);
      // De oefening van een kindrij is niet te verplaatsen (geen kolomrecht).
      await expect(
        asApp(a, `UPDATE exercise_muscle_groups SET exercise_id = $1`, [ex]),
      ).rejects.toThrow(/permission denied/i);
    });

    it('een gearchiveerde oefening weigert wijzigingen aan alle kindtabellen; terugzetten werkt', async () => {
      const ex = await exercise(a, userA, 'Archief kinderen');
      const other = await exercise(a, userA, 'Archief alt');
      const mgId = randomUUID();
      await asApp(
        a,
        `INSERT INTO exercise_muscle_groups (id, tenant_id, exercise_id, muscle_group) VALUES ($1, $2, $3, 'abs')`,
        [mgId, a, ex],
      );
      await alt(a, userA, ex, other);
      const file = await mediaFile(a, userA, ex);
      await media(a, userA, ex, file);
      await asApp(a, `UPDATE exercises SET status = 'archived' WHERE id = $1`, [ex]);
      await expect(
        asApp(a, `UPDATE exercise_muscle_groups SET role = 'secondary' WHERE id = $1`, [mgId]),
      ).rejects.toThrow(/exercise_archived/);
      await expect(
        asApp(a, `DELETE FROM exercise_muscle_groups WHERE id = $1`, [mgId]),
      ).rejects.toThrow(/exercise_archived/);
      await expect(
        asApp(
          a,
          `INSERT INTO exercise_equipment (id, tenant_id, exercise_id, equipment) VALUES ($1, $2, $3, 'bench')`,
          [randomUUID(), a, ex],
        ),
      ).rejects.toThrow(/exercise_archived/);
      await expect(
        asApp(a, `DELETE FROM exercise_alternatives WHERE exercise_id = $1`, [ex]),
      ).rejects.toThrow(/exercise_archived/);
      await expect(alt(a, userA, ex, await exercise(a, userA, 'Nieuw alt'))).rejects.toThrow(
        /exercise_archived/,
      );
      await expect(
        asApp(a, `UPDATE exercise_media SET caption = 'x' WHERE exercise_id = $1`, [ex]),
      ).rejects.toThrow(/exercise_archived/);
      await expect(
        asApp(a, `DELETE FROM exercise_media WHERE exercise_id = $1`, [ex]),
      ).rejects.toThrow(/exercise_archived/);
      await asApp(a, `UPDATE exercises SET status = 'active' WHERE id = $1`, [ex]);
      await asApp(a, `UPDATE exercise_muscle_groups SET role = 'secondary' WHERE id = $1`, [mgId]);
      await asApp(a, `UPDATE exercise_media SET caption = 'ok' WHERE exercise_id = $1`, [ex]);
    });

    it('alternatieven: geen zelfverwijzing, niet dubbel, binnen de onderneming, actief, positie 0 tot 9', async () => {
      const x = await exercise(a, userA, 'Alt X');
      const y = await exercise(a, userA, 'Alt Y');
      const z = await exercise(a, userA, 'Alt Z', 'archived');
      const exB = await exercise(b, userB, 'Alt B');
      await expect(alt(a, userA, x, x)).rejects.toThrow(/exercise_alternatives_no_self_check/);
      await alt(a, userA, x, y);
      await expect(alt(a, userA, x, y, 1)).rejects.toThrow(
        /exercise_alternatives_exercise_id_alternative_exercise_id_key/,
      );
      // Gericht (D-141): het omgekeerde is een aparte rij.
      await alt(a, userA, y, x);
      await expect(alt(a, userA, x, z, 1)).rejects.toThrow(/invalid_alternative/);
      await expect(alt(a, userA, x, exB, 1)).rejects.toThrow(/invalid_alternative|foreign key/i);
      await expect(alt(a, userA, x, await exercise(a, userA, 'Alt W'), 10)).rejects.toThrow(
        /exercise_alternatives_position_check/,
      );
      await expect(
        asApp(
          a,
          `INSERT INTO exercise_alternatives (id, tenant_id, exercise_id, alternative_exercise_id, note, created_by)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [randomUUID(), a, y, await exercise(a, userA, 'Alt V'), 'n'.repeat(201), userA],
        ),
      ).rejects.toThrow(/exercise_alternatives_note_check/);
    });

    it('de grens van 10 alternatieven geldt, ook bij gelijktijdig toevoegen', async () => {
      const ex = await exercise(a, userA, 'Grens alt');
      const others: string[] = [];
      for (let i = 0; i < 14; i += 1)
        others.push(await exercise(a, userA, `Grens alt kandidaat ${i}`));
      for (let i = 0; i < 9; i += 1) await alt(a, userA, ex, others[i] as string, i);
      const results = await Promise.allSettled(others.slice(9).map((o) => alt(a, userA, ex, o, 9)));
      // Invariant: er komen er nooit meer dan 10; elke afgewezen poging is de grens, of de positie ligt al vast.
      const rows = await asApp<{ n: number }>(
        a,
        `SELECT count(*)::int AS n FROM exercise_alternatives WHERE exercise_id = $1`,
        [ex],
      );
      const n = rows[0]?.n ?? 0;
      expect(n).toBeLessThanOrEqual(10);
      expect(results.filter((r) => r.status === 'fulfilled').length).toBe(n - 9);
      for (const r of results)
        if (r.status === 'rejected') expect(String(r.reason)).toMatch(/alternatives_limit/);
      // Is er nog ruimte (alle gelijktijdige pogingen faalden niet), dan vult een volgende de tiende; daarna is het vol.
      if (n < 10) await alt(a, userA, ex, others[13] as string, 9);
      await expect(
        alt(a, userA, ex, await exercise(a, userA, 'Grens alt extra'), 5),
      ).rejects.toThrow(/alternatives_limit/);
    });

    /**
     * Deterministisch (geen timing): T1 voegt de laatste toegestane rij toe en blijft open; T2 wordt gestart en we
     * wachten via pg_locks tot T2 echt op een lock wacht; pas na COMMIT van T1 loopt T2 door en moet de
     * limietfout krijgen.
     */
    async function lockScenario(
      tenantId: string,
      add: (c: pg.PoolClient, n: number) => Promise<unknown>,
      existing: number,
      limitError: RegExp,
    ) {
      const c1 = await appRaw.connect();
      const c2 = await appRaw.connect();
      try {
        for (const c of [c1, c2]) {
          await c.query('BEGIN');
          await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
        }
        await add(c1, existing); // T1: de laatste toegestane rij, nog niet gecommit
        const pid2 = (await c2.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]
          ?.pid as number;
        const t2 = add(c2, existing + 1).then(
          () => 'ok' as const,
          (e: unknown) => String(e),
        );
        const deadline = Date.now() + 10_000;
        for (;;) {
          // pg_locks is voor elke rol leesbaar (pg_stat_activity toont de wachtstatus van andere rollen niet).
          const { rows } = await ownerRaw.query(
            `SELECT 1 FROM pg_locks WHERE pid = $1 AND NOT granted`,
            [pid2],
          );
          if (rows.length > 0) break;
          if (Date.now() > deadline) throw new Error('T2 wacht niet op een lock');
          await new Promise((r) => setTimeout(r, 20));
        }
        await c1.query('COMMIT');
        const outcome = await t2;
        expect(outcome).toMatch(limitError);
        await c2.query('ROLLBACK');
      } finally {
        await c1.query('ROLLBACK').catch(() => undefined);
        c1.release();
        await c2.query('ROLLBACK').catch(() => undefined);
        c2.release();
      }
    }

    it('lock: een tweede schrijver wacht op de eerste en krijgt daarna alternatives_limit (10e alternatief)', async () => {
      const ex = await exercise(a, userA, 'Lock alt');
      const others: string[] = [];
      for (let i = 0; i < 11; i += 1)
        others.push(await exercise(a, userA, `Lock alt kandidaat ${i}`));
      for (let i = 0; i < 9; i += 1) await alt(a, userA, ex, others[i] as string, i);
      await lockScenario(
        a,
        (c, n) =>
          c.query(
            `INSERT INTO exercise_alternatives (id, tenant_id, exercise_id, alternative_exercise_id, position, created_by)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [randomUUID(), a, ex, others[n] as string, Math.min(n, 9), userA],
          ),
        9,
        /alternatives_limit/,
      );
      const rows = await asApp<{ n: number }>(
        a,
        `SELECT count(*)::int AS n FROM exercise_alternatives WHERE exercise_id = $1`,
        [ex],
      );
      expect(rows[0]?.n).toBe(10);
    });

    it('lock: een tweede schrijver wacht op de eerste en krijgt daarna media_limit (10e mediabestand)', async () => {
      const ex = await exercise(a, userA, 'Lock media');
      for (let i = 0; i < 9; i += 1)
        await media(a, userA, ex, await mediaFile(a, userA, ex), 'image', i);
      const files = [await mediaFile(a, userA, ex), await mediaFile(a, userA, ex)];
      await lockScenario(
        a,
        (c, n) =>
          c.query(
            `INSERT INTO exercise_media (id, tenant_id, exercise_id, file_id, kind, position, created_by)
             VALUES ($1, $2, $3, $4, 'image', $5, $6)`,
            [randomUUID(), a, ex, files[n - 9] as string, n, userA],
          ),
        9,
        /media_limit/,
      );
      const rows = await asApp<{ n: number }>(
        a,
        `SELECT count(*)::int AS n FROM exercise_media WHERE exercise_id = $1`,
        [ex],
      );
      expect(rows[0]?.n).toBe(10);
    });

    it('naam: niet-ASCII hoofdletters worden locale-onafhankelijk verlaagd (Écarté = écarté, D-142)', async () => {
      const id = await exercise(a, userA, '  ÉCARTÉ   Ünïcode ');
      const [row] = await asApp(a, `SELECT name_normalized FROM exercises WHERE id = $1`, [id]);
      expect(row?.name_normalized).toBe('écarté ünïcode');
      await expect(exercise(a, userA, 'écarté ünïcode')).rejects.toThrow(
        /exercises_active_name_tenant_key/,
      );
    });

    it('media: purpose, eigenaar, oefening, soort, grens van 10 en onveranderlijke velden', async () => {
      const ex = await exercise(a, userA, 'Media test');
      const ex2 = await exercise(a, userA, 'Media test 2');
      const good = await mediaFile(a, userA, ex);
      await media(a, userA, ex, good);
      // Een bestand wordt maar één keer gebruikt.
      await expect(media(a, userA, ex, good)).rejects.toThrow(/exercise_media_file_id_key/);
      // Ander doel, andere oefening of ander soort wordt geweigerd.
      const doc = await mediaFile(a, userA, ex, 'application/pdf', 'document', 'files');
      await expect(media(a, userA, ex, doc)).rejects.toThrow(/invalid_media/);
      const other = await mediaFile(a, userA, ex2);
      await expect(media(a, userA, ex, other)).rejects.toThrow(/invalid_media/);
      const png = await mediaFile(a, userA, ex);
      await expect(media(a, userA, ex, png, 'video')).rejects.toThrow(/invalid_media/);
      const mp4 = await mediaFile(a, userA, ex, 'video/mp4');
      await expect(media(a, userA, ex, mp4, 'image')).rejects.toThrow(/invalid_media/);
      await media(a, userA, ex, mp4, 'video', 1);
      await expect(media(a, userA, ex, png, 'bogus')).rejects.toThrow(
        /invalid_media|exercise_media_kind_check/,
      );
      // Bestand van een andere onderneming: niet zichtbaar, dus afgewezen.
      const fileB = await mediaFile(b, userB, ex);
      await expect(media(a, userA, ex, fileB)).rejects.toThrow(/invalid_media|foreign key/i);
      // Onveranderlijk.
      await expect(
        asApp(a, `UPDATE exercise_media SET kind = 'video' WHERE file_id = $1`, [good]),
      ).rejects.toThrow(/permission denied/i);
      await expect(
        asApp(a, `UPDATE exercise_media SET caption = $2, position = 3 WHERE file_id = $1`, [
          good,
          'c'.repeat(201),
        ]),
      ).rejects.toThrow(/exercise_media_caption_check/);
      // Grens van 10 (er staan er al 2).
      for (let i = 2; i < 10; i += 1)
        await media(a, userA, ex, await mediaFile(a, userA, ex), 'image', i);
      await expect(media(a, userA, ex, png)).rejects.toThrow(/media_limit/);
      // De mediaregel mag weg (configuratie); het bestand blijft bij Files.
      expect(
        await asApp(a, `DELETE FROM exercise_media WHERE file_id = $1 RETURNING id`, [good]),
      ).toHaveLength(1);
      await media(a, userA, ex, png);
    });

    it('file_assets: het doel exercise_media hoort bij eigenaarmodule training en een oefening', async () => {
      await expect(
        mediaFile(a, userA, randomUUID(), 'image/png', 'exercise_media', 'crm'),
      ).rejects.toThrow(/file_assets_.*_check/);
      await expect(
        mediaFile(a, userA, randomUUID(), 'image/png', 'document', 'training'),
      ).rejects.toThrow(/file_assets_exercise_media_check|file_assets_.*_check/);
      await expect(mediaFile(a, userA, null)).rejects.toThrow(/file_assets_exercise_media_check/);
    });

    it('de eigenaar kan een oefening wel verwijderen (opruimen in tests); kinderen houden dat tegen (RESTRICT)', async () => {
      const id = await exercise(a, userA, 'Weg');
      await asOwner(ownerRaw, `DELETE FROM exercises WHERE id = $1`, [id]);
      expect(await asApp(a, `SELECT id FROM exercises WHERE id = $1`, [id])).toHaveLength(0);
      const ex = await exercise(a, userA, 'Restrict');
      await asApp(
        a,
        `INSERT INTO exercise_equipment (id, tenant_id, exercise_id, equipment) VALUES ($1, $2, $3, 'bench')`,
        [randomUUID(), a, ex],
      );
      await expect(asOwner(ownerRaw, `DELETE FROM exercises WHERE id = $1`, [ex])).rejects.toThrow(
        /foreign key/i,
      );
    });
  });

  describe('migratie: rollback en opnieuw up', () => {
    it('down faalt dicht zolang exercise_media-bestanden bestaan; daarna slaagt down en up herstelt alles', async () => {
      const db = await createScratchDatabase();
      const own = createAppDatabase(db.urls.app);
      const plat = createPlatformDatabase(db.urls.platform);
      const pool = new pg.Pool({ connectionString: db.urls.app, max: 2 });
      const owner = new pg.Pool({ connectionString: db.urls.migrate, max: 1 });
      const q = async (tenant: string, sql: string, params: unknown[] = []) => {
        const c = await pool.connect();
        try {
          await c.query('BEGIN');
          await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenant]);
          await c.query(sql, params);
          await c.query('COMMIT');
        } catch (e) {
          await c.query('ROLLBACK').catch(() => undefined);
          throw e;
        } finally {
          c.release();
        }
      };
      const applied = async () =>
        (
          await owner.query(`SELECT 1 FROM _prisma_migrations WHERE migration_name = $1`, [
            MIGRATION,
          ])
        ).rowCount === 1;
      try {
        const s = uniqueSuffix();
        const tenant = await plat.transaction(async (tx) => {
          const t = await tx.tenant.create({
            data: { name: 'R', slug: `r-${s}`, loginCode: `R${s}`, status: 'active' },
          });
          await plat.createSystemRolesIn(tx, t.id);
          return t.id;
        });
        const user = await own
          .withTenant(tenant, (tx) =>
            tx.user.create({
              data: {
                tenantId: tenant,
                email: 'r@example.com',
                emailNormalized: 'r@example.com',
                passwordHash: 'x',
              },
            }),
          )
          .then((u) => u.id);
        const ex = randomUUID();
        await q(
          tenant,
          `INSERT INTO exercises (id, tenant_id, name, created_by) VALUES ($1, $2, 'Rollback', $3)`,
          [ex, tenant, user],
        );
        const file = randomUUID();
        const insertFile = (id: string) =>
          q(
            tenant,
            `INSERT INTO file_assets (id, tenant_id, purpose, owner_module, owner_ref, storage_key, mime_type, size_bytes, uploaded_by_type, uploaded_by)
             VALUES ($1, $2, 'exercise_media', 'training', $3, $4, 'image/png', 1, 'user', $5)`,
            [id, tenant, ex, `tenants/${tenant}/files/${id}`, user],
          );
        await insertFile(file);
        // Met een exercise_media-bestand faalt de rollback dicht en blijft alles staan (transactie).
        await expect(migrateDown(db.urls.migrate, 2)).rejects.toThrow(
          /file_assets_(purpose|owner_module)_check/,
        );
        expect(await applied()).toBe(true);
        const still = await asOwner<{ n: number }>(
          owner,
          `SELECT count(*)::int AS n FROM exercises`,
        );
        expect(still[0]?.n).toBe(1);

        // Zonder het bestand (via Files opgeruimd) slaagt de rollback van beide migraties.
        await asOwner(
          owner,
          `DELETE FROM file_assets WHERE purpose = 'exercise_media'`,
          [],
          'file_assets',
        );
        // De rechtenmigratie is bij de mislukte poging al teruggedraaid (elke migratie is een eigen transactie).
        expect(await migrateDown(db.urls.migrate, 1)).toEqual([MIGRATION]);
        expect(await applied()).toBe(false);
        const { rows: gone } = await owner.query(
          `SELECT count(*)::int AS n FROM pg_class WHERE relname = ANY($1) AND relkind = 'r'`,
          [TABLES],
        );
        expect(gone[0].n).toBe(0);
        const { rows: fn } = await owner.query(
          `SELECT count(*)::int AS n FROM pg_proc WHERE proname LIKE 'exercise%guard'`,
        );
        expect(fn[0].n).toBe(0);
        await expect(insertFile(randomUUID())).rejects.toThrow(
          /file_assets_(purpose|owner_module)_check/,
        );

        // Opnieuw up: alles is er weer.
        runMigrateDeploy(db.urls.migrate);
        expect(await applied()).toBe(true);
        const { rows: back } = await owner.query(
          `SELECT count(*)::int AS n FROM pg_class WHERE relname = ANY($1) AND relkind = 'r' AND relforcerowsecurity`,
          [TABLES],
        );
        expect(back[0].n).toBe(5);
        const { rows: perms } = await owner.query(
          `SELECT count(*)::int AS n FROM permissions WHERE code LIKE 'training.exercises.%'`,
        );
        expect(perms[0].n).toBe(2);
      } finally {
        await pool.end();
        await owner.end();
        await own.disconnect();
        await plat.disconnect();
        await db.drop();
      }
    });
  });
});
