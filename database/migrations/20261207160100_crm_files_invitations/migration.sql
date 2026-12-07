-- CRM (P2.2), koppelingen met Files en Identity.
--
-- 1. Een klantdocument is een bestand met doel `client_document`, eigenaarmodule `crm` en `owner_ref` = klant.
--    Voor de platformrol verandert niets: haar policies op `file_assets` beperken zich tot `tenant_logo`.
-- 2. `client_documents` mag alleen naar een bestand wijzen dat bij dezelfde klant hoort.
-- 3. `tenant_invitations.client_id` krijgt zijn (samengestelde) foreign key naar `clients`. `SET NULL (client_id)`
--    zodat het wissen van een klant (`crm_erase_client`) niet door een uitnodiging wordt geblokkeerd; een
--    openstaande klantuitnodiging zonder dossier is daarna niet meer te accepteren (de API faalt dicht).
ALTER TABLE "file_assets"
  DROP CONSTRAINT "file_assets_purpose_check",
  DROP CONSTRAINT "file_assets_owner_module_check";
ALTER TABLE "file_assets"
  ADD CONSTRAINT "file_assets_purpose_check" CHECK ("purpose" IN ('tenant_logo', 'document', 'client_document')),
  ADD CONSTRAINT "file_assets_owner_module_check" CHECK ("owner_module" IN ('tenants', 'files', 'crm')),
  ADD CONSTRAINT "file_assets_client_document_check"
    CHECK (("purpose" = 'client_document') = ("owner_module" = 'crm')
           AND ("purpose" <> 'client_document' OR "owner_ref" IS NOT NULL));

CREATE FUNCTION "client_documents_guard"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.file_assets f
      WHERE f.tenant_id = NEW.tenant_id AND f.id = NEW.file_id
        AND f.purpose = 'client_document' AND f.owner_module = 'crm' AND f.owner_ref = NEW.client_id
    ) THEN
      RAISE EXCEPTION 'client_documents: het bestand hoort niet bij deze klant' USING ERRCODE = '23000';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF current_user = 'livcoach_owner' THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'client_documents: verwijderen is niet toegestaan' USING ERRCODE = '23000';
  END IF;
  IF NEW.id <> OLD.id OR NEW.tenant_id <> OLD.tenant_id OR NEW.client_id <> OLD.client_id
     OR NEW.file_id <> OLD.file_id OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'client_documents: onveranderlijk veld gewijzigd' USING ERRCODE = '23000';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "client_documents_guard" BEFORE INSERT OR UPDATE OR DELETE ON "client_documents"
  FOR EACH ROW EXECUTE FUNCTION "client_documents_guard"();

ALTER TABLE "tenant_invitations"
  ADD CONSTRAINT "tenant_invitations_tenant_id_client_id_fkey"
  FOREIGN KEY ("tenant_id", "client_id") REFERENCES "clients"("tenant_id", "id")
  ON DELETE SET NULL ("client_id") ON UPDATE CASCADE;
