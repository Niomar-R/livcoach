-- Rechten van de module Files (P2.1), vorm `module.onderwerp.actie` (IDENTITY_ACCESS.md §7.3).
-- Systeemrol owner krijgt ze via de standaardtoewijzing van `create_system_roles` (alle rechten in
-- `permissions`); trainer en client krijgen er nog geen (latere fasen bepalen dat per doel).
--   files.files.upload  : een bestand laten registreren en uploaden (doel `document`)
--   files.files.read    : eigen bestanden en bestanden waarvoor een verlening bestaat downloaden
--   files.files.read_all: elk beschikbaar bestand van de eigen onderneming downloaden
--   files.grants.manage : verleningen (`file_access_grants`) bekijken, toevoegen en intrekken
INSERT INTO "permissions" ("id", "code", "module_key") VALUES
  (uuidv7(), 'files.files.upload',   'files'),
  (uuidv7(), 'files.files.read',     'files'),
  (uuidv7(), 'files.files.read_all', 'files'),
  (uuidv7(), 'files.grants.manage',  'files');

-- Backfill: bestaande ondernemingen krijgen de nieuwe rechten voor hun owner-rol. De functie is
-- idempotent en neemt alle rechten uit `permissions` voor `owner` (zie 20261207130000_authorization).
SELECT create_system_roles(t."id") FROM "tenants" t;
