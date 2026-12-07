-- Rollback van 20261207085339_tenants. Wordt niet door Prisma uitgevoerd maar door
-- `pnpm --filter @livcoach/database migrate:down`, dat ook de rij in _prisma_migrations verwijdert.
-- DESTRUCTIEF: verwijdert alle gegevens in deze tabellen. Alleen voor ontwikkeling, test en een
-- bewuste, afgesproken terugdraaiactie; in productie vooraf een back-up.
DROP FUNCTION IF EXISTS "lookup_tenant_by_login_code"(text);
DROP FUNCTION IF EXISTS "lookup_tenant_by_slug"(text);
DROP TABLE IF EXISTS "tenant_branding";
DROP TABLE IF EXISTS "tenant_settings";
DROP TABLE IF EXISTS "tenants";
