-- CreateTable
CREATE TABLE "file_assets" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "purpose" TEXT NOT NULL,
    "owner_module" TEXT NOT NULL,
    "owner_ref" UUID,
    "storage_key" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "checksum" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending_upload',
    "scan_result" TEXT,
    "scan_detail" TEXT,
    "scanned_at" TIMESTAMPTZ(6),
    "original_name" TEXT,
    "uploaded_by_type" TEXT NOT NULL,
    "uploaded_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMPTZ(6),
    "purged_at" TIMESTAMPTZ(6),

    CONSTRAINT "file_assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "file_access_grants" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "file_id" UUID NOT NULL,
    "user_id" UUID,
    "role_id" UUID,
    "expires_at" TIMESTAMPTZ(6),
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "file_access_grants_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "file_assets_storage_key_key" ON "file_assets"("storage_key");

-- CreateIndex
CREATE INDEX "file_assets_tenant_id_status_idx" ON "file_assets"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "file_assets_tenant_id_owner_module_owner_ref_idx" ON "file_assets"("tenant_id", "owner_module", "owner_ref");

-- CreateIndex
CREATE UNIQUE INDEX "file_assets_tenant_id_id_key" ON "file_assets"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "file_access_grants_tenant_id_file_id_idx" ON "file_access_grants"("tenant_id", "file_id");

-- CreateIndex
CREATE UNIQUE INDEX "file_access_grants_tenant_id_id_key" ON "file_access_grants"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "file_assets" ADD CONSTRAINT "file_assets_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "file_access_grants" ADD CONSTRAINT "file_access_grants_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "file_access_grants" ADD CONSTRAINT "file_access_grants_tenant_id_file_id_fkey" FOREIGN KEY ("tenant_id", "file_id") REFERENCES "file_assets"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "file_access_grants" ADD CONSTRAINT "file_access_grants_tenant_id_user_id_fkey" FOREIGN KEY ("tenant_id", "user_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "file_access_grants" ADD CONSTRAINT "file_access_grants_tenant_id_role_id_fkey" FOREIGN KEY ("tenant_id", "role_id") REFERENCES "roles"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Handgeschreven onderdeel (Prisma kan dit niet modelleren). Module Files (P2.1). Zie
-- DATABASE_DESIGN.md §11 en SECURITY_PRIVACY.md §4. Soort: tenant (D-072).
--
-- `file_assets` bevat alleen metadata en een opslagsleutel, nooit een adres (D-030). De inhoud staat
-- in de privé-objectopslag. Een bestand is pas bruikbaar bij status `available`, en dat is alleen
-- mogelijk met uitkomst `clean` van de scan (CHECK hieronder): de database faalt dicht, ook als de
-- applicatie of een worker een fout maakt.
--
-- Platformrol (D-061): geen enkele grant en geen policy op beide tabellen. Het logo van een
-- onderneming (de enige platformtoepassing) loopt via de API met de tenantcontext van die
-- onderneming (rol livcoach_app), beperkt tot het doel `tenant_logo`. De worker-rol heeft ook geen
-- grants (D-128); scans lopen als livcoach_app met de tenant uit de jobpayload.
-- ---------------------------------------------------------------------------

ALTER TABLE "file_assets"
  ADD CONSTRAINT "file_assets_status_check"
    CHECK ("status" IN ('pending_upload', 'scanning', 'available', 'rejected', 'deleted')),
  ADD CONSTRAINT "file_assets_purpose_check" CHECK ("purpose" IN ('tenant_logo', 'document')),
  ADD CONSTRAINT "file_assets_owner_module_check" CHECK ("owner_module" IN ('tenants', 'files')),
  -- Een logo hoort bij de eigen onderneming (owner_ref = tenant_id) en bij de module Tenants.
  ADD CONSTRAINT "file_assets_logo_check"
    CHECK (("purpose" = 'tenant_logo') = ("owner_module" = 'tenants')
           AND ("purpose" <> 'tenant_logo' OR "owner_ref" = "tenant_id")),
  ADD CONSTRAINT "file_assets_uploaded_by_type_check"
    CHECK ("uploaded_by_type" IN ('user', 'platform_admin')),
  -- Harde bovengrens (100 MiB); de grens per doel staat in packages/domain/src/files.ts.
  ADD CONSTRAINT "file_assets_size_check" CHECK ("size_bytes" BETWEEN 1 AND 104857600),
  ADD CONSTRAINT "file_assets_mime_type_check" CHECK ("mime_type" ~ '^[a-z]+/[a-z0-9.+-]+$'),
  -- De sleutel begint met de onderneming: een vangnet, niet de toegangscontrole.
  ADD CONSTRAINT "file_assets_storage_key_check"
    CHECK (left("storage_key", 8 + 36 + 1) = 'tenants/' || "tenant_id"::text || '/'),
  ADD CONSTRAINT "file_assets_checksum_check" CHECK ("checksum" IS NULL OR "checksum" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "file_assets_scan_result_check"
    CHECK ("scan_result" IS NULL OR "scan_result" IN
      ('clean', 'infected', 'type_mismatch', 'size_mismatch', 'object_missing', 'dimensions_invalid')),
  ADD CONSTRAINT "file_assets_original_name_check"
    CHECK ("original_name" IS NULL OR (char_length("original_name") BETWEEN 1 AND 255)),
  -- Beschikbaar alleen na een schone scan, met controlesom.
  ADD CONSTRAINT "file_assets_available_check"
    CHECK ("status" <> 'available'
           OR ("scan_result" = 'clean' AND "checksum" IS NOT NULL AND "scanned_at" IS NOT NULL)),
  ADD CONSTRAINT "file_assets_rejected_check"
    CHECK ("status" <> 'rejected' OR ("scan_result" IS NOT NULL AND "scan_result" <> 'clean')),
  ADD CONSTRAINT "file_assets_deleted_check" CHECK (("status" = 'deleted') = ("deleted_at" IS NOT NULL)),
  ADD CONSTRAINT "file_assets_purged_check"
    CHECK ("purged_at" IS NULL OR "status" IN ('deleted', 'rejected'));

ALTER TABLE "file_access_grants"
  -- Precies één begunstigde: een gebruiker of een rol.
  ADD CONSTRAINT "file_access_grants_target_check" CHECK (num_nonnulls("user_id", "role_id") = 1);

-- Eén actieve verlening per bestand en begunstigde.
CREATE UNIQUE INDEX "file_access_grants_user_key"
  ON "file_access_grants"("tenant_id", "file_id", "user_id") WHERE "user_id" IS NOT NULL;
CREATE UNIQUE INDEX "file_access_grants_role_key"
  ON "file_access_grants"("tenant_id", "file_id", "role_id") WHERE "role_id" IS NOT NULL;

-- Bewaakt de levenscyclus: onveranderlijke velden en toegestane statusovergangen. Een
-- fout in de applicatie kan zo geen bestand van doel of onderneming laten wisselen, een eenmaal
-- vastgelegde scanuitkomst niet overschrijven en geen verwijderd of afgekeurd bestand herstellen.
CREATE FUNCTION "file_assets_guard"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NEW.id <> OLD.id OR NEW.tenant_id <> OLD.tenant_id OR NEW.purpose <> OLD.purpose
     OR NEW.owner_module <> OLD.owner_module OR NEW.owner_ref IS DISTINCT FROM OLD.owner_ref
     OR NEW.storage_key <> OLD.storage_key OR NEW.mime_type <> OLD.mime_type
     OR NEW.size_bytes <> OLD.size_bytes OR NEW.uploaded_by_type <> OLD.uploaded_by_type
     OR NEW.uploaded_by <> OLD.uploaded_by OR NEW.created_at <> OLD.created_at
     OR NEW.original_name IS DISTINCT FROM OLD.original_name THEN
    RAISE EXCEPTION 'file_assets: onveranderlijk veld gewijzigd' USING ERRCODE = '23000';
  END IF;
  IF OLD.checksum IS NOT NULL AND NEW.checksum IS DISTINCT FROM OLD.checksum THEN
    RAISE EXCEPTION 'file_assets: controlesom is onveranderlijk' USING ERRCODE = '23000';
  END IF;
  IF OLD.scan_result IS NOT NULL AND NEW.scan_result IS DISTINCT FROM OLD.scan_result THEN
    RAISE EXCEPTION 'file_assets: scanuitkomst is onveranderlijk' USING ERRCODE = '23000';
  END IF;
  IF NEW.status <> OLD.status AND NOT (
       (OLD.status = 'pending_upload' AND NEW.status IN ('scanning', 'deleted'))
    OR (OLD.status = 'scanning'       AND NEW.status IN ('available', 'rejected', 'deleted'))
    OR (OLD.status = 'available'      AND NEW.status = 'deleted')
    OR (OLD.status = 'rejected'       AND NEW.status = 'deleted')
  ) THEN
    RAISE EXCEPTION 'file_assets: statusovergang % -> % is niet toegestaan', OLD.status, NEW.status
      USING ERRCODE = '23000';
  END IF;
  IF OLD.purged_at IS NOT NULL AND NEW.purged_at IS DISTINCT FROM OLD.purged_at THEN
    RAISE EXCEPTION 'file_assets: purged_at is onveranderlijk' USING ERRCODE = '23000';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "file_assets_guard" BEFORE UPDATE ON "file_assets"
  FOR EACH ROW EXECUTE FUNCTION "file_assets_guard"();

-- Rechten: expliciet, per tabel per rol. Geen DELETE: bestanden worden gemarkeerd als verwijderd en
-- het object wordt door een worker opgeruimd (fysiek wissen van metadata hoort bij P2.5).
-- Verlening intrekken (DELETE op file_access_grants) mag wel, met een auditregel in de API.
REVOKE ALL ON TABLE "file_assets", "file_access_grants" FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON TABLE "file_assets" TO livcoach_app;
GRANT SELECT, INSERT, DELETE ON TABLE "file_access_grants" TO livcoach_app;
-- livcoach_worker en livcoach_readonly: bewust niets op beide tabellen.
-- livcoach_platform (Control Plane, D-061): alleen het tenantlogo, en alleen wat nodig is om een logo
-- te registreren, te bevestigen en te verwijderen. Smal in kolommen (INSERT en UPDATE) en in rijen
-- (policies hieronder); geen enkele grant op `file_access_grants`. De platformrol komt zo nooit aan
-- documenten of andere doelen, ook niet als de applicatiecode een fout bevat.
GRANT SELECT ON TABLE "file_assets" TO livcoach_platform;
GRANT INSERT ("id", "tenant_id", "purpose", "owner_module", "owner_ref", "storage_key", "mime_type",
              "size_bytes", "status", "original_name", "uploaded_by_type", "uploaded_by",
              "created_at", "updated_at")
  ON TABLE "file_assets" TO livcoach_platform;
GRANT UPDATE ("status", "deleted_at", "updated_at") ON TABLE "file_assets" TO livcoach_platform;

ALTER TABLE "file_assets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "file_assets" FORCE ROW LEVEL SECURITY;
ALTER TABLE "file_access_grants" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "file_access_grants" FORCE ROW LEVEL SECURITY;

CREATE POLICY "tenant_isolation" ON "file_assets"
  AS PERMISSIVE FOR ALL TO livcoach_app
  USING      ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY "tenant_isolation" ON "file_access_grants"
  AS PERMISSIVE FOR ALL TO livcoach_app
  USING      ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);

-- Platform: uitsluitend rijen met doel `tenant_logo`, in USING en in WITH CHECK. Een nieuw bestand
-- begint altijd als `pending_upload`; verder bewaakt `file_assets_guard` de statusovergangen.
CREATE POLICY "platform_logo_select" ON "file_assets"
  AS PERMISSIVE FOR SELECT TO livcoach_platform
  USING ("purpose" = 'tenant_logo');
CREATE POLICY "platform_logo_insert" ON "file_assets"
  AS PERMISSIVE FOR INSERT TO livcoach_platform
  WITH CHECK ("purpose" = 'tenant_logo' AND "status" = 'pending_upload');
CREATE POLICY "platform_logo_update" ON "file_assets"
  AS PERMISSIVE FOR UPDATE TO livcoach_platform
  USING ("purpose" = 'tenant_logo')
  WITH CHECK ("purpose" = 'tenant_logo');

-- Outbox-events voor een logo (scan aanvragen, object opruimen): livcoach_platform heeft geen grant op
-- `outbox_events`; een smalle SECURITY DEFINER-functie (zoals `emit_entitlement_changed`) schrijft
-- precies deze twee events, alleen voor een bestaand logobestand van die onderneming.
CREATE POLICY "file_emit_definer_select" ON "file_assets"
  AS PERMISSIVE FOR SELECT TO livcoach_owner USING ("purpose" = 'tenant_logo');
CREATE POLICY "file_emit_definer_insert" ON "outbox_events"
  AS PERMISSIVE FOR INSERT TO livcoach_owner
  WITH CHECK ("event_type" IN ('files.file.scan_requested', 'files.file.deleted'));

CREATE FUNCTION "emit_logo_file_event"(p_tenant_id uuid, p_file_id uuid, p_event_type text)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF p_event_type NOT IN ('files.file.scan_requested', 'files.file.deleted') THEN
    RAISE EXCEPTION 'event type % is not allowed', p_event_type USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.file_assets f
    WHERE f.id = p_file_id AND f.tenant_id = p_tenant_id AND f.purpose = 'tenant_logo'
  ) THEN
    RAISE EXCEPTION 'not a tenant logo file of this tenant' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO public.outbox_events (id, tenant_id, event_type, payload)
  VALUES (uuidv7(), p_tenant_id, p_event_type, jsonb_build_object('fileId', p_file_id));
END
$$;
REVOKE ALL ON FUNCTION "emit_logo_file_event"(uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "emit_logo_file_event"(uuid, uuid, text) TO livcoach_platform;
