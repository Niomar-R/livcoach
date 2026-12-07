-- Rollback van 20261207120000_audit (zie 20261207085339_tenants/down.sql voor de werkwijze).
-- DESTRUCTIEF: verwijdert alle audit- en beveiligingsgegevens. Alleen voor ontwikkeling, test en
-- een bewuste, afgesproken terugdraaiactie; in productie vooraf een back-up.
DROP TABLE IF EXISTS "security_events";
DROP TABLE IF EXISTS "audit_logs";
DROP FUNCTION IF EXISTS "audit_append_only"();
