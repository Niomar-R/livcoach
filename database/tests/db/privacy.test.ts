import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createAppDatabase,
  createPlatformDatabase,
  createWorkerDatabase,
} from '../../src/index.js';
import type { AppDatabase, PlatformDatabase, WorkerDatabase } from '../../src/index.js';
import { createScratchDatabase, uniqueSuffix, type ScratchDatabase } from './helpers.js';

const TABLES = ['data_export_jobs', 'data_deletion_jobs', 'data_erasure_ledger'];
const NIL = '00000000-0000-0000-0000-000000000000';
const FUNCTIONS = [
  'privacy_claim_deletion_job()',
  'privacy_execute_deletion_job(uuid)',
  'privacy_fail_deletion_job(uuid, text)',
  'privacy_finalize_deletion_jobs()',
  'privacy_expire_exports()',
  'privacy_pseudonymize_client_audit(uuid, text)',
];

// Echte PostgreSQL, als livcoach_app / livcoach_platform / livcoach_worker (nooit als eigenaar voor de beweringen).
describe('Privacy: isolatie, grants, guards, wisproces en pseudonimisering op databaseniveau (P2.5)', () => {
  let scratch: ScratchDatabase;
  let app: AppDatabase;
  let platform: PlatformDatabase;
  let worker: WorkerDatabase;
  let appRaw: pg.Pool;
  let ownerRaw: pg.Pool;
  let workerRaw: pg.Pool;
  let a: string;
  let b: string;
  let userA: string;
  let slot = 0;

  async function withPool<T extends pg.QueryResultRow>(
    pool: pg.Pool,
    tenantId: string | null,
    sql: string,
    params: unknown[],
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
    t: string | null,
    sql: string,
    p: unknown[] = [],
  ) => withPool<T>(appRaw, t, sql, p);
  const asWorker = <T extends pg.QueryResultRow = pg.QueryResultRow>(
    t: string | null,
    sql: string,
    p: unknown[] = [],
  ) => withPool<T>(workerRaw, t, sql, p);
  const asOwner = <T extends pg.QueryResultRow = pg.QueryResultRow>(
    t: string | null,
    sql: string,
    p: unknown[] = [],
  ) => withPool<T>(ownerRaw, t, sql, p);

  const newClient = async (
    tenantId: string,
    email: string,
    archived = true,
    first = 'Jan',
    last = 'Jansen',
  ) => {
    const id = randomUUID();
    await asApp(
      tenantId,
      `INSERT INTO clients (id, tenant_id, first_name, last_name, email, email_normalized, archived_at)
       VALUES ($1, $2, $3, $4, $5, lower($5), ${archived ? 'now()' : 'NULL'})`,
      [id, tenantId, first, last, email],
    );
    return id;
  };
  /** Een klant met afspraak, document (bestand), notitie en auditregels die de klant en het e-mailadres noemen. */
  async function richClient(tenantId: string, email: string, archived = true) {
    const clientId = await newClient(tenantId, email, archived);
    const fileId = randomUUID();
    await asApp(
      tenantId,
      `INSERT INTO file_assets (id, tenant_id, purpose, owner_module, owner_ref, storage_key, mime_type, size_bytes,
         checksum, status, scan_result, scanned_at, original_name, uploaded_by_type, uploaded_by)
       VALUES ($1, $2, 'client_document', 'crm', $3, $4, 'application/pdf', 10, repeat('a', 64), 'available', 'clean', now(),
         'bloedwaarden-jansen.pdf', 'user', $5)`,
      [fileId, tenantId, clientId, `tenants/${tenantId}/files/${fileId}-x`, userA],
    );
    await asApp(
      tenantId,
      `INSERT INTO client_documents (id, tenant_id, client_id, file_id, title) VALUES ($1, $2, $3, $4, 'Bloedwaarden')`,
      [randomUUID(), tenantId, clientId, fileId],
    );
    await asApp(
      tenantId,
      `INSERT INTO client_notes (id, tenant_id, client_id, author_user_id, body) VALUES ($1, $2, $3, $4, 'geheim')`,
      [randomUUID(), tenantId, clientId, userA],
    ).catch(() => undefined);
    await asApp(
      tenantId,
      `INSERT INTO appointments (id, tenant_id, client_id, trainer_user_id, starts_at, ends_at)
       VALUES ($1, $2, $3, $4, $5::timestamptz, $5::timestamptz + interval '30 minutes')`,
      [
        randomUUID(),
        tenantId,
        clientId,
        userA,
        new Date(Date.UTC(2031, 0, 1) + slot++ * 3_600_000).toISOString(),
      ],
    );
    await asApp(
      tenantId,
      `INSERT INTO audit_logs (id, tenant_id, actor_type, action, target_type, target_id, metadata)
       VALUES (uuidv7(), $1, 'user', 'crm.client.viewed', 'client', $2, '{}'),
              (uuidv7(), $1, 'user', 'scheduling.appointment.created', 'appointment', $3,
               jsonb_build_object('clientId', $2::text, 'email', $4::text, 'trainerUserId', $5::text)),
              (uuidv7(), $1, 'user', 'crm.note.added', 'note', $3,
               jsonb_build_object('detail', 'mail aan ' || $4::text))`,
      [tenantId, clientId, randomUUID(), email, userA],
    );
    await asApp(
      tenantId,
      `INSERT INTO security_events (id, tenant_id, event_type, metadata)
       VALUES (uuidv7(), $1, 'document_access_denied', jsonb_build_object('clientId', $2::text))`,
      [tenantId, clientId],
    );
    return { clientId, fileId };
  }
  /** Een geplande verwijdering die al aan de beurt is (bedenktijd verstreken). */
  async function dueDeletion(tenantId: string, clientId: string): Promise<string> {
    const id = randomUUID();
    await asApp(
      tenantId,
      `INSERT INTO data_deletion_jobs (id, tenant_id, client_id, requested_by, requested_at, execute_after)
       VALUES ($1, $2, $3, $4, now() - interval '8 days', now() - interval '1 day')`,
      [id, tenantId, clientId, userA],
    );
    return id;
  }

  beforeAll(async () => {
    scratch = await createScratchDatabase();
    app = createAppDatabase(scratch.urls.app);
    platform = createPlatformDatabase(scratch.urls.platform);
    worker = createWorkerDatabase(scratch.urls.worker);
    appRaw = new pg.Pool({ connectionString: scratch.urls.app, max: 4 });
    ownerRaw = new pg.Pool({ connectionString: scratch.urls.migrate, max: 2 });
    workerRaw = new pg.Pool({ connectionString: scratch.urls.worker, max: 2 });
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
    a = await make('pa');
    b = await make('pb');
    userA = await app
      .withTenant(a, (tx) =>
        tx.user.create({
          data: {
            tenantId: a,
            email: 'u@example.com',
            emailNormalized: 'u@example.com',
            passwordHash: 'x',
          },
        }),
      )
      .then((u) => u.id);
  });

  afterAll(async () => {
    await appRaw?.end();
    await ownerRaw?.end();
    await workerRaw?.end();
    await worker?.disconnect();
    await app?.disconnect();
    await platform?.disconnect();
    await scratch?.drop();
  });

  describe('tenantisolatie en grants', () => {
    it('elke tabel heeft RLS, FORCE, UNIQUE (tenant_id, id) en een tenant_isolation-policy; zonder context ziet de app-rol niets', async () => {
      const { rows } = await ownerRaw.query(
        `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity,
                (SELECT count(*)::int FROM pg_policy p WHERE p.polrelid = c.oid AND p.polname = 'tenant_isolation') AS iso
         FROM pg_class c WHERE c.relname = ANY($1) AND c.relkind = 'r' ORDER BY 1`,
        [TABLES],
      );
      expect(rows).toHaveLength(3);
      for (const r of rows)
        expect([r.relname, r.relrowsecurity, r.relforcerowsecurity, r.iso]).toEqual([
          r.relname,
          true,
          true,
          1,
        ]);
      for (const t of TABLES) expect(await asApp(null, `SELECT 1 FROM ${t}`)).toHaveLength(0);
    });

    it('livcoach_platform, livcoach_worker en livcoach_readonly hebben geen enkele tabelgrant', async () => {
      const { rows } = await ownerRaw.query(
        `SELECT c.relname, r.rolname,
                has_table_privilege(r.rolname, c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES') AS t,
                has_any_column_privilege(r.rolname, c.oid, 'SELECT, INSERT, UPDATE, REFERENCES') AS c
         FROM pg_class c CROSS JOIN (VALUES ('livcoach_platform'), ('livcoach_worker'), ('livcoach_readonly')) r(rolname)
         WHERE c.relname = ANY($1) AND c.relkind = 'r'`,
        [TABLES],
      );
      expect(rows).toHaveLength(9);
      for (const r of rows)
        expect([r.relname, r.rolname, r.t, r.c]).toEqual([r.relname, r.rolname, false, false]);
    });

    it('een klant of job van een andere onderneming is onzichtbaar en niet te schrijven', async () => {
      const clientB = await newClient(b, 'b@example.com');
      await expect(
        asApp(
          a,
          `INSERT INTO data_deletion_jobs (id, tenant_id, client_id, requested_by, execute_after) VALUES ($1, $2, $3, $4, now())`,
          [randomUUID(), b, clientB, userA],
        ),
      ).rejects.toThrow(/row-level security/i);
      const own = await newClient(a, 'eigen@example.com');
      await expect(
        asApp(
          a,
          `INSERT INTO data_deletion_jobs (id, tenant_id, client_id, requested_by, execute_after) VALUES ($1, $2, $3, $4, now())`,
          [randomUUID(), a, clientB, userA],
        ),
      ).rejects.toThrow(/foreign key|violates/i);
      await asApp(
        a,
        `INSERT INTO data_export_jobs (id, tenant_id, client_id, requested_by) VALUES ($1, $2, $3, $4)`,
        [randomUUID(), a, own, userA],
      );
      expect(await asApp(b, 'SELECT 1 FROM data_export_jobs')).toHaveLength(0);
    });

    it('de app-rol kan geen job verwijderen en geen uitvoeringsvelden of de status buiten de toegestane overgangen wijzigen', async () => {
      const client = await newClient(a, 'guard@example.com');
      const id = await dueDeletion(a, client);
      await expect(asApp(a, 'DELETE FROM data_deletion_jobs WHERE id = $1', [id])).rejects.toThrow(
        /permission denied/i,
      );
      await expect(
        asApp(a, `UPDATE data_deletion_jobs SET status = 'purging' WHERE id = $1`, [id]),
      ).rejects.toThrow(/niet toegestaan/);
      await expect(
        asApp(a, `UPDATE data_deletion_jobs SET attempts = 3 WHERE id = $1`, [id]),
      ).rejects.toThrow(/permission denied/i);
      await expect(
        asApp(
          a,
          `UPDATE data_deletion_jobs SET execute_after = now() + interval '9 days' WHERE id = $1`,
          [id],
        ),
      ).rejects.toThrow(/permission denied/i);
      await asApp(
        a,
        `UPDATE data_deletion_jobs SET status = 'cancelled', cancelled_at = now(), cancel_reason = 'requested' WHERE id = $1`,
        [id],
      );
      await expect(
        asApp(
          a,
          `UPDATE data_deletion_jobs SET status = 'scheduled', cancelled_at = NULL WHERE id = $1`,
          [id],
        ),
      ).rejects.toThrow(/afgesloten|niet toegestaan|cancelled_check/);
      // Een nieuwe verwijdering is altijd gepland; één lopende per klant.
      await expect(
        asApp(
          a,
          `INSERT INTO data_deletion_jobs (id, tenant_id, client_id, requested_by, execute_after, status) VALUES ($1, $2, $3, $4, now(), 'purging')`,
          [randomUUID(), a, client, userA],
        ),
      ).rejects.toThrow(/altijd scheduled/);
      await dueDeletion(a, client);
      await expect(dueDeletion(a, client)).rejects.toThrow(/data_deletion_jobs_active_key|unique/i);
    });

    it('een exportjob volgt queued -> generating -> ready; de app-rol kan niet vervallen of overslaan', async () => {
      const client = await newClient(a, 'exp@example.com');
      const id = randomUUID();
      await asApp(
        a,
        `INSERT INTO data_export_jobs (id, tenant_id, client_id, requested_by) VALUES ($1, $2, $3, $4)`,
        [id, a, client, userA],
      );
      await expect(
        asApp(a, `UPDATE data_export_jobs SET status = 'ready' WHERE id = $1`, [id]),
      ).rejects.toThrow(/niet toegestaan/);
      await expect(
        asApp(a, `UPDATE data_export_jobs SET status = 'expired' WHERE id = $1`, [id]),
      ).rejects.toThrow(/niet toegestaan/);
      await expect(
        asApp(
          a,
          `INSERT INTO data_export_jobs (id, tenant_id, client_id, requested_by) VALUES ($1, $2, $3, $4)`,
          [randomUUID(), a, client, userA],
        ),
      ).rejects.toThrow(/data_export_jobs_active_key|unique/i);
      await asApp(
        a,
        `UPDATE data_export_jobs SET status = 'generating', started_at = now() WHERE id = $1`,
        [id],
      );
      await asApp(
        a,
        `UPDATE data_export_jobs SET status = 'failed', error_code = 'export_failed' WHERE id = $1`,
        [id],
      );
      await expect(
        asApp(
          a,
          `UPDATE data_export_jobs SET error_code = 'Met Hoofdletters en spaties' WHERE id = $1`,
          [id],
        ),
      ).rejects.toThrow(/error_code_check/);
    });
  });

  describe('functies: alleen de worker, nooit de API-rol (D-124, D-128)', () => {
    it('EXECUTE heeft alleen livcoach_worker; livcoach_app, platform, readonly en PUBLIC niet', async () => {
      for (const fn of FUNCTIONS) {
        const { rows } = await ownerRaw.query(
          `SELECT has_function_privilege('livcoach_app', $1, 'EXECUTE') AS app,
                  has_function_privilege('livcoach_platform', $1, 'EXECUTE') AS platform,
                  has_function_privilege('livcoach_readonly', $1, 'EXECUTE') AS readonly,
                  has_function_privilege('livcoach_worker', $1, 'EXECUTE') AS worker,
                  has_function_privilege('public', $1, 'EXECUTE') AS public`,
          [fn],
        );
        expect([fn, rows[0]]).toEqual([
          fn,
          { app: false, platform: false, readonly: false, worker: true, public: false },
        ]);
      }
    });

    it('livcoach_app krijgt permission denied bij het uitvoeren, claimen, mislukt melden, afronden, laten vervallen en pseudonimiseren (ook met tenantcontext)', async () => {
      const id = randomUUID();
      for (const sql of [
        `SELECT privacy_claim_deletion_job()`,
        `SELECT privacy_execute_deletion_job('${id}')`,
        `SELECT privacy_fail_deletion_job('${id}', 'x')`,
        `SELECT privacy_finalize_deletion_jobs()`,
        `SELECT privacy_expire_exports()`,
        `SELECT privacy_pseudonymize_client_audit('${id}', NULL)`,
      ]) {
        await expect(asApp(a, sql)).rejects.toThrow(/permission denied/i);
      }
    });

    it('de worker faalt zonder tenantcontext (uitvoeren, mislukt melden en pseudonimiseren)', async () => {
      const id = randomUUID();
      await expect(asWorker(null, `SELECT privacy_execute_deletion_job('${id}')`)).rejects.toThrow(
        /geen tenantcontext/,
      );
      await expect(
        asWorker(null, `SELECT privacy_fail_deletion_job('${id}', 'x')`),
      ).rejects.toThrow(/geen tenantcontext/);
      await expect(
        asWorker(null, `SELECT privacy_pseudonymize_client_audit('${id}', NULL)`),
      ).rejects.toThrow(/geen tenantcontext/);
    });

    it('uitvoeren onder de context van een andere onderneming vindt de job niet', async () => {
      const client = await newClient(a, 'ctx@example.com');
      const id = await dueDeletion(a, client);
      await expect(asWorker(b, `SELECT privacy_execute_deletion_job('${id}')`)).rejects.toThrow(
        /niet gevonden/,
      );
      expect(await asApp(a, 'SELECT 1 FROM clients WHERE id = $1', [client])).toHaveLength(1);
      await asApp(
        a,
        `UPDATE data_deletion_jobs SET status = 'cancelled', cancelled_at = now(), cancel_reason = 'requested' WHERE id = $1`,
        [id],
      );
    });
  });

  describe('verwijderproces', () => {
    beforeAll(async () => {
      // Ruimt de openstaande jobs van de vorige tests op, zodat deze tests alleen hun eigen job zien.
      while (await worker.runNextDeletionJob()) {
        // doorgaan tot er niets meer aan de beurt is
      }
      await worker.finalizeDeletionJobs();
    });

    it('voert een verlopen job uit: alle rijen weg, auditlog gepseudonimiseerd, verwijderlijst zonder klant-id, status purging; pas completed als het object weg is', async () => {
      const email = `wissen-${uniqueSuffix()}@example.com`;
      const { clientId, fileId } = await richClient(a, email);
      const other = await richClient(a, `blijft-${uniqueSuffix()}@example.com`, false);
      const job = await dueDeletion(a, clientId);

      const run = await worker.runNextDeletionJob();
      expect(run).toMatchObject({ jobId: job, tenantId: a, outcome: 'executed' });
      expect(run?.fileIds).toContain(fileId);

      for (const t of ['clients', 'client_documents', 'client_notes', 'appointments']) {
        const col = t === 'clients' ? 'id' : 'client_id';
        expect(await asApp(a, `SELECT 1 FROM ${t} WHERE ${col} = $1`, [clientId]), t).toHaveLength(
          0,
        );
      }
      expect(await asApp(a, 'SELECT 1 FROM clients WHERE id = $1', [other.clientId])).toHaveLength(
        1,
      );

      // Auditlog: geen klant-id en geen e-mailadres meer; de verwijzingen zijn de neutrale aanduiding.
      const audit = await asApp<{ target_id: string | null; metadata: unknown }>(
        a,
        `SELECT target_id, metadata FROM audit_logs WHERE tenant_id = $1`,
        [a],
      );
      const dump = JSON.stringify(audit);
      expect(dump).not.toContain(clientId);
      expect(dump).not.toContain(email);
      expect(dump).toContain(NIL);
      expect(audit.some((r) => r.target_id === NIL)).toBe(true);
      // Overige metadata (de trainer) blijft staan; de blijvende klant is onaangeroerd.
      expect(dump).toContain(userA);
      expect(dump).toContain(other.clientId);
      const events = await asApp(a, `SELECT metadata FROM security_events WHERE tenant_id = $1`, [
        a,
      ]);
      expect(JSON.stringify(events)).not.toContain(clientId);

      // Verwijderlijst: zonder klant-id, met een hash.
      const ledger = await asApp<{
        client_ref: string;
        counts: Record<string, unknown>;
        completed_at: Date | null;
      }>(a, `SELECT * FROM data_erasure_ledger WHERE job_id = $1`, [job]);
      expect(ledger).toHaveLength(1);
      expect(ledger[0]?.client_ref).toMatch(/^[0-9a-f]{64}$/);
      expect(JSON.stringify(ledger)).not.toContain(clientId);
      expect(ledger[0]?.counts).toMatchObject({ clients: 1, appointments: 1 });
      expect(ledger[0]?.completed_at).toBeNull();

      const j = await asApp<{ status: string; client_id: string | null; file_ids: string[] }>(
        a,
        'SELECT status, client_id, file_ids FROM data_deletion_jobs WHERE id = $1',
        [job],
      );
      expect(j[0]).toMatchObject({ status: 'purging', client_id: null });
      expect(j[0]?.file_ids).toContain(fileId);

      // Een job wordt niet twee keer uitgevoerd; nog niet afgerond zolang het object niet is opgeruimd.
      expect(await worker.runNextDeletionJob()).toBeNull();
      expect(await worker.finalizeDeletionJobs()).toBe(0);
      expect(
        (await asApp(a, 'SELECT status FROM file_assets WHERE id = $1', [fileId]))[0],
      ).toMatchObject({ status: 'deleted' });
      const events2 = await asApp(
        a,
        `SELECT 1 FROM outbox_events WHERE event_type = 'files.file.deleted' AND payload->>'fileId' = $1`,
        [fileId],
      );
      expect(events2).toHaveLength(1);

      await asApp(a, `UPDATE file_assets SET purged_at = now() WHERE id = $1`, [fileId]);
      expect(await worker.finalizeDeletionJobs()).toBe(1);
      expect(
        (
          await asApp(a, 'SELECT status, completed_at FROM data_deletion_jobs WHERE id = $1', [job])
        )[0]?.status,
      ).toBe('completed');
      expect(await asApp(a, 'SELECT 1 FROM file_assets WHERE id = $1', [fileId])).toHaveLength(0);
      expect(
        (
          await asApp<{ completed_at: Date | null }>(
            a,
            'SELECT completed_at FROM data_erasure_ledger WHERE job_id = $1',
            [job],
          )
        )[0]?.completed_at,
      ).not.toBeNull();
      expect(await worker.finalizeDeletionJobs()).toBe(0);
    });

    it('een klant die niet meer gearchiveerd is wordt niet gewist: de job wordt geannuleerd', async () => {
      const { clientId } = await richClient(a, `terug-${uniqueSuffix()}@example.com`, false);
      const job = await dueDeletion(a, clientId);
      const run = await worker.runNextDeletionJob();
      expect(run).toMatchObject({ jobId: job, outcome: 'aborted' });
      expect(await asApp(a, 'SELECT 1 FROM clients WHERE id = $1', [clientId])).toHaveLength(1);
      expect(
        (
          await asApp(a, 'SELECT status, cancel_reason FROM data_deletion_jobs WHERE id = $1', [
            job,
          ])
        )[0],
      ).toMatchObject({ status: 'cancelled', cancel_reason: 'client_not_archived' });
    });

    it('een job in de bedenktijd wordt niet geclaimd; een geannuleerde job ook niet', async () => {
      const c1 = await newClient(a, `wacht-${uniqueSuffix()}@example.com`);
      const c2 = await newClient(a, `annul-${uniqueSuffix()}@example.com`);
      const wait = randomUUID();
      await asApp(
        a,
        `INSERT INTO data_deletion_jobs (id, tenant_id, client_id, requested_by, execute_after) VALUES ($1, $2, $3, $4, now() + interval '7 days')`,
        [wait, a, c1, userA],
      );
      const cancelled = await dueDeletion(a, c2);
      await asApp(
        a,
        `UPDATE data_deletion_jobs SET status = 'cancelled', cancelled_at = now(), cancel_reason = 'requested' WHERE id = $1`,
        [cancelled],
      );
      expect(await worker.runNextDeletionJob()).toBeNull();
      expect(await asApp(a, 'SELECT 1 FROM clients WHERE id = $1', [c1])).toHaveLength(1);
      await asApp(
        a,
        `UPDATE data_deletion_jobs SET status = 'cancelled', cancelled_at = now(), cancel_reason = 'requested' WHERE id = $1`,
        [wait],
      );
    });

    it('gelijktijdige workers voeren één job één keer uit', async () => {
      const { clientId } = await richClient(a, `race-${uniqueSuffix()}@example.com`);
      const job = await dueDeletion(a, clientId);
      const workers = [0, 1, 2, 3].map(() => createWorkerDatabase(scratch.urls.worker));
      try {
        const results = await Promise.allSettled(workers.map((w) => w.runNextDeletionJob()));
        const ok = results.flatMap((r) => (r.status === 'fulfilled' && r.value ? [r.value] : []));
        expect(ok.filter((r) => r.jobId === job && r.outcome === 'executed')).toHaveLength(1);
        expect(results.filter((r) => r.status === 'rejected')).toHaveLength(0);
      } finally {
        await Promise.all(workers.map((w) => w.disconnect()));
      }
      expect(await asApp(a, 'SELECT 1 FROM clients WHERE id = $1', [clientId])).toHaveLength(0);
      expect(
        await asApp(a, `SELECT 1 FROM data_erasure_ledger WHERE job_id = $1`, [job]),
      ).toHaveLength(1);
      expect(
        await asApp(
          a,
          `SELECT 1 FROM audit_logs WHERE action = 'privacy.deletion.executed' AND target_id = $1`,
          [job],
        ),
      ).toHaveLength(1);
    });

    it('een fout rolt alles terug (niets half gewist), zet de job op failed met een foutcode en herkans daarna', async () => {
      const { clientId } = await richClient(a, `fout-${uniqueSuffix()}@example.com`);
      const job = await dueDeletion(a, clientId);
      await ownerRaw.query(
        `CREATE FUNCTION test_block_delete() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test: geblokkeerd'; END $$`,
      );
      await ownerRaw.query(
        `CREATE TRIGGER test_block BEFORE DELETE ON clients FOR EACH ROW EXECUTE FUNCTION test_block_delete()`,
      );
      try {
        await expect(worker.runNextDeletionJob()).rejects.toThrow();
      } finally {
        await ownerRaw.query(`DROP TRIGGER test_block ON clients`);
        await ownerRaw.query(`DROP FUNCTION test_block_delete()`);
      }
      // Niets gewist (ook de afspraken niet: scheduling draaide vóór het dossier), geen verwijderlijstrij.
      expect(await asApp(a, 'SELECT 1 FROM clients WHERE id = $1', [clientId])).toHaveLength(1);
      expect(
        await asApp(a, 'SELECT 1 FROM appointments WHERE client_id = $1', [clientId]),
      ).toHaveLength(1);
      expect(
        await asApp(a, 'SELECT 1 FROM data_erasure_ledger WHERE job_id = $1', [job]),
      ).toHaveLength(0);
      const failed = await asApp<{
        status: string;
        attempts: number;
        last_error_code: string;
        next_attempt_at: Date;
      }>(
        a,
        'SELECT status, attempts, last_error_code, next_attempt_at FROM data_deletion_jobs WHERE id = $1',
        [job],
      );
      expect(failed[0]).toMatchObject({ status: 'failed', attempts: 1 });
      expect(failed[0]?.last_error_code).toMatch(/^[a-z0-9_]+$/);
      expect(failed[0]?.next_attempt_at.getTime()).toBeGreaterThan(Date.now());
      // Nog niet aan de beurt voor een herkansing.
      expect(await worker.runNextDeletionJob()).toBeNull();
      await asOwner(
        a,
        `UPDATE data_deletion_jobs SET next_attempt_at = now() - interval '1 second' WHERE id = $1`,
        [job],
      );
      expect(await worker.runNextDeletionJob()).toMatchObject({ jobId: job, outcome: 'executed' });
      expect(await asApp(a, 'SELECT 1 FROM clients WHERE id = $1', [clientId])).toHaveLength(0);
    });

    it('de exportbestanden van de klant verdwijnen mee; export jobs verliezen de verwijzing', async () => {
      const { clientId } = await richClient(a, `exp-${uniqueSuffix()}@example.com`);
      const exportId = randomUUID();
      const exportFile = randomUUID();
      await asApp(
        a,
        `INSERT INTO data_export_jobs (id, tenant_id, client_id, requested_by) VALUES ($1, $2, $3, $4)`,
        [exportId, a, clientId, userA],
      );
      await asApp(
        a,
        `UPDATE data_export_jobs SET status = 'generating', started_at = now() WHERE id = $1`,
        [exportId],
      );
      await asApp(
        a,
        `INSERT INTO file_assets (id, tenant_id, purpose, owner_module, owner_ref, storage_key, mime_type, size_bytes, checksum, status, scan_result, scan_detail, scanned_at, original_name, uploaded_by_type, uploaded_by)
         VALUES ($1, $2, 'privacy_export', 'privacy', $3, $4, 'application/zip', 10, repeat('b', 64), 'available', 'clean', 'platform_generated', now(), 'gegevensexport.zip', 'user', $5)`,
        [exportFile, a, exportId, `tenants/${a}/files/${exportFile}-x`, userA],
      );
      await asApp(
        a,
        `UPDATE data_export_jobs SET status = 'ready', file_id = $2, ready_at = now(), expires_at = now() + interval '7 days' WHERE id = $1`,
        [exportId, exportFile],
      );
      const job = await dueDeletion(a, clientId);
      const run = await worker.runNextDeletionJob();
      expect(run?.jobId).toBe(job);
      expect(run?.fileIds).toContain(exportFile);
      const row = await asApp<{ status: string; client_id: string | null }>(
        a,
        'SELECT status, client_id FROM data_export_jobs WHERE id = $1',
        [exportId],
      );
      expect(row[0]).toEqual({ status: 'expired', client_id: null });
      expect(
        (await asApp(a, 'SELECT status FROM file_assets WHERE id = $1', [exportFile]))[0],
      ).toMatchObject({ status: 'deleted' });
    });
  });

  describe('verlopen exports', () => {
    it('privacy_expire_exports laat een verlopen export vervallen en markeert het bestand voor opruimen; een niet verlopen export blijft', async () => {
      const mk = async (expiresSql: string) => {
        const client = await newClient(a, `ex-${uniqueSuffix()}@example.com`, false);
        const id = randomUUID();
        const file = randomUUID();
        await asApp(
          a,
          `INSERT INTO data_export_jobs (id, tenant_id, client_id, requested_by) VALUES ($1, $2, $3, $4)`,
          [id, a, client, userA],
        );
        await asApp(
          a,
          `UPDATE data_export_jobs SET status = 'generating', started_at = now() WHERE id = $1`,
          [id],
        );
        await asApp(
          a,
          `INSERT INTO file_assets (id, tenant_id, purpose, owner_module, owner_ref, storage_key, mime_type, size_bytes, checksum, status, scan_result, scanned_at, uploaded_by_type, uploaded_by)
           VALUES ($1, $2, 'privacy_export', 'privacy', $3, $4, 'application/zip', 10, repeat('c', 64), 'available', 'clean', now(), 'user', $5)`,
          [file, a, id, `tenants/${a}/files/${file}-x`, userA],
        );
        await asApp(
          a,
          `UPDATE data_export_jobs SET status = 'ready', file_id = $2, ready_at = now() - interval '8 days', expires_at = ${expiresSql} WHERE id = $1`,
          [id, file],
        );
        return { id, file };
      };
      const old = await mk(`now() - interval '1 minute'`);
      const fresh = await mk(`now() + interval '1 day'`);
      expect(await worker.expireExportJobs()).toBe(1);
      expect(
        (await asApp(a, 'SELECT status FROM data_export_jobs WHERE id = $1', [old.id]))[0]?.status,
      ).toBe('expired');
      expect(
        (await asApp(a, 'SELECT status FROM data_export_jobs WHERE id = $1', [fresh.id]))[0]
          ?.status,
      ).toBe('ready');
      expect(
        (await asApp(a, 'SELECT status FROM file_assets WHERE id = $1', [old.file]))[0]?.status,
      ).toBe('deleted');
      expect(
        await asApp(
          a,
          `SELECT 1 FROM outbox_events WHERE event_type = 'files.file.deleted' AND payload->>'fileId' = $1`,
          [old.file],
        ),
      ).toHaveLength(1);
      expect(await worker.expireExportJobs()).toBe(0);
    });
  });

  describe('auditlog blijft append-only, behalve de pseudonimisering', () => {
    it('niemand kan een auditregel wijzigen of verwijderen; de eigenaar buiten de pseudonimiseerfunctie ook niet', async () => {
      await expect(asApp(a, `UPDATE audit_logs SET action = 'x'`)).rejects.toThrow(
        /permission denied/i,
      );
      await expect(asApp(a, `DELETE FROM audit_logs`)).rejects.toThrow(/permission denied/i);
      await expect(asOwner(a, `UPDATE audit_logs SET action = 'x'`)).rejects.toThrow(/append-only/);
      await expect(asOwner(a, `UPDATE audit_logs SET target_id = NULL`)).rejects.toThrow(
        /append-only/,
      );
      // Zelfs met de vlag mag de eigenaar geen andere kolom wijzigen.
      const c = await ownerRaw.connect();
      try {
        await c.query('BEGIN');
        await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [a]);
        await c.query(`SELECT set_config('app.audit_pseudonymize', 'on', true)`);
        await expect(c.query(`UPDATE audit_logs SET action = 'x'`)).rejects.toThrow(/append-only/);
        await c.query('ROLLBACK');
      } finally {
        c.release();
      }
    });

    it('de vlag helpt de app-rol niet', async () => {
      await expect(
        asApp(a, `SELECT set_config('app.audit_pseudonymize', 'on', true)`),
      ).resolves.toBeDefined();
      await expect(asApp(a, `UPDATE audit_logs SET metadata = '{}'`)).rejects.toThrow(
        /permission denied/i,
      );
    });
  });
});
