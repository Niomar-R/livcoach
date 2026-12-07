-- Rollback van 20261207150000_platform_password_reset: verwijdert de functie en de eigenaarpolicies.
-- Geen gegevens worden gewijzigd.
DROP FUNCTION IF EXISTS "platform_start_password_reset"(uuid, uuid, text, timestamptz, jsonb);
DROP POLICY IF EXISTS "pwreset_emit_definer_insert" ON "outbox_events";
DROP POLICY IF EXISTS "pwreset_definer_update" ON "password_reset_tokens";
DROP POLICY IF EXISTS "pwreset_definer_insert" ON "password_reset_tokens";
DROP POLICY IF EXISTS "pwreset_definer_select" ON "password_reset_tokens";
DROP POLICY IF EXISTS "pwreset_definer_select" ON "users";
