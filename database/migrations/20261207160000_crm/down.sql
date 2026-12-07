-- Rollback van 20261207160000_crm. DESTRUCTIEF: verwijdert alle klantdossiers (profielen, doelen, intakes en
-- antwoorden, notities, documentkoppelingen, voorkeuren, toestemmingen en statusgeschiedenis) en de
-- intakesjablonen. De bestanden in `file_assets` en de objecten in de opslag blijven staan en moeten apart
-- worden opgeruimd. Alleen voor ontwikkeling, test en een bewuste, afgesproken terugdraaiactie; in productie
-- vooraf een back-up. De FK van `tenant_invitations` is al verwijderd door de rollback van de volgende migratie.
DROP FUNCTION IF EXISTS "crm_erase_client"(uuid);
DROP POLICY IF EXISTS "erase_definer_select" ON "file_assets";
DROP POLICY IF EXISTS "erase_definer_update" ON "file_assets";
DROP POLICY IF EXISTS "erase_definer_insert" ON "audit_logs";
DROP TABLE IF EXISTS "client_status_history";
DROP TABLE IF EXISTS "client_consents";
DROP TABLE IF EXISTS "client_preferences";
DROP TABLE IF EXISTS "client_documents";
DROP TABLE IF EXISTS "client_notes";
DROP TABLE IF EXISTS "intake_answers";
DROP TABLE IF EXISTS "client_intakes";
DROP TABLE IF EXISTS "intake_questions";
DROP TABLE IF EXISTS "intake_form_versions";
DROP TABLE IF EXISTS "intake_forms";
DROP TABLE IF EXISTS "client_goals";
DROP TABLE IF EXISTS "client_profiles";
DROP TABLE IF EXISTS "clients";
DROP FUNCTION IF EXISTS "intake_answers_guard"();
DROP FUNCTION IF EXISTS "client_intakes_guard"();
DROP FUNCTION IF EXISTS "intake_questions_guard"();
DROP FUNCTION IF EXISTS "intake_form_versions_guard"();
DROP FUNCTION IF EXISTS "client_consents_guard"();
DROP FUNCTION IF EXISTS "crm_append_only"();
DROP FUNCTION IF EXISTS "clients_guard"();
DROP FUNCTION IF EXISTS "clients_status_history"();
