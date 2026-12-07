-- Rollback van 20261207160100_crm_files_invitations. DESTRUCTIEF: verwijdert alle klantdocumentkoppelingen en
-- de bestandsmetadata met doel `client_document` (de objecten in de opslag blijven staan en moeten apart
-- worden opgeruimd), zodat de oude CHECK's van `file_assets` weer gelden. Alleen voor ontwikkeling, test en
-- een bewuste, afgesproken terugdraaiactie; in productie vooraf een back-up.
-- De eigenaar valt zelf onder FORCE ROW LEVEL SECURITY en zou zonder deze omweg geen rij zien.
ALTER TABLE "tenant_invitations" DROP CONSTRAINT IF EXISTS "tenant_invitations_tenant_id_client_id_fkey";
ALTER TABLE "client_documents" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "file_assets" NO FORCE ROW LEVEL SECURITY;
DROP TRIGGER IF EXISTS "client_documents_guard" ON "client_documents";
DELETE FROM "client_documents";
DELETE FROM "file_assets" WHERE "purpose" = 'client_document';
ALTER TABLE "file_assets" FORCE ROW LEVEL SECURITY;
ALTER TABLE "client_documents" FORCE ROW LEVEL SECURITY;
DROP FUNCTION IF EXISTS "client_documents_guard"();
ALTER TABLE "file_assets"
  DROP CONSTRAINT "file_assets_client_document_check",
  DROP CONSTRAINT "file_assets_purpose_check",
  DROP CONSTRAINT "file_assets_owner_module_check";
ALTER TABLE "file_assets"
  ADD CONSTRAINT "file_assets_purpose_check" CHECK ("purpose" IN ('tenant_logo', 'document')),
  ADD CONSTRAINT "file_assets_owner_module_check" CHECK ("owner_module" IN ('tenants', 'files'));
