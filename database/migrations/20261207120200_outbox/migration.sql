-- CreateTable
CREATE TABLE "outbox_events" (
    "id" UUID NOT NULL,
    "tenant_id" UUID,
    "event_type" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "payload" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMPTZ(6),

    CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "outbox_events_processed_at_created_at_idx" ON "outbox_events"("processed_at", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "outbox_events_tenant_id_id_key" ON "outbox_events"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "outbox_events" ADD CONSTRAINT "outbox_events_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Handgeschreven onderdeel. Transactionele outbox (SAAS_ARCHITECTURE.md §3.3, D-072, D-073).
-- Soort: tenant, met optionele `tenant_id`. Modules schrijven een event in dezelfde transactie als
-- de toestandswijziging; de relay in services/workers leest ze alle ondernemingen door.
-- ---------------------------------------------------------------------------

ALTER TABLE "outbox_events"
  ADD CONSTRAINT "outbox_events_event_type_not_blank_check" CHECK (btrim("event_type") <> ''),
  ADD CONSTRAINT "outbox_events_version_check" CHECK ("version" >= 1);

-- Applicatierol: alleen toevoegen en lezen (eigen rijen). Verwerken (processed_at) loopt via de
-- functies hieronder, zodat een module events niet kan wijzigen of verwijderen.
REVOKE ALL ON TABLE "outbox_events" FROM PUBLIC;
GRANT SELECT, INSERT ON TABLE "outbox_events" TO livcoach_app;

ALTER TABLE "outbox_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "outbox_events" FORCE ROW LEVEL SECURITY;

CREATE POLICY "tenant_select" ON "outbox_events"
  AS PERMISSIVE FOR SELECT TO livcoach_app
  USING ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY "tenant_insert" ON "outbox_events"
  AS PERMISSIVE FOR INSERT TO livcoach_app
  WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);

-- De relay werkt over alle ondernemingen heen en kan dus niet binnen één tenantcontext lopen. Twee
-- SECURITY DEFINER-functies (eigenaar, vaste search_path) doen alleen dit: onverwerkte events
-- vergrendelen (FOR UPDATE SKIP LOCKED) en als verwerkt markeren. De eigenaar krijgt daarvoor eigen,
-- beperkte policies; migraties lezen of schrijven deze tabel niet.
CREATE POLICY "relay_definer_select" ON "outbox_events"
  AS PERMISSIVE FOR SELECT TO livcoach_owner USING (true);
CREATE POLICY "relay_definer_update" ON "outbox_events"
  AS PERMISSIVE FOR UPDATE TO livcoach_owner USING (true) WITH CHECK (true);

-- Let op: de aanroeper moet de transactie open houden tot de events zijn doorgegeven; de
-- vergrendeling geldt tot COMMIT. `payload.secret` (versleutelde geheimen, zoals een
-- uitnodigingstoken voor de mail) wordt bij het markeren verwijderd.
CREATE FUNCTION "claim_outbox_events"(p_limit integer)
RETURNS TABLE (id uuid, tenant_id uuid, event_type text, version integer, payload jsonb, created_at timestamptz)
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT e.id, e.tenant_id, e.event_type, e.version, e.payload, e.created_at
  FROM public.outbox_events e
  WHERE e.processed_at IS NULL
  ORDER BY e.created_at, e.id
  LIMIT least(greatest(p_limit, 1), 500)
  FOR UPDATE SKIP LOCKED
$$;

CREATE FUNCTION "mark_outbox_events_processed"(p_ids uuid[])
RETURNS integer
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  WITH done AS (
    UPDATE public.outbox_events e
    SET processed_at = now(), payload = e.payload - 'secret'
    WHERE e.id = ANY (p_ids) AND e.processed_at IS NULL
    RETURNING 1
  )
  SELECT count(*)::integer FROM done
$$;

REVOKE ALL ON FUNCTION "claim_outbox_events"(integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION "mark_outbox_events_processed"(uuid[]) FROM PUBLIC;
-- Alleen de aparte relayrol (least privilege): de API-rol kan geen events van andere ondernemingen
-- claimen of markeren. `livcoach_worker` heeft verder geen enkele tabelgrant (D-128).
GRANT EXECUTE ON FUNCTION "claim_outbox_events"(integer) TO livcoach_worker;
GRANT EXECUTE ON FUNCTION "mark_outbox_events_processed"(uuid[]) TO livcoach_worker;
