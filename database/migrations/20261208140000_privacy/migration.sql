-- Module Privacy (P2.5, D-124, D-136): inzage (export) en verwijdering van klantgegevens.
-- Tabellen (gegenereerd door Prisma uit schema.prisma) en daarna het handgeschreven deel.

-- CreateTable
CREATE TABLE "data_export_jobs" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "client_id" UUID,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "file_id" UUID,
    "requested_by" UUID NOT NULL,
    "requested_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMPTZ(6),
    "ready_at" TIMESTAMPTZ(6),
    "expires_at" TIMESTAMPTZ(6),
    "expired_at" TIMESTAMPTZ(6),
    "error_code" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "data_export_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "data_deletion_jobs" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "client_id" UUID,
    "scope" TEXT NOT NULL DEFAULT 'client',
    "status" TEXT NOT NULL DEFAULT 'scheduled',
    "requested_by" UUID NOT NULL,
    "requested_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "execute_after" TIMESTAMPTZ(6) NOT NULL,
    "cancelled_at" TIMESTAMPTZ(6),
    "cancelled_by" UUID,
    "cancel_reason" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(6),
    "last_error_code" TEXT,
    "executed_at" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),
    "file_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
    "result" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "data_deletion_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "data_erasure_ledger" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "client_ref" TEXT NOT NULL,
    "erased_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(6),
    "counts" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "data_erasure_ledger_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "data_export_jobs_tenant_id_client_id_requested_at_idx" ON "data_export_jobs"("tenant_id", "client_id", "requested_at");
CREATE UNIQUE INDEX "data_export_jobs_tenant_id_id_key" ON "data_export_jobs"("tenant_id", "id");
CREATE INDEX "data_deletion_jobs_tenant_id_client_id_idx" ON "data_deletion_jobs"("tenant_id", "client_id");
CREATE INDEX "data_deletion_jobs_status_execute_after_idx" ON "data_deletion_jobs"("status", "execute_after");
CREATE UNIQUE INDEX "data_deletion_jobs_tenant_id_id_key" ON "data_deletion_jobs"("tenant_id", "id");
CREATE UNIQUE INDEX "data_erasure_ledger_tenant_id_id_key" ON "data_erasure_ledger"("tenant_id", "id");
CREATE UNIQUE INDEX "data_erasure_ledger_tenant_id_job_id_key" ON "data_erasure_ledger"("tenant_id", "job_id");

-- ---------------------------------------------------------------------------
-- Handgeschreven onderdeel. Zie DATABASE_DESIGN.md en SECURITY_PRIVACY.md §7, §8 en §14. Soort: tenant.
--
-- `client_id` verwijst naar het dossier met ON DELETE SET NULL (client_id): het wissen van een klant
-- (`crm_erase_client`) laat de verwijzing in beide jobtabellen vervallen. De verwijderlijst
-- (`data_erasure_ledger`) bevat nooit een klant-id, alleen een SHA-256 over `tenant_id:client_id`.
-- Platformrol, workerrol en leesrol hebben geen enkele tabelgrant (D-061, D-111, D-128): de worker werkt
-- uitsluitend via de SECURITY DEFINER-functies onderaan.
-- ---------------------------------------------------------------------------

ALTER TABLE "data_export_jobs"
  ADD CONSTRAINT "data_export_jobs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "data_export_jobs_tenant_id_client_id_fkey" FOREIGN KEY ("tenant_id", "client_id")
    REFERENCES "clients"("tenant_id", "id") ON DELETE SET NULL ("client_id") ON UPDATE CASCADE,
  ADD CONSTRAINT "data_export_jobs_tenant_id_file_id_fkey" FOREIGN KEY ("tenant_id", "file_id")
    REFERENCES "file_assets"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "data_export_jobs_status_check"
    CHECK ("status" IN ('queued', 'generating', 'ready', 'failed', 'expired')),
  ADD CONSTRAINT "data_export_jobs_ready_check"
    CHECK ("status" <> 'ready' OR ("file_id" IS NOT NULL AND "expires_at" IS NOT NULL AND "ready_at" IS NOT NULL)),
  ADD CONSTRAINT "data_export_jobs_client_check"
    CHECK ("client_id" IS NOT NULL OR "status" IN ('failed', 'expired')),
  ADD CONSTRAINT "data_export_jobs_error_code_check"
    CHECK ("error_code" IS NULL OR "error_code" ~ '^[a-z0-9_]{1,64}$');

ALTER TABLE "data_deletion_jobs"
  ADD CONSTRAINT "data_deletion_jobs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "data_deletion_jobs_tenant_id_client_id_fkey" FOREIGN KEY ("tenant_id", "client_id")
    REFERENCES "clients"("tenant_id", "id") ON DELETE SET NULL ("client_id") ON UPDATE CASCADE,
  ADD CONSTRAINT "data_deletion_jobs_scope_check" CHECK ("scope" = 'client'),
  ADD CONSTRAINT "data_deletion_jobs_status_check"
    CHECK ("status" IN ('scheduled', 'cancelled', 'purging', 'completed', 'failed')),
  ADD CONSTRAINT "data_deletion_jobs_execute_after_check" CHECK ("execute_after" >= "requested_at"),
  ADD CONSTRAINT "data_deletion_jobs_attempts_check" CHECK ("attempts" BETWEEN 0 AND 100),
  ADD CONSTRAINT "data_deletion_jobs_cancelled_check"
    CHECK (("status" = 'cancelled') = ("cancelled_at" IS NOT NULL)),
  ADD CONSTRAINT "data_deletion_jobs_completed_check"
    CHECK (("status" = 'completed') = ("completed_at" IS NOT NULL)),
  -- Zolang een verwijdering gepland of herkanst wordt, hoort de klant nog te bestaan; daarna is de verwijzing weg.
  ADD CONSTRAINT "data_deletion_jobs_client_check"
    CHECK ("client_id" IS NOT NULL OR "status" IN ('cancelled', 'purging', 'completed', 'failed')),
  ADD CONSTRAINT "data_deletion_jobs_error_code_check"
    CHECK ("last_error_code" IS NULL OR "last_error_code" ~ '^[a-z0-9_]{1,64}$'),
  ADD CONSTRAINT "data_deletion_jobs_cancel_reason_check"
    CHECK ("cancel_reason" IS NULL OR "cancel_reason" IN ('requested', 'client_not_archived'));

ALTER TABLE "data_erasure_ledger"
  ADD CONSTRAINT "data_erasure_ledger_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "data_erasure_ledger_client_ref_check" CHECK ("client_ref" ~ '^[0-9a-f]{64}$');

-- Hooguit één lopende export en één lopende verwijdering per klant.
CREATE UNIQUE INDEX "data_export_jobs_active_key" ON "data_export_jobs"("tenant_id", "client_id")
  WHERE "status" IN ('queued', 'generating');
CREATE UNIQUE INDEX "data_deletion_jobs_active_key" ON "data_deletion_jobs"("tenant_id", "client_id")
  WHERE "status" IN ('scheduled', 'purging', 'failed');

-- Bestanden: de export-ZIP is een `file_asset` met doel `privacy_export`, eigenaarmodule `privacy` en
-- `owner_ref` = de exportjob. Het platform maakt dit bestand zelf (uit reeds gescande documenten): het wordt
-- direct `available` geregistreerd met `scan_detail = 'platform_generated'`.
ALTER TABLE "file_assets"
  DROP CONSTRAINT "file_assets_purpose_check",
  DROP CONSTRAINT "file_assets_owner_module_check";
ALTER TABLE "file_assets"
  ADD CONSTRAINT "file_assets_purpose_check"
    CHECK ("purpose" IN ('tenant_logo', 'document', 'client_document', 'privacy_export')),
  ADD CONSTRAINT "file_assets_owner_module_check"
    CHECK ("owner_module" IN ('tenants', 'files', 'crm', 'privacy')),
  ADD CONSTRAINT "file_assets_privacy_export_check"
    CHECK (("purpose" = 'privacy_export') = ("owner_module" = 'privacy')
           AND ("purpose" <> 'privacy_export' OR "owner_ref" IS NOT NULL));

-- Bewaking van de levenscyclus (alle rollen, ook de eigenaar). De API-rol mag alleen de statussen die de
-- exportgeneratie nodig heeft; vervallen en afbreken (ready -> expired, wissen van de klant) alleen de eigenaar
-- (de SECURITY DEFINER-functies hieronder). De verwijzing naar de klant mag alleen vervallen (NULL worden).
CREATE FUNCTION "data_export_jobs_guard"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_owner boolean := current_user = 'livcoach_owner';
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'queued' OR NEW.file_id IS NOT NULL OR NEW.client_id IS NULL THEN
      RAISE EXCEPTION 'data_export_jobs: een nieuwe export is altijd queued, met klant en zonder bestand' USING ERRCODE = '23000';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'data_export_jobs: verwijderen is niet toegestaan' USING ERRCODE = '23000';
  END IF;
  IF NEW.id <> OLD.id OR NEW.tenant_id <> OLD.tenant_id OR NEW.requested_by <> OLD.requested_by
     OR NEW.requested_at <> OLD.requested_at OR NEW.created_at <> OLD.created_at
     OR (NEW.client_id IS DISTINCT FROM OLD.client_id AND NEW.client_id IS NOT NULL) THEN
    RAISE EXCEPTION 'data_export_jobs: onveranderlijk veld gewijzigd' USING ERRCODE = '23000';
  END IF;
  IF OLD.status = 'expired' AND NEW.status <> 'expired' THEN
    RAISE EXCEPTION 'data_export_jobs: een vervallen export is niet te herstellen' USING ERRCODE = '23000';
  END IF;
  IF NEW.status <> OLD.status AND NOT (
       (OLD.status = 'queued'     AND NEW.status IN ('generating', 'failed'))
    OR (OLD.status = 'generating' AND NEW.status IN ('ready', 'failed'))
    OR (v_owner AND OLD.status IN ('queued', 'generating', 'failed', 'ready') AND NEW.status = 'expired')
  ) THEN
    RAISE EXCEPTION 'data_export_jobs: statusovergang % -> % is niet toegestaan', OLD.status, NEW.status
      USING ERRCODE = '23000';
  END IF;
  IF OLD.file_id IS NOT NULL AND NEW.file_id IS DISTINCT FROM OLD.file_id THEN
    RAISE EXCEPTION 'data_export_jobs: file_id is onveranderlijk' USING ERRCODE = '23000';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "data_export_jobs_guard" BEFORE INSERT OR UPDATE OR DELETE ON "data_export_jobs"
  FOR EACH ROW EXECUTE FUNCTION "data_export_jobs_guard"();

CREATE FUNCTION "data_deletion_jobs_guard"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_owner boolean := current_user = 'livcoach_owner';
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'scheduled' OR NEW.client_id IS NULL OR NEW.attempts <> 0 OR NEW.executed_at IS NOT NULL
       OR cardinality(NEW.file_ids) <> 0 THEN
      RAISE EXCEPTION 'data_deletion_jobs: een nieuwe verwijdering is altijd scheduled, met klant en zonder uitvoering' USING ERRCODE = '23000';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'data_deletion_jobs: verwijderen is niet toegestaan' USING ERRCODE = '23000';
  END IF;
  IF NEW.id <> OLD.id OR NEW.tenant_id <> OLD.tenant_id OR NEW.requested_by <> OLD.requested_by
     OR NEW.requested_at <> OLD.requested_at OR NEW.execute_after <> OLD.execute_after
     OR NEW.scope <> OLD.scope OR NEW.created_at <> OLD.created_at
     OR (NEW.client_id IS DISTINCT FROM OLD.client_id AND NEW.client_id IS NOT NULL) THEN
    RAISE EXCEPTION 'data_deletion_jobs: onveranderlijk veld gewijzigd' USING ERRCODE = '23000';
  END IF;
  IF OLD.status IN ('cancelled', 'completed') AND NEW.status <> OLD.status THEN
    RAISE EXCEPTION 'data_deletion_jobs: een afgesloten verwijdering is niet te wijzigen' USING ERRCODE = '23000';
  END IF;
  IF NEW.status <> OLD.status AND NOT (
       (OLD.status = 'scheduled' AND NEW.status = 'cancelled')
    OR (v_owner AND OLD.status IN ('scheduled', 'failed') AND NEW.status IN ('purging', 'failed'))
    OR (v_owner AND OLD.status = 'purging' AND NEW.status = 'completed')
  ) THEN
    RAISE EXCEPTION 'data_deletion_jobs: statusovergang % -> % is niet toegestaan', OLD.status, NEW.status
      USING ERRCODE = '23000';
  END IF;
  -- Uitvoering, herkansing en afronding zijn voorbehouden aan de eigenaar (de definer-functies).
  IF NOT v_owner AND (NEW.attempts <> OLD.attempts OR NEW.next_attempt_at IS DISTINCT FROM OLD.next_attempt_at
       OR NEW.last_error_code IS DISTINCT FROM OLD.last_error_code OR NEW.executed_at IS DISTINCT FROM OLD.executed_at
       OR NEW.completed_at IS DISTINCT FROM OLD.completed_at OR NEW.file_ids <> OLD.file_ids
       OR NEW.result IS DISTINCT FROM OLD.result) THEN
    RAISE EXCEPTION 'data_deletion_jobs: uitvoeringsvelden zijn alleen voor het verwijderproces' USING ERRCODE = '23000';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "data_deletion_jobs_guard" BEFORE INSERT OR UPDATE OR DELETE ON "data_deletion_jobs"
  FOR EACH ROW EXECUTE FUNCTION "data_deletion_jobs_guard"();

-- Rechten: expliciet per tabel per rol, geen DEFAULT PRIVILEGES. -----------------------------------
REVOKE ALL ON TABLE "data_export_jobs", "data_deletion_jobs", "data_erasure_ledger" FROM PUBLIC;
GRANT SELECT, INSERT ON TABLE "data_export_jobs" TO livcoach_app;
GRANT UPDATE ("status", "file_id", "started_at", "ready_at", "expires_at", "error_code", "updated_at")
  ON TABLE "data_export_jobs" TO livcoach_app;
GRANT SELECT, INSERT ON TABLE "data_deletion_jobs" TO livcoach_app;
GRANT UPDATE ("status", "cancelled_at", "cancelled_by", "cancel_reason", "updated_at")
  ON TABLE "data_deletion_jobs" TO livcoach_app;
GRANT SELECT ON TABLE "data_erasure_ledger" TO livcoach_app;
-- livcoach_platform, livcoach_worker, livcoach_readonly: bewust niets op deze tabellen.

-- RLS: aan, geforceerd, `tenant_isolation` voor de applicatierol (DATABASE_DESIGN.md §3.2). -----------
DO $rls$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['data_export_jobs', 'data_deletion_jobs', 'data_erasure_ledger']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY "tenant_isolation" ON %I AS PERMISSIVE FOR ALL TO livcoach_app
      USING      ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
    -- De definer-functies (eigenaar) werken binnen de tenantcontext die de worker of de functie zet.
    EXECUTE format($p$CREATE POLICY "privacy_definer" ON %I AS PERMISSIVE FOR ALL TO livcoach_owner
      USING      ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  END LOOP;
END
$rls$;

-- Claimen over alle ondernemingen heen (zoals `claim_outbox_events`): alleen lezen en vergrendelen van jobs
-- die aan de beurt kunnen zijn. Schrijven kan de eigenaar alleen binnen een tenantcontext (`privacy_definer`).
CREATE POLICY "claim_definer_select" ON "data_deletion_jobs" AS PERMISSIVE FOR SELECT TO livcoach_owner USING (true);
CREATE POLICY "claim_definer_update" ON "data_deletion_jobs" AS PERMISSIVE FOR UPDATE TO livcoach_owner
  USING ("status" IN ('scheduled', 'failed', 'purging')) WITH CHECK (false);
CREATE POLICY "claim_definer_select" ON "data_export_jobs" AS PERMISSIVE FOR SELECT TO livcoach_owner USING (true);
CREATE POLICY "claim_definer_update" ON "data_export_jobs" AS PERMISSIVE FOR UPDATE TO livcoach_owner
  USING ("status" = 'ready') WITH CHECK (false);

-- Bestanden: de eigenaar mag de export-ZIP (doel `privacy_export`) als verwijderd markeren; het wissen van de
-- bestandsmetadata van klantdocumenten gebeurt pas nadat het object is opgeruimd (`purged_at`). De selectie en
-- update van `client_document` bestaan al (`erase_definer_select` en `erase_definer_update`).
CREATE POLICY "privacy_definer_select" ON "file_assets" AS PERMISSIVE FOR SELECT TO livcoach_owner
  USING ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid AND "purpose" = 'privacy_export');
CREATE POLICY "privacy_definer_update" ON "file_assets" AS PERMISSIVE FOR UPDATE TO livcoach_owner
  USING ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid AND "purpose" = 'privacy_export')
  WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid AND "purpose" = 'privacy_export');
CREATE POLICY "privacy_definer_delete" ON "file_assets" AS PERMISSIVE FOR DELETE TO livcoach_owner
  USING ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
         AND "purpose" = 'client_document' AND "status" = 'deleted' AND "purged_at" IS NOT NULL);
CREATE POLICY "privacy_definer_select" ON "file_access_grants" AS PERMISSIVE FOR SELECT TO livcoach_owner
  USING ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY "privacy_definer_delete" ON "file_access_grants" AS PERMISSIVE FOR DELETE TO livcoach_owner
  USING ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);

-- Auditlog: de eigenaar schrijft de afhandeling (zonder persoonsgegevens) en mag, alleen binnen de
-- pseudonimiseerfunctie (trigger hieronder), `target_id` en `metadata` van bestaande rijen neutraliseren.
CREATE POLICY "privacy_definer_insert" ON "audit_logs" AS PERMISSIVE FOR INSERT TO livcoach_owner
  WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    AND "action" IN ('privacy.deletion.executed', 'privacy.deletion.failed', 'privacy.deletion.aborted',
                     'privacy.deletion.completed', 'privacy.export.expired', 'files.file.deleted'));
CREATE POLICY "privacy_definer_select" ON "audit_logs" AS PERMISSIVE FOR SELECT TO livcoach_owner
  USING ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY "privacy_definer_update" ON "audit_logs" AS PERMISSIVE FOR UPDATE TO livcoach_owner
  USING ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY "privacy_definer_select" ON "security_events" AS PERMISSIVE FOR SELECT TO livcoach_owner
  USING ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY "privacy_definer_update" ON "security_events" AS PERMISSIVE FOR UPDATE TO livcoach_owner
  USING ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);

-- Append-only vangnet met één uitzondering: de eigenaar mag, met de transactielokale vlag
-- `app.audit_pseudonymize = on` (alleen gezet door `privacy_pseudonymize_client_audit`), uitsluitend
-- `target_id` en `metadata` van audit_logs en `metadata` van security_events wijzigen. DELETE, TRUNCATE en elke
-- andere kolom blijven verboden.
CREATE OR REPLACE FUNCTION "audit_append_only"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND current_user = 'livcoach_owner'
     AND current_setting('app.audit_pseudonymize', true) = 'on' THEN
    IF TG_TABLE_NAME = 'audit_logs'
       AND (to_jsonb(NEW) - 'target_id' - 'metadata') = (to_jsonb(OLD) - 'target_id' - 'metadata') THEN
      RETURN NEW;
    END IF;
    IF TG_TABLE_NAME = 'security_events' AND (to_jsonb(NEW) - 'metadata') = (to_jsonb(OLD) - 'metadata') THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END
$$;

-- Hulpfunctie: haalt persoonsgegevens uit auditmetadata (recursief, op sleutelnaam).
CREATE FUNCTION "privacy_scrub_json"(p_value jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  r jsonb;
  k text;
  v jsonb;
BEGIN
  IF jsonb_typeof(p_value) = 'object' THEN
    r := '{}'::jsonb;
    FOR k, v IN SELECT * FROM jsonb_each(p_value) LOOP
      IF k ~* '^(e-?mail|first_?name|last_?name|full_?name|name|display_?name|phone|address.*|postal_?code|city|date_?of_?birth|body|note)$' THEN
        CONTINUE;
      END IF;
      r := r || jsonb_build_object(k, public.privacy_scrub_json(v));
    END LOOP;
    RETURN r;
  ELSIF jsonb_typeof(p_value) = 'array' THEN
    SELECT coalesce(jsonb_agg(public.privacy_scrub_json(x)), '[]'::jsonb) INTO r FROM jsonb_array_elements(p_value) x;
    RETURN r;
  END IF;
  RETURN p_value;
END
$$;
REVOKE ALL ON FUNCTION "privacy_scrub_json"(jsonb) FROM PUBLIC;

-- Pseudonimiseert de verwijzingen naar één klant in de auditlog en de beveiligingsgebeurtenissen van de huidige
-- tenantcontext, in de aanroepende transactie: `target_id` en elke vermelding van het klant-id in `metadata`
-- worden de neutrale aanduiding 00000000-0000-0000-0000-000000000000; persoonsgegevens in die metadata (naam,
-- e-mail, telefoon, adres) en het opgegeven e-mailadres worden verwijderd. Geeft de aantallen terug.
CREATE FUNCTION "privacy_pseudonymize_client_audit"(p_client_id uuid, p_email text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
  v_nil constant uuid := '00000000-0000-0000-0000-000000000000';
  v_id text := p_client_id::text;
  v_mail text := nullif(btrim(lower(coalesce(p_email, ''))), '');
  -- Het e-mailadres als letterlijk (ge-escaped) patroon.
  v_mail_re text := regexp_replace(nullif(btrim(lower(coalesce(p_email, ''))), ''), '([.+*?()\[\]{}|\\^$])', '\\\1', 'g');
  n_audit int; n_events int;
BEGIN
  IF v_tenant IS NULL THEN
    RAISE EXCEPTION 'privacy_pseudonymize_client_audit: geen tenantcontext' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM set_config('app.audit_pseudonymize', 'on', true);
  UPDATE public.audit_logs a SET
    target_id = CASE WHEN a.target_id = p_client_id THEN v_nil ELSE a.target_id END,
    metadata = public.privacy_scrub_json(
      CASE WHEN v_mail IS NULL THEN regexp_replace(a.metadata::text, v_id, v_nil::text, 'gi')
           ELSE regexp_replace(regexp_replace(a.metadata::text, v_id, v_nil::text, 'gi'), v_mail_re, '[gewist]', 'gi')
      END::jsonb)
  WHERE a.tenant_id = v_tenant
    AND (a.target_id = p_client_id OR position(v_id in lower(a.metadata::text)) > 0
         OR (v_mail IS NOT NULL AND position(v_mail in lower(a.metadata::text)) > 0));
  GET DIAGNOSTICS n_audit = ROW_COUNT;
  UPDATE public.security_events s SET
    metadata = public.privacy_scrub_json(
      CASE WHEN v_mail IS NULL THEN regexp_replace(s.metadata::text, v_id, v_nil::text, 'gi')
           ELSE regexp_replace(regexp_replace(s.metadata::text, v_id, v_nil::text, 'gi'), v_mail_re, '[gewist]', 'gi')
      END::jsonb)
  WHERE s.tenant_id = v_tenant
    AND (position(v_id in lower(s.metadata::text)) > 0
         OR (v_mail IS NOT NULL AND position(v_mail in lower(s.metadata::text)) > 0));
  GET DIAGNOSTICS n_events = ROW_COUNT;
  PERFORM set_config('app.audit_pseudonymize', 'off', true);
  RETURN jsonb_build_object('audit_logs', n_audit, 'security_events', n_events);
END
$$;
REVOKE ALL ON FUNCTION "privacy_pseudonymize_client_audit"(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "privacy_pseudonymize_client_audit"(uuid, text) TO livcoach_worker;

-- Claimt de volgende verwijdering die aan de beurt is: gepland en verlopen, of mislukt met een herkansing
-- (maximaal 5 pogingen). `FOR UPDATE SKIP LOCKED`: gelijktijdige workers krijgen nooit dezelfde job. De aanroeper
-- houdt de transactie open en voert in dezelfde transactie `privacy_execute_deletion_job` uit; de vergrendeling
-- geldt tot COMMIT. Over alle ondernemingen heen, zoals `claim_outbox_events`.
CREATE FUNCTION "privacy_claim_deletion_job"()
RETURNS TABLE (job_id uuid, job_tenant_id uuid, job_attempts integer)
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT j.id, j.tenant_id, j.attempts
  FROM public.data_deletion_jobs j
  WHERE j.client_id IS NOT NULL
    AND ((j.status = 'scheduled' AND j.execute_after <= now())
      OR (j.status = 'failed' AND j.attempts < 5 AND j.next_attempt_at <= now()))
  ORDER BY j.execute_after, j.id
  LIMIT 1
  FOR UPDATE SKIP LOCKED
$$;
REVOKE ALL ON FUNCTION "privacy_claim_deletion_job"() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "privacy_claim_deletion_job"() TO livcoach_worker;

-- Voert één geclaimde verwijdering uit, atomair in één transactie: eerst de afspraken (Scheduling), dan het
-- dossier (CRM), daarna de pseudonimisering van de auditlog, de verwijderlijst en de jobstatus `purging`. Een fout
-- rolt alles terug (nooit half gewist zonder status). De aanroeper zet `app.tenant_id` (de tenant van de job).
-- Is de klant intussen niet meer gearchiveerd, dan wordt de job geannuleerd (`client_not_archived`) en wordt er
-- niets gewist. De exportbestanden van de klant worden ook als verwijderd gemarkeerd. De job wordt pas
-- `completed` door `privacy_finalize_deletion_jobs`, nadat de objecten in de opslag weg zijn.
CREATE FUNCTION "privacy_execute_deletion_job"(p_job_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
  j public.data_deletion_jobs%ROWTYPE;
  c public.clients%ROWTYPE;
  v_sched jsonb; v_crm jsonb; v_audit jsonb; v_counts jsonb;
  v_files uuid[]; v_export_files uuid[]; r record;
BEGIN
  IF v_tenant IS NULL THEN
    RAISE EXCEPTION 'privacy_execute_deletion_job: geen tenantcontext' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO j FROM public.data_deletion_jobs d WHERE d.id = p_job_id AND d.tenant_id = v_tenant FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'privacy_execute_deletion_job: job niet gevonden' USING ERRCODE = 'no_data_found';
  END IF;
  IF j.status NOT IN ('scheduled', 'failed') OR j.execute_after > now() OR j.client_id IS NULL THEN
    RAISE EXCEPTION 'privacy_execute_deletion_job: job is niet uitvoerbaar' USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  SELECT * INTO c FROM public.clients x WHERE x.tenant_id = v_tenant AND x.id = j.client_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'privacy_execute_deletion_job: klant niet gevonden' USING ERRCODE = 'no_data_found';
  END IF;
  IF c.archived_at IS NULL THEN
    UPDATE public.data_deletion_jobs SET status = 'cancelled', cancelled_at = now(),
      cancel_reason = 'client_not_archived', updated_at = now() WHERE id = j.id;
    INSERT INTO public.audit_logs (id, tenant_id, actor_type, action, target_type, target_id, metadata)
    VALUES (uuidv7(), v_tenant, 'system', 'privacy.deletion.aborted', 'deletion_job', j.id,
      jsonb_build_object('reason', 'client_not_archived'));
    RETURN jsonb_build_object('outcome', 'aborted');
  END IF;

  -- Exportbestanden van deze klant bevatten zijn gegevens: ook die gaan weg.
  v_export_files := ARRAY[]::uuid[];
  FOR r IN SELECT e.id, e.file_id FROM public.data_export_jobs e
           WHERE e.tenant_id = v_tenant AND e.client_id = j.client_id AND e.status <> 'expired' FOR UPDATE
  LOOP
    IF r.file_id IS NOT NULL THEN
      WITH gone AS (
        UPDATE public.file_assets f SET status = 'deleted', deleted_at = now()
        WHERE f.tenant_id = v_tenant AND f.id = r.file_id AND f.purpose = 'privacy_export' AND f.status <> 'deleted'
        RETURNING f.id
      ), ev AS (
        INSERT INTO public.outbox_events (id, tenant_id, event_type, payload)
        SELECT uuidv7(), v_tenant, 'files.file.deleted', jsonb_build_object('fileId', g.id) FROM gone g RETURNING 1
      )
      INSERT INTO public.audit_logs (id, tenant_id, actor_type, action, target_type, target_id)
      SELECT uuidv7(), v_tenant, 'system', 'files.file.deleted', 'file', g.id FROM gone g;
      v_export_files := v_export_files || r.file_id;
    END IF;
    UPDATE public.data_export_jobs SET status = 'expired', expired_at = now(), updated_at = now() WHERE id = r.id;
  END LOOP;

  -- Eerst de status: het wissen van de klant laat `client_id` van deze job vervallen (ON DELETE SET NULL), en dat
  -- is alleen toegestaan voor een job die al `purging` is (`data_deletion_jobs_client_check`).
  UPDATE public.data_deletion_jobs SET status = 'purging', executed_at = now(), updated_at = now() WHERE id = j.id;
  v_sched := public.scheduling_erase_client(j.client_id);
  v_crm := public.crm_erase_client(j.client_id);
  v_files := ARRAY(SELECT jsonb_array_elements_text(v_crm -> 'file_ids')::uuid) || v_export_files;
  v_audit := public.privacy_pseudonymize_client_audit(j.client_id, c.email_normalized);
  v_counts := (v_crm - 'file_ids') || v_sched || jsonb_build_object('export_files', cardinality(v_export_files))
              || jsonb_build_object('audit', v_audit);

  INSERT INTO public.data_erasure_ledger (id, tenant_id, job_id, client_ref, counts)
  VALUES (uuidv7(), v_tenant, j.id,
    encode(sha256(convert_to(v_tenant::text || ':' || j.client_id::text, 'UTF8')), 'hex'), v_counts);
  -- `client_id` is door de foreign key al NULL geworden (ON DELETE SET NULL); expliciet voor de duidelijkheid.
  UPDATE public.data_deletion_jobs SET client_id = NULL,
    file_ids = v_files, result = v_counts, last_error_code = NULL, next_attempt_at = NULL, updated_at = now()
  WHERE id = j.id;
  INSERT INTO public.audit_logs (id, tenant_id, actor_type, action, target_type, target_id, metadata)
  VALUES (uuidv7(), v_tenant, 'system', 'privacy.deletion.executed', 'deletion_job', j.id,
    jsonb_build_object('counts', v_counts, 'files', cardinality(v_files)));
  RETURN jsonb_build_object('outcome', 'executed', 'counts', v_counts, 'file_ids', to_jsonb(v_files));
END
$$;
REVOKE ALL ON FUNCTION "privacy_execute_deletion_job"(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "privacy_execute_deletion_job"(uuid) TO livcoach_worker;

-- Legt een mislukte uitvoering vast (na terugrollen van de uitvoer-transactie): status `failed`, teller omhoog,
-- volgende poging na een oplopende wachttijd, maximaal 5 pogingen. Alleen een foutcode, nooit foutteksten (die
-- kunnen gegevens bevatten). De aanroeper zet `app.tenant_id`.
CREATE FUNCTION "privacy_fail_deletion_job"(p_job_id uuid, p_error_code text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
  j public.data_deletion_jobs%ROWTYPE;
  v_code text := CASE WHEN p_error_code ~ '^[a-z0-9_]{1,64}$' THEN p_error_code ELSE 'unknown' END;
  v_attempts int;
BEGIN
  IF v_tenant IS NULL THEN
    RAISE EXCEPTION 'privacy_fail_deletion_job: geen tenantcontext' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO j FROM public.data_deletion_jobs d WHERE d.id = p_job_id AND d.tenant_id = v_tenant FOR UPDATE;
  IF NOT FOUND OR j.status NOT IN ('scheduled', 'failed') THEN
    RAISE EXCEPTION 'privacy_fail_deletion_job: job niet gevonden of niet uitvoerbaar' USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  v_attempts := j.attempts + 1;
  UPDATE public.data_deletion_jobs SET status = 'failed', attempts = v_attempts, last_error_code = v_code,
    next_attempt_at = CASE WHEN v_attempts >= 5 THEN NULL ELSE now() + (interval '1 minute' * v_attempts * v_attempts) END,
    updated_at = now()
  WHERE id = j.id;
  INSERT INTO public.audit_logs (id, tenant_id, actor_type, action, target_type, target_id, metadata)
  VALUES (uuidv7(), v_tenant, 'system', 'privacy.deletion.failed', 'deletion_job', j.id,
    jsonb_build_object('attempts', v_attempts, 'error', v_code));
  RETURN jsonb_build_object('attempts', v_attempts, 'retry', v_attempts < 5);
END
$$;
REVOKE ALL ON FUNCTION "privacy_fail_deletion_job"(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "privacy_fail_deletion_job"(uuid, text) TO livcoach_worker;

-- Rondt verwijderingen af waarvan alle bestanden uit de opslag zijn (`purged_at` gezet door de opruimjob): wist de
-- bestandsmetadata van de klantdocumenten, zet de job op `completed` en de verwijderlijst op afgerond. Over alle
-- ondernemingen heen; zet per job zelf de tenantcontext. Geeft het aantal afgeronde jobs terug.
CREATE FUNCTION "privacy_finalize_deletion_jobs"() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  j public.data_deletion_jobs%ROWTYPE;
  n int := 0;
BEGIN
  FOR j IN SELECT * FROM public.data_deletion_jobs d WHERE d.status = 'purging' ORDER BY d.id FOR UPDATE SKIP LOCKED
  LOOP
    PERFORM set_config('app.tenant_id', j.tenant_id::text, true);
    IF NOT EXISTS (SELECT 1 FROM public.file_assets f
                   WHERE f.tenant_id = j.tenant_id AND f.id = ANY (j.file_ids) AND f.purged_at IS NULL) THEN
      DELETE FROM public.file_access_grants g WHERE g.tenant_id = j.tenant_id AND g.file_id = ANY (j.file_ids)
        AND g.file_id IN (SELECT f.id FROM public.file_assets f WHERE f.tenant_id = j.tenant_id
                          AND f.id = ANY (j.file_ids) AND f.purpose = 'client_document');
      DELETE FROM public.file_assets f WHERE f.tenant_id = j.tenant_id AND f.id = ANY (j.file_ids)
        AND f.purpose = 'client_document' AND f.status = 'deleted' AND f.purged_at IS NOT NULL;
      UPDATE public.data_deletion_jobs SET status = 'completed', completed_at = now(), updated_at = now() WHERE id = j.id;
      UPDATE public.data_erasure_ledger SET completed_at = now() WHERE tenant_id = j.tenant_id AND job_id = j.id;
      INSERT INTO public.audit_logs (id, tenant_id, actor_type, action, target_type, target_id)
      VALUES (uuidv7(), j.tenant_id, 'system', 'privacy.deletion.completed', 'deletion_job', j.id);
      n := n + 1;
    END IF;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
  RETURN n;
END
$$;
REVOKE ALL ON FUNCTION "privacy_finalize_deletion_jobs"() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "privacy_finalize_deletion_jobs"() TO livcoach_worker;

-- Laat verlopen exports vervallen: status `expired`, het bestand als verwijderd gemarkeerd en een
-- `files.file.deleted`-event, zodat de bestaande opruimjob het object uit de opslag haalt. Over alle ondernemingen
-- heen; zet per job zelf de tenantcontext. Geeft het aantal vervallen exports terug.
CREATE FUNCTION "privacy_expire_exports"() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  j public.data_export_jobs%ROWTYPE;
  n int := 0;
BEGIN
  FOR j IN SELECT * FROM public.data_export_jobs e WHERE e.status = 'ready' AND e.expires_at <= now()
           ORDER BY e.id FOR UPDATE SKIP LOCKED
  LOOP
    PERFORM set_config('app.tenant_id', j.tenant_id::text, true);
    WITH gone AS (
      UPDATE public.file_assets f SET status = 'deleted', deleted_at = now()
      WHERE f.tenant_id = j.tenant_id AND f.id = j.file_id AND f.purpose = 'privacy_export' AND f.status <> 'deleted'
      RETURNING f.id
    ), ev AS (
      INSERT INTO public.outbox_events (id, tenant_id, event_type, payload)
      SELECT uuidv7(), j.tenant_id, 'files.file.deleted', jsonb_build_object('fileId', g.id) FROM gone g RETURNING 1
    )
    INSERT INTO public.audit_logs (id, tenant_id, actor_type, action, target_type, target_id)
    SELECT uuidv7(), j.tenant_id, 'system', 'files.file.deleted', 'file', g.id FROM gone g;
    UPDATE public.data_export_jobs SET status = 'expired', expired_at = now(), updated_at = now() WHERE id = j.id;
    INSERT INTO public.audit_logs (id, tenant_id, actor_type, action, target_type, target_id)
    VALUES (uuidv7(), j.tenant_id, 'system', 'privacy.export.expired', 'export_job', j.id);
    n := n + 1;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
  RETURN n;
END
$$;
REVOKE ALL ON FUNCTION "privacy_expire_exports"() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "privacy_expire_exports"() TO livcoach_worker;
