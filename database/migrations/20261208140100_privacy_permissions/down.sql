-- Rollback van 20261208140100_privacy_permissions. Verwijdert de rechten van Privacy en hun koppelingen aan rollen.
-- `create_system_roles` is in deze migratie niet gewijzigd en blijft zoals in 20261208080100.
-- De eigenaar valt zelf onder FORCE ROW LEVEL SECURITY en zou zonder deze omweg geen rij zien.
ALTER TABLE "role_permissions" NO FORCE ROW LEVEL SECURITY;
DELETE FROM "role_permissions" WHERE "permission_id" IN (SELECT "id" FROM "permissions" WHERE "code" IN ('privacy.export.request', 'privacy.deletion.request'));
ALTER TABLE "role_permissions" FORCE ROW LEVEL SECURITY;
DELETE FROM "permissions" WHERE "code" IN ('privacy.export.request', 'privacy.deletion.request');
