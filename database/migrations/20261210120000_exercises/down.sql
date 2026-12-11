-- Rollback van 20261210120000_exercises. DESTRUCTIEF: verwijdert de vijf oefeningtabellen met alle oefeningen,
-- spiergroepen, materiaal, alternatieven en mediaregels. Faalt dicht zolang er bestanden met doel `exercise_media`
-- bestaan: dan kan de purposecheck van `file_assets` niet worden hersteld en draait de hele rollback terug (de
-- bestanden moeten eerst via Files zijn opgeruimd). Na ingebruikname in productie geldt alleen vooruit repareren.
-- Alleen voor ontwikkeling, test en een bewuste, afgesproken terugdraaiactie; in productie vooraf een back-up.

-- 1. Files: eerst de purposecheck terug (deze controle ziet alle rijen, ook onder RLS).
ALTER TABLE "file_assets"
  DROP CONSTRAINT "file_assets_exercise_media_check",
  DROP CONSTRAINT "file_assets_purpose_check",
  DROP CONSTRAINT "file_assets_owner_module_check";
ALTER TABLE "file_assets"
  ADD CONSTRAINT "file_assets_purpose_check"
    CHECK ("purpose" IN ('tenant_logo', 'document', 'client_document', 'privacy_export')),
  ADD CONSTRAINT "file_assets_owner_module_check"
    CHECK ("owner_module" IN ('tenants', 'files', 'crm', 'privacy'));

-- 2. Tabellen in omgekeerde volgorde van afhankelijkheid (triggers en indexen verdwijnen mee).
DROP TABLE "exercise_media";
DROP TABLE "exercise_alternatives";
DROP TABLE "exercise_equipment";
DROP TABLE "exercise_muscle_groups";
DROP TABLE "exercises";

DROP FUNCTION "exercise_media_guard"();
DROP FUNCTION "exercise_alternatives_guard"();
DROP FUNCTION "exercise_children_guard"();
DROP FUNCTION "exercises_guard"();
