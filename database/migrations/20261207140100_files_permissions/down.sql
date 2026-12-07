-- Rollback van 20261207140100_files_permissions. Verwijdert de vier rechten van Files en hun
-- koppelingen met rollen. `role_permissions` heeft FORCE RLS en voor de eigenaar alleen SELECT- en
-- INSERT-policies: voor het opruimen wordt FORCE binnen deze transactie kort uitgezet.
ALTER TABLE "role_permissions" NO FORCE ROW LEVEL SECURITY;
DELETE FROM "role_permissions"
  WHERE "permission_id" IN (SELECT "id" FROM "permissions" WHERE "module_key" = 'files');
ALTER TABLE "role_permissions" FORCE ROW LEVEL SECURITY;
DELETE FROM "permissions" WHERE "module_key" = 'files';
