-- Rollback van 20261208140000_privacy. DESTRUCTIEF: verwijdert de exportjobs, verwijderjobs en de verwijderlijst
-- (inclusief het bewijs van uitgevoerde verwijderingen) en de bestandsmetadata van export-ZIP's (de objecten in de
-- opslag blijven staan en moeten apart worden opgeruimd). Pseudonimiseringen in de auditlog zijn niet terug te
-- draaien. Alleen voor ontwikkeling, test en een bewuste, afgesproken terugdraaiactie; in productie vooraf een back-up.
DROP FUNCTION IF EXISTS "privacy_expire_exports"();
DROP FUNCTION IF EXISTS "privacy_finalize_deletion_jobs"();
DROP FUNCTION IF EXISTS "privacy_fail_deletion_job"(uuid, text);
DROP FUNCTION IF EXISTS "privacy_execute_deletion_job"(uuid);
DROP FUNCTION IF EXISTS "privacy_claim_deletion_job"();
DROP FUNCTION IF EXISTS "privacy_pseudonymize_client_audit"(uuid, text);
DROP FUNCTION IF EXISTS "privacy_scrub_json"(jsonb);

-- De oorspronkelijke append-only functie (zonder pseudonimiseruitzondering).
CREATE OR REPLACE FUNCTION "audit_append_only"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END
$$;

DROP POLICY IF EXISTS "privacy_definer_insert" ON "audit_logs";
DROP POLICY IF EXISTS "privacy_definer_select" ON "audit_logs";
DROP POLICY IF EXISTS "privacy_definer_update" ON "audit_logs";
DROP POLICY IF EXISTS "privacy_definer_select" ON "security_events";
DROP POLICY IF EXISTS "privacy_definer_update" ON "security_events";
DROP POLICY IF EXISTS "privacy_definer_select" ON "file_access_grants";
DROP POLICY IF EXISTS "privacy_definer_delete" ON "file_access_grants";
DROP POLICY IF EXISTS "privacy_definer_select" ON "file_assets";
DROP POLICY IF EXISTS "privacy_definer_update" ON "file_assets";
DROP POLICY IF EXISTS "privacy_definer_delete" ON "file_assets";

-- Export-ZIP's: de eigenaar valt zelf onder FORCE ROW LEVEL SECURITY en zou zonder deze omweg geen rij zien.
ALTER TABLE "file_assets" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "data_export_jobs" NO FORCE ROW LEVEL SECURITY;
DROP TABLE IF EXISTS "data_export_jobs";
DROP TABLE IF EXISTS "data_deletion_jobs";
DROP TABLE IF EXISTS "data_erasure_ledger";
DELETE FROM "file_assets" WHERE "purpose" = 'privacy_export';
ALTER TABLE "file_assets" FORCE ROW LEVEL SECURITY;
ALTER TABLE "file_assets"
  DROP CONSTRAINT "file_assets_privacy_export_check",
  DROP CONSTRAINT "file_assets_purpose_check",
  DROP CONSTRAINT "file_assets_owner_module_check";
ALTER TABLE "file_assets"
  ADD CONSTRAINT "file_assets_purpose_check" CHECK ("purpose" IN ('tenant_logo', 'document', 'client_document')),
  ADD CONSTRAINT "file_assets_owner_module_check" CHECK ("owner_module" IN ('tenants', 'files', 'crm'));
DROP FUNCTION IF EXISTS "data_export_jobs_guard"();
DROP FUNCTION IF EXISTS "data_deletion_jobs_guard"();
