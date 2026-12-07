-- Rollback van 20261207140000_files. DESTRUCTIEF: verwijdert alle bestandsmetadata en verleningen
-- (de objecten in de opslag blijven staan en moeten apart worden opgeruimd). Alleen voor
-- ontwikkeling, test en een bewuste, afgesproken terugdraaiactie; in productie vooraf een back-up.
DROP FUNCTION IF EXISTS "emit_logo_file_event"(uuid, uuid, text);
DROP POLICY IF EXISTS "file_emit_definer_insert" ON "outbox_events";
DROP TABLE IF EXISTS "file_access_grants";
DROP TABLE IF EXISTS "file_assets";
DROP FUNCTION IF EXISTS "file_assets_guard"();
