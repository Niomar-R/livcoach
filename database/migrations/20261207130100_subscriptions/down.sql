-- Rollback van 20261207130100_subscriptions. DESTRUCTIEF: verwijdert alle plannen, abonnementen en
-- module-entitlements (zonder entitlement is een module uitgeschakeld). Alleen voor ontwikkeling,
-- test en een bewuste, afgesproken terugdraaiactie; in productie vooraf een back-up.
DROP FUNCTION IF EXISTS "emit_entitlement_changed"(uuid);
DROP FUNCTION IF EXISTS "provision_owner_invitation"(uuid, uuid, text, text, timestamptz, jsonb);
DROP POLICY IF EXISTS "emit_definer_insert" ON "outbox_events";
DROP POLICY IF EXISTS "provision_definer_insert" ON "tenant_invitations";
DROP TABLE IF EXISTS "module_entitlements";
DROP TABLE IF EXISTS "subscriptions";
DROP TABLE IF EXISTS "subscription_plans";
