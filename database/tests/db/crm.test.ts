import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAppDatabase, createPlatformDatabase } from '../../src/index.js';
import type { AppDatabase, PlatformDatabase } from '../../src/index.js';
import { createScratchDatabase, uniqueSuffix, type ScratchDatabase } from './helpers.js';

export const CRM_TABLES = [
  'clients',
  'client_profiles',
  'client_goals',
  'intake_forms',
  'intake_form_versions',
  'intake_questions',
  'client_intakes',
  'intake_answers',
  'client_notes',
  'client_documents',
  'client_preferences',
  'client_consents',
  'client_status_history',
];

// Echte PostgreSQL, als livcoach_app / livcoach_platform / livcoach_worker (nooit als eigenaar voor de beweringen).
describe('CRM: tenantisolatie, grants, triggers en wisfunctie op databaseniveau (P2.2)', () => {
  let scratch: ScratchDatabase;
  let app: AppDatabase;
  let platform: PlatformDatabase;
  let appRaw: pg.Pool;
  let ownerRaw: pg.Pool;
  let workerRaw: pg.Pool;
  let a: string;
  let b: string;
  let userA: string;
  let clientA: string;
  let clientB: string;

  /** SQL als livcoach_app met tenantcontext (en optioneel een handelende gebruiker). */
  async function asApp<T extends pg.QueryResultRow = pg.QueryResultRow>(
    tenantId: string,
    sql: string,
    params: unknown[] = [],
    actor?: string,
  ): Promise<T[]> {
    const c = await appRaw.connect();
    try {
      await c.query('BEGIN');
      await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
      if (actor) await c.query(`SELECT set_config('app.actor_id', $1, true)`, [actor]);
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

  /** SQL als livcoach_worker met tenantcontext (zoals het verwijderproces van Privacy); zonder tenantId geen context. */
  async function asWorker<T extends pg.QueryResultRow = pg.QueryResultRow>(
    tenantId: string | null,
    sql: string,
    params: unknown[] = [],
  ): Promise<T[]> {
    const c = await workerRaw.connect();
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

  const newClient = (tenantId: string, email: string, actor?: string) =>
    asApp<{ id: string }>(
      tenantId,
      `INSERT INTO clients (id, tenant_id, first_name, last_name, email, email_normalized)
       VALUES ($1, $2, 'F', 'L', $3, lower($3)) RETURNING id`,
      [randomUUID(), tenantId, email],
      actor,
    ).then((r) => (r[0] as { id: string }).id);

  /** Formulier met één vraag; gepubliceerd of concept. */
  async function newVersion(tenantId: string, published: boolean) {
    const formId = randomUUID();
    const versionId = randomUUID();
    await app.withTenant(tenantId, async (tx) => {
      await tx.intakeForm.create({ data: { id: formId, tenantId, name: 'Intake' } });
      await tx.intakeFormVersion.create({
        data: { id: versionId, tenantId, formId, versionNo: 1 },
      });
      await tx.intakeQuestion.create({
        data: {
          tenantId,
          formVersionId: versionId,
          questionKey: 'q1',
          questionText: 'Vraag',
          answerType: 'text',
          position: 0,
        },
      });
      if (published) {
        await tx.intakeFormVersion.update({
          where: { tenantId_id: { tenantId, id: versionId } },
          data: { status: 'published', publishedAt: new Date() },
        });
      }
    });
    return versionId;
  }

  beforeAll(async () => {
    scratch = await createScratchDatabase();
    app = createAppDatabase(scratch.urls.app);
    platform = createPlatformDatabase(scratch.urls.platform);
    appRaw = new pg.Pool({ connectionString: scratch.urls.app, max: 2 });
    ownerRaw = new pg.Pool({ connectionString: scratch.urls.migrate, max: 1 });
    workerRaw = new pg.Pool({ connectionString: scratch.urls.worker, max: 1 });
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
    a = await make('ca');
    b = await make('cb');
    userA = (
      await app.withTenant(a, (tx) =>
        tx.user.create({
          data: {
            tenantId: a,
            email: 'u@example.com',
            emailNormalized: 'u@example.com',
            passwordHash: 'x',
          },
        }),
      )
    ).id;
    clientA = await newClient(a, 'a1@example.com');
    clientB = await newClient(b, 'b1@example.com');
  });

  afterAll(async () => {
    await appRaw?.end();
    await ownerRaw?.end();
    await workerRaw?.end();
    await app?.disconnect();
    await platform?.disconnect();
    await scratch?.drop();
  });

  describe('tenantisolatie (XM-04)', () => {
    it('elke CRM-tabel heeft RLS, FORCE, UNIQUE (tenant_id, id) en een policy; de app-rol ziet zonder context niets', async () => {
      const { rows } = await ownerRaw.query(
        `SELECT c.relname, c.relrowsecurity AS rls, c.relforcerowsecurity AS forced,
                (SELECT count(*)::int FROM pg_policy p WHERE p.polrelid = c.oid) AS policies
         FROM pg_class c WHERE c.relname = ANY($1) ORDER BY 1`,
        [CRM_TABLES],
      );
      expect(rows).toHaveLength(CRM_TABLES.length);
      for (const r of rows)
        expect([r.relname, r.rls, r.forced, r.policies > 0]).toEqual([r.relname, true, true, true]);
      for (const t of CRM_TABLES) {
        const { rows: n } = await appRaw.query(`SELECT count(*)::int AS n FROM ${t}`);
        expect(n[0].n, t).toBe(0);
      }
    });

    it('A ziet alleen eigen klanten; een klant van B opvragen, wijzigen of verwijderen raakt niets', async () => {
      expect((await asApp<{ id: string }>(a, 'SELECT id FROM clients')).map((r) => r.id)).toEqual([
        clientA,
      ]);
      expect(await asApp(a, 'SELECT id FROM clients WHERE id = $1', [clientB])).toHaveLength(0);
      const upd = await asApp(a, `UPDATE clients SET first_name = 'x' WHERE id = $1 RETURNING id`, [
        clientB,
      ]);
      expect(upd).toHaveLength(0);
      await expect(asApp(a, 'DELETE FROM clients WHERE id = $1', [clientA])).rejects.toThrow(
        /permission denied/i,
      );
      expect(await asApp(b, 'SELECT first_name FROM clients WHERE id = $1', [clientB])).toEqual([
        { first_name: 'F' },
      ]);
    });

    it('INSERT met tenant_id van B onder context A wordt door de policy geweigerd', async () => {
      await expect(
        asApp(
          a,
          `INSERT INTO clients (id, tenant_id, first_name, last_name, email, email_normalized) VALUES ($1, $2, 'x', 'y', 'z@example.com', 'z@example.com')`,
          [randomUUID(), b],
        ),
      ).rejects.toThrow(/row-level security/i);
    });

    it('samengestelde FK: een doel of notitie van A kan niet naar een klant van B wijzen', async () => {
      await expect(
        asApp(
          a,
          `INSERT INTO client_goals (id, tenant_id, client_id, description) VALUES ($1, $2, $3, 'x')`,
          [randomUUID(), a, clientB],
        ),
      ).rejects.toThrow(/foreign key|violates/i);
      await expect(
        asApp(
          a,
          `INSERT INTO client_notes (id, tenant_id, client_id, author_user_id, body) VALUES ($1, $2, $3, $4, 'x')`,
          [randomUUID(), a, clientB, userA],
        ),
      ).rejects.toThrow(/foreign key|violates/i);
    });

    it('e-mail is uniek per onderneming (genormaliseerd), hetzelfde adres bij een andere onderneming mag (CL-02)', async () => {
      await expect(newClient(a, 'A1@Example.com')).rejects.toThrow(/duplicate key|unique/i);
      await newClient(b, 'a1@example.com');
      await expect(
        asApp(
          a,
          `INSERT INTO clients (id, tenant_id, first_name, last_name, email, email_normalized) VALUES ($1, $2, 'x', 'y', 'X@Example.com', 'X@Example.com')`,
          [randomUUID(), a],
        ),
      ).rejects.toThrow(/clients_email_normalized_check/);
    });

    it('tenant_invitations.client_id heeft een samengestelde FK naar clients', async () => {
      const role = (
        await asApp<{ id: string }>(a, `SELECT id FROM roles WHERE key = 'client'`)
      )[0] as { id: string };
      const ins = (clientId: string) =>
        asApp(
          a,
          `INSERT INTO tenant_invitations (id, tenant_id, email, email_normalized, role_id, client_id, token_hash, expires_at)
                  VALUES ($1, $2, 'i@example.com', 'i@example.com', $3, $4, $5, now() + interval '1 day')`,
          [randomUUID(), a, role.id, clientId, randomUUID()],
        );
      await expect(ins(clientB)).rejects.toThrow(/foreign key|violates/i);
      await expect(ins(randomUUID())).rejects.toThrow(/foreign key|violates/i);
      await ins(clientA);
    });
  });

  describe('platformrol en overige rollen (D-016, D-061, D-111)', () => {
    it('livcoach_platform, livcoach_worker en livcoach_readonly hebben geen enkele grant en geen policy op een CRM-tabel', async () => {
      const { rows } = await ownerRaw.query(
        `SELECT c.relname, r.rolname,
                has_table_privilege(r.rolname, c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') AS t,
                has_any_column_privilege(r.rolname, c.oid, 'SELECT, INSERT, UPDATE, REFERENCES') AS c
         FROM pg_class c CROSS JOIN pg_roles r
         WHERE c.relname = ANY($1) AND r.rolname IN ('livcoach_platform', 'livcoach_worker', 'livcoach_readonly')`,
        [CRM_TABLES],
      );
      expect(rows).toHaveLength(CRM_TABLES.length * 3);
      expect(rows.filter((r) => r.t || r.c)).toEqual([]);
      const { rows: pol } = await ownerRaw.query(
        `SELECT tablename, policyname, roles FROM pg_policies WHERE tablename = ANY($1) AND NOT (roles::text[] <@ ARRAY['livcoach_app', 'livcoach_owner'])`,
        [CRM_TABLES],
      );
      expect(pol).toEqual([]);
    });

    it('de platformrol krijgt een permission denied op een klantentabel en ziet een klantdocument-bestand niet', async () => {
      const p = new pg.Pool({ connectionString: scratch.urls.platform, max: 1 });
      try {
        await expect(p.query('SELECT * FROM clients')).rejects.toThrow(/permission denied/i);
        await expect(p.query('SELECT * FROM client_notes')).rejects.toThrow(/permission denied/i);
        await expect(p.query('SELECT crm_erase_client($1)', [clientA])).rejects.toThrow(
          /permission denied/i,
        );
      } finally {
        await p.end();
      }
    });

    it('crm_erase_client: livcoach_app krijgt permission denied (ook met tenantcontext); de worker faalt zonder context en voor een klant van een andere onderneming', async () => {
      await expect(appRaw.query('SELECT crm_erase_client($1)', [clientA])).rejects.toThrow(
        /permission denied/i,
      );
      await expect(asApp(a, 'SELECT crm_erase_client($1)', [clientA])).rejects.toThrow(
        /permission denied/i,
      );
      await expect(asWorker(null, 'SELECT crm_erase_client($1)', [clientA])).rejects.toThrow(
        /geen tenantcontext/,
      );
      await expect(asWorker(a, 'SELECT crm_erase_client($1)', [clientB])).rejects.toThrow(
        /niet gevonden/,
      );
      expect(await asApp(b, 'SELECT id FROM clients WHERE id = $1', [clientB])).toHaveLength(1);
      expect(await asApp(a, 'SELECT id FROM clients WHERE id = $1', [clientA])).toHaveLength(1);
    });
  });

  describe('statusgeschiedenis (CL-01)', () => {
    it('legt het aanmaken en elke statuswijziging vast, met gebruiker; een gelijke status geeft geen rij', async () => {
      const id = await newClient(a, 'hist@example.com', userA);
      await asApp(a, `UPDATE clients SET status = 'active' WHERE id = $1`, [id], userA);
      await asApp(
        a,
        `UPDATE clients SET status = 'active', first_name = 'Nieuw' WHERE id = $1`,
        [id],
        userA,
      );
      await asApp(a, `UPDATE clients SET status = 'paused' WHERE id = $1`, [id]);
      const rows = await asApp(
        a,
        `SELECT from_status, to_status, changed_by FROM client_status_history WHERE client_id = $1 ORDER BY changed_at, id`,
        [id],
      );
      expect(rows).toEqual([
        { from_status: null, to_status: 'prospect', changed_by: userA },
        { from_status: 'prospect', to_status: 'active', changed_by: userA },
        { from_status: 'active', to_status: 'paused', changed_by: null },
      ]);
    });

    it('is alleen toevoegen: de app-rol kan niet wijzigen of verwijderen en de trigger weigert het ook de eigenaar', async () => {
      await expect(
        asApp(a, `UPDATE client_status_history SET to_status = 'ended'`),
      ).rejects.toThrow(/permission denied/i);
      await expect(asApp(a, `DELETE FROM client_status_history`)).rejects.toThrow(
        /permission denied/i,
      );
      const c = await ownerRaw.connect();
      try {
        await c.query('BEGIN');
        await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [a]);
        await expect(
          c.query(`UPDATE client_status_history SET to_status = 'ended'`),
        ).rejects.toThrow(/alleen toevoegen/);
        await c.query('ROLLBACK');
      } finally {
        c.release();
      }
    });

    it('een ongeldige status wordt geweigerd en het gekoppelde account is onveranderlijk', async () => {
      await expect(
        asApp(a, `UPDATE clients SET status = 'bogus' WHERE id = $1`, [clientA]),
      ).rejects.toThrow(/clients_status_check/);
      await asApp(a, `UPDATE clients SET user_id = $2 WHERE id = $1`, [clientA, userA]);
      await expect(
        asApp(a, `UPDATE clients SET user_id = NULL WHERE id = $1`, [clientA]),
      ).rejects.toThrow(/onveranderlijk/);
    });
  });

  describe('toestemmingen (alleen toevoegen)', () => {
    it('één geldige toestemming per soort; intrekken is eenmalig; verwijderen en andere wijzigingen mislukken', async () => {
      const ins = () =>
        asApp<{ id: string }>(
          a,
          `INSERT INTO client_consents (id, tenant_id, client_id, consent_type, version, source) VALUES ($1, $2, $3, 'health_data_processing', 'v1', 'trainer_recorded') RETURNING id`,
          [randomUUID(), a, clientA],
        );
      const [first] = await ins();
      await expect(ins()).rejects.toThrow(/client_consents_active_key|duplicate/);
      await expect(
        asApp(a, `UPDATE client_consents SET version = 'v2' WHERE id = $1`, [
          (first as { id: string }).id,
        ]),
      ).rejects.toThrow(/permission denied/i);
      await expect(asApp(a, `DELETE FROM client_consents`)).rejects.toThrow(/permission denied/i);
      await asApp(
        a,
        `UPDATE client_consents SET withdrawn_at = now(), withdrawn_by = $2 WHERE id = $1`,
        [(first as { id: string }).id, userA],
      );
      await expect(
        asApp(
          a,
          `UPDATE client_consents SET withdrawn_at = now(), withdrawn_by = $2 WHERE id = $1`,
          [(first as { id: string }).id, userA],
        ),
      ).rejects.toThrow(/eenmalig/);
      await ins(); // na intrekken mag opnieuw
      expect(
        await asApp(a, `SELECT 1 FROM client_consents WHERE client_id = $1`, [clientA]),
      ).toHaveLength(2);
    });
  });

  describe('intake: sjabloon en historie (IN-02, IN-03)', () => {
    it('een intake start alleen op een gepubliceerde versie; vragen van een gepubliceerde versie zijn onveranderlijk', async () => {
      const draft = await newVersion(a, false);
      const published = await newVersion(a, true);
      await expect(
        app.withTenant(a, (tx) =>
          tx.clientIntake.create({
            data: { tenantId: a, clientId: clientA, formVersionId: draft },
          }),
        ),
      ).rejects.toThrow(/gepubliceerde formulierversie/);
      await app.withTenant(a, (tx) =>
        tx.clientIntake.create({
          data: { tenantId: a, clientId: clientA, formVersionId: published },
        }),
      );
      await expect(
        asApp(a, `UPDATE intake_questions SET question_text = 'x' WHERE form_version_id = $1`, [
          published,
        ]),
      ).rejects.toThrow(/onveranderlijk/);
      await expect(
        asApp(a, `DELETE FROM intake_questions WHERE form_version_id = $1`, [published]),
      ).rejects.toThrow(/onveranderlijk/);
      await expect(
        asApp(a, `UPDATE intake_form_versions SET published_at = now() WHERE id = $1`, [published]),
      ).rejects.toThrow(/onveranderlijk/);
      await asApp(a, `DELETE FROM intake_questions WHERE form_version_id = $1`, [draft]); // concept mag wel
    });

    it('antwoorden zijn bewerkbaar tot indienen; daarna onveranderlijk; een herintake is een nieuwe rij en de eerste blijft', async () => {
      const version = await newVersion(a, true);
      const client = await newClient(a, 'intake@example.com');
      const start = () =>
        app.withTenant(a, (tx) =>
          tx.clientIntake.create({
            data: { tenantId: a, clientId: client, formVersionId: version },
          }),
        );
      const first = await start();
      const answer = (intakeId: string, text: string) =>
        app.withTenant(a, (tx) =>
          tx.intakeAnswer.upsert({
            where: { tenantId_intakeId_questionKey: { tenantId: a, intakeId, questionKey: 'q1' } },
            create: {
              tenantId: a,
              intakeId,
              questionKey: 'q1',
              questionText: 'Vraag',
              answerType: 'text',
              answer: text,
            },
            update: { answer: text },
          }),
        );
      await answer(first.id, 'een');
      await answer(first.id, 'twee');
      await asApp(
        a,
        `UPDATE client_intakes SET status = 'submitted', submitted_at = now() WHERE id = $1`,
        [first.id],
      );
      await expect(answer(first.id, 'drie')).rejects.toThrow(/onveranderlijk/);
      await expect(
        asApp(a, `UPDATE intake_answers SET answer = 'x' WHERE intake_id = $1`, [first.id]),
      ).rejects.toThrow(/onveranderlijk/);
      await expect(
        asApp(a, `UPDATE client_intakes SET status = 'draft', submitted_at = NULL WHERE id = $1`, [
          first.id,
        ]),
      ).rejects.toThrow(/statusovergang|onveranderlijk/);
      await expect(asApp(a, `DELETE FROM intake_answers`)).rejects.toThrow(/permission denied/i);
      await asApp(
        a,
        `UPDATE client_intakes SET status = 'completed', reviewed_at = now() WHERE id = $1`,
        [first.id],
      );
      const second = await start();
      await answer(second.id, 'nieuw');
      const all = await asApp<{ intake_id: string; answer: string }>(
        a,
        `SELECT intake_id, answer FROM intake_answers WHERE intake_id IN ($1, $2) ORDER BY answer`,
        [first.id, second.id],
      );
      expect(all.map((r) => r.answer).sort()).toEqual(['nieuw', 'twee']);
    });
  });

  describe('klantdocumenten', () => {
    async function clientDocFile(
      tenantId: string,
      ownerRef: string,
      purpose = 'client_document',
      ownerModule = 'crm',
    ) {
      const id = randomUUID();
      await app.withTenant(tenantId, (tx) =>
        tx.fileAsset.create({
          data: {
            id,
            tenantId,
            purpose,
            ownerModule,
            ownerRef,
            storageKey: `tenants/${tenantId}/files/${id}-x`,
            mimeType: 'application/pdf',
            sizeBytes: 10,
            uploadedByType: 'user',
            uploadedBy: randomUUID(),
          },
        }),
      );
      return id;
    }
    const link = (tenantId: string, clientId: string, fileId: string) =>
      app.withTenant(tenantId, (tx) =>
        tx.clientDocument.create({ data: { tenantId, clientId, fileId, title: 'Doc' } }),
      );

    it('het bestand moet doel client_document hebben en bij dezelfde klant horen', async () => {
      const other = await newClient(a, 'doc2@example.com');
      const own = await clientDocFile(a, clientA);
      await link(a, clientA, own);
      await expect(link(a, other, own)).rejects.toThrow(/hoort niet bij deze klant|Unique/i);
      const foreign = await clientDocFile(a, other);
      await expect(link(a, clientA, foreign)).rejects.toThrow(/hoort niet bij deze klant/);
      const plain = await clientDocFile(a, clientA, 'document', 'files');
      await expect(link(a, clientA, plain)).rejects.toThrow(/hoort niet bij deze klant/);
      const fileB = await clientDocFile(b, clientB);
      await expect(link(a, clientA, fileB)).rejects.toThrow(/foreign key|hoort niet|violates/i);
    });

    it('file_assets weigert client_document zonder owner_ref of met een andere eigenaarmodule', async () => {
      await expect(
        asApp(
          a,
          `INSERT INTO file_assets (id, tenant_id, purpose, owner_module, storage_key, mime_type, size_bytes, uploaded_by_type, uploaded_by) VALUES ($1, $2, 'client_document', 'crm', $3, 'application/pdf', 1, 'user', $4)`,
          [randomUUID(), a, `tenants/${a}/files/x`, randomUUID()],
        ),
      ).rejects.toThrow(/file_assets_client_document_check/);
      await expect(
        asApp(
          a,
          `INSERT INTO file_assets (id, tenant_id, purpose, owner_module, owner_ref, storage_key, mime_type, size_bytes, uploaded_by_type, uploaded_by) VALUES ($1, $2, 'client_document', 'files', $3, $4, 'application/pdf', 1, 'user', $5)`,
          [randomUUID(), a, clientA, `tenants/${a}/files/y`, randomUUID()],
        ),
      ).rejects.toThrow(/file_assets_client_document_check/);
    });

    it('de platformrol ziet geen klantdocument en kan er geen registreren', async () => {
      const p = new pg.Pool({ connectionString: scratch.urls.platform, max: 1 });
      try {
        expect(
          (await p.query('SELECT id FROM file_assets WHERE purpose = $1', ['client_document']))
            .rows,
        ).toEqual([]);
        await expect(
          p.query(
            `INSERT INTO file_assets (id, tenant_id, purpose, owner_module, owner_ref, storage_key, mime_type, size_bytes, uploaded_by_type, uploaded_by) VALUES ($1, $2, 'client_document', 'crm', $3, $4, 'application/pdf', 1, 'platform_admin', $5)`,
            [randomUUID(), a, clientA, `tenants/${a}/files/p`, randomUUID()],
          ),
        ).rejects.toThrow(/row-level security|permission denied/i);
      } finally {
        await p.end();
      }
    });
  });

  describe('wisinterface crm_erase_client (D-124)', () => {
    it('wist alle gegevens van één klant, laat anderen en andere ondernemingen staan en meldt aantallen', async () => {
      const victim = await newClient(a, 'victim@example.com');
      const keeper = await newClient(a, 'keeper@example.com');
      const version = await newVersion(a, true);
      for (const client of [victim, keeper]) {
        await app.withTenant(a, async (tx) => {
          await tx.clientProfile.create({ data: { tenantId: a, clientId: client, sex: 'other' } });
          await tx.clientGoal.create({
            data: { tenantId: a, clientId: client, description: 'doel' },
          });
          await tx.clientNote.create({
            data: { tenantId: a, clientId: client, authorUserId: userA, body: 'n' },
          });
          await tx.clientPreference.create({
            data: { tenantId: a, clientId: client, key: 'k', value: 'v' },
          });
          await tx.clientConsent.create({
            data: {
              tenantId: a,
              clientId: client,
              consentType: 'privacy_statement',
              version: 'v1',
              source: 'trainer_recorded',
            },
          });
          const intake = await tx.clientIntake.create({
            data: { tenantId: a, clientId: client, formVersionId: version },
          });
          await tx.intakeAnswer.create({
            data: {
              tenantId: a,
              intakeId: intake.id,
              questionKey: 'q1',
              questionText: 'V',
              answerType: 'text',
              answer: 'a',
            },
          });
          await tx.clientIntake.update({
            where: { tenantId_id: { tenantId: a, id: intake.id } },
            data: { status: 'submitted', submittedAt: new Date() },
          });
        });
      }
      const [res] = await asWorker<{ r: Record<string, number> }>(
        a,
        'SELECT crm_erase_client($1) AS r',
        [victim],
      );
      expect(res?.r).toMatchObject({
        clients: 1,
        client_profiles: 1,
        client_goals: 1,
        client_notes: 1,
        client_preferences: 1,
        client_consents: 1,
        client_intakes: 1,
        intake_answers: 1,
      });
      expect((res?.r.client_status_history ?? 0) >= 1).toBe(true);
      for (const t of [
        'client_profiles',
        'client_goals',
        'client_notes',
        'client_preferences',
        'client_consents',
        'client_intakes',
        'client_status_history',
      ]) {
        expect(await asApp(a, `SELECT 1 FROM ${t} WHERE client_id = $1`, [victim]), t).toHaveLength(
          0,
        );
        expect(
          (await asApp(a, `SELECT 1 FROM ${t} WHERE client_id = $1`, [keeper])).length,
          t,
        ).toBeGreaterThan(0);
      }
      expect(await asApp(a, 'SELECT 1 FROM clients WHERE id = $1', [victim])).toHaveLength(0);
      expect(await asApp(a, 'SELECT 1 FROM clients WHERE id = $1', [keeper])).toHaveLength(1);
      expect(await asApp(b, 'SELECT 1 FROM clients WHERE id = $1', [clientB])).toHaveLength(1);
    });

    it('markeert de bestanden van de klant als verwijderd en zet per bestand een purge-event en auditregel klaar; een bestand van een andere klant blijft', async () => {
      const victim = await newClient(a, 'file-victim@example.com');
      const other = await newClient(a, 'file-other@example.com');
      const addDoc = async (client: string, status: string) => {
        const fileId = randomUUID();
        await asApp(
          a,
          `INSERT INTO file_assets (id, tenant_id, purpose, owner_module, owner_ref, storage_key, mime_type, size_bytes, uploaded_by_type, uploaded_by)
           VALUES ($1, $2, 'client_document', 'crm', $3, $4, 'application/pdf', 1, 'user', $5)`,
          [fileId, a, client, `tenants/${a}/${fileId}`, userA],
        );
        if (status === 'scanning')
          await asApp(a, `UPDATE file_assets SET status = 'scanning' WHERE id = $1`, [fileId]);
        await asApp(
          a,
          `INSERT INTO client_documents (id, tenant_id, client_id, file_id, title) VALUES ($1, $2, $3, $4, 't')`,
          [randomUUID(), a, client, fileId],
        );
        return fileId;
      };
      const pending = await addDoc(victim, 'pending_upload');
      const scanning = await addDoc(victim, 'scanning');
      const kept = await addDoc(other, 'pending_upload');
      const [res] = await asWorker<{ r: { file_ids: string[]; files: number } }>(
        a,
        'SELECT crm_erase_client($1) AS r',
        [victim],
      );
      expect(res?.r.files).toBe(2);
      expect([...(res?.r.file_ids ?? [])].sort()).toEqual([pending, scanning].sort());
      const status = async (id: string) =>
        (
          await asApp<{ status: string; deleted_at: Date | null }>(
            a,
            'SELECT status, deleted_at FROM file_assets WHERE id = $1',
            [id],
          )
        )[0];
      for (const id of [pending, scanning]) {
        expect((await status(id))?.status).toBe('deleted');
        expect((await status(id))?.deleted_at).not.toBeNull();
      }
      expect((await status(kept))?.status).toBe('pending_upload');
      const events = await asApp<{ payload: { fileId: string } }>(
        a,
        `SELECT payload FROM outbox_events WHERE event_type = 'files.file.deleted'`,
      );
      expect(events.map((e) => e.payload.fileId).sort()).toEqual([pending, scanning].sort());
      expect(
        await asApp(
          a,
          `SELECT 1 FROM audit_logs WHERE action = 'crm.client.erased' AND target_id = $1`,
          [victim],
        ),
      ).toHaveLength(1);
    });

    it('een openstaande uitnodiging blokkeert het wissen niet (client_id wordt leeg)', async () => {
      const victim = await newClient(a, 'inv-victim@example.com');
      const role = (
        await asApp<{ id: string }>(a, `SELECT id FROM roles WHERE key = 'client'`)
      )[0] as { id: string };
      await asApp(
        a,
        `INSERT INTO tenant_invitations (id, tenant_id, email, email_normalized, role_id, client_id, token_hash, expires_at) VALUES ($1, $2, 'v@example.com', 'v@example.com', $3, $4, $5, now() + interval '1 day')`,
        [randomUUID(), a, role.id, victim, randomUUID()],
      );
      await asWorker(a, 'SELECT crm_erase_client($1)', [victim]);
      expect(
        await asApp(
          a,
          `SELECT 1 FROM tenant_invitations WHERE email = 'v@example.com' AND client_id IS NULL`,
        ),
      ).toHaveLength(1);
    });
  });
});
