-- Module Training, oefeningendatabase (P3.1, D-137 t/m D-142): vijf GEMENGDE tabellen (D-065) met `tenant_id` optioneel
-- (leeg = platformbreed; P3 maakt geen platformrijen). Tabellen in de vorm die Prisma uit schema.prisma genereert,
-- daarna het handgeschreven deel: CHECK's, unieke indexen, (samengestelde) foreign keys, triggers, grants, RLS met
-- per-werkwoord-policies en de uitbreiding van Files met het doel `exercise_media`.
-- Eigenaar van alle vijf: module Training. Ontwerp: docs/DATABASE_DESIGN.md §19.

-- CreateTable
CREATE TABLE "exercises" (
    "id" UUID NOT NULL,
    "tenant_id" UUID,
    "name" TEXT NOT NULL,
    "name_normalized" TEXT NOT NULL DEFAULT '',
    "instructions" TEXT,
    "status" TEXT NOT NULL DEFAULT 'active',
    "archived_at" TIMESTAMPTZ(6),
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "exercises_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exercise_muscle_groups" (
    "id" UUID NOT NULL,
    "tenant_id" UUID,
    "exercise_id" UUID NOT NULL,
    "muscle_group" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'primary',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "exercise_muscle_groups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exercise_equipment" (
    "id" UUID NOT NULL,
    "tenant_id" UUID,
    "exercise_id" UUID NOT NULL,
    "equipment" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "exercise_equipment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exercise_alternatives" (
    "id" UUID NOT NULL,
    "tenant_id" UUID,
    "exercise_id" UUID NOT NULL,
    "alternative_exercise_id" UUID NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "note" TEXT,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "exercise_alternatives_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exercise_media" (
    "id" UUID NOT NULL,
    "tenant_id" UUID,
    "exercise_id" UUID NOT NULL,
    "file_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "caption" TEXT,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "exercise_media_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "exercises_tenant_id_id_key" ON "exercises"("tenant_id", "id");
CREATE INDEX "exercises_tenant_id_status_name_normalized_id_idx" ON "exercises"("tenant_id", "status", "name_normalized", "id");

CREATE UNIQUE INDEX "exercise_muscle_groups_tenant_id_id_key" ON "exercise_muscle_groups"("tenant_id", "id");
CREATE UNIQUE INDEX "exercise_muscle_groups_exercise_id_muscle_group_key" ON "exercise_muscle_groups"("exercise_id", "muscle_group");
CREATE INDEX "exercise_muscle_groups_tenant_id_muscle_group_exercise_id_idx" ON "exercise_muscle_groups"("tenant_id", "muscle_group", "exercise_id");

CREATE UNIQUE INDEX "exercise_equipment_tenant_id_id_key" ON "exercise_equipment"("tenant_id", "id");
CREATE UNIQUE INDEX "exercise_equipment_exercise_id_equipment_key" ON "exercise_equipment"("exercise_id", "equipment");
CREATE INDEX "exercise_equipment_tenant_id_equipment_exercise_id_idx" ON "exercise_equipment"("tenant_id", "equipment", "exercise_id");

CREATE UNIQUE INDEX "exercise_alternatives_tenant_id_id_key" ON "exercise_alternatives"("tenant_id", "id");
CREATE UNIQUE INDEX "exercise_alternatives_exercise_id_alternative_exercise_id_key" ON "exercise_alternatives"("exercise_id", "alternative_exercise_id");
CREATE INDEX "exercise_alternatives_tenant_id_alternative_exercise_id_idx" ON "exercise_alternatives"("tenant_id", "alternative_exercise_id");

CREATE UNIQUE INDEX "exercise_media_file_id_key" ON "exercise_media"("file_id");
CREATE UNIQUE INDEX "exercise_media_tenant_id_id_key" ON "exercise_media"("tenant_id", "id");
CREATE INDEX "exercise_media_tenant_id_exercise_id_position_id_idx" ON "exercise_media"("tenant_id", "exercise_id", "position", "id");

-- Uniciteit van de naam onder de ACTIEVE oefeningen (D-142), hoofdletterongevoelig via `name_normalized`. Twee indexen:
-- een gewone unieke index ziet twee lege `tenant_id`'s als verschillend, dus platformrijen hebben een eigen index.
CREATE UNIQUE INDEX "exercises_active_name_tenant_key" ON "exercises"("tenant_id", "name_normalized")
  WHERE "status" = 'active' AND "tenant_id" IS NOT NULL;
CREATE UNIQUE INDEX "exercises_active_name_platform_key" ON "exercises"("name_normalized")
  WHERE "status" = 'active' AND "tenant_id" IS NULL;

-- Formaat en grenzen (CHECK in plaats van enums). Codes voor spiergroep en materiaal: alleen het formaat, de lijst
-- staat in @livcoach/domain (D-139), zodat een uitbreiding geen migratie vraagt.
ALTER TABLE "exercises"
  ADD CONSTRAINT "exercises_name_check" CHECK (char_length(btrim("name")) BETWEEN 1 AND 120),
  ADD CONSTRAINT "exercises_instructions_check" CHECK ("instructions" IS NULL OR char_length("instructions") <= 10000),
  ADD CONSTRAINT "exercises_status_check" CHECK ("status" IN ('active', 'archived')),
  ADD CONSTRAINT "exercises_archived_at_check" CHECK (("status" = 'archived') = ("archived_at" IS NOT NULL)),
  ADD CONSTRAINT "exercises_created_by_check" CHECK ("tenant_id" IS NULL OR "created_by" IS NOT NULL);
ALTER TABLE "exercise_muscle_groups"
  ADD CONSTRAINT "exercise_muscle_groups_code_check" CHECK ("muscle_group" ~ '^[a-z][a-z0-9_]{0,39}$'),
  ADD CONSTRAINT "exercise_muscle_groups_role_check" CHECK ("role" IN ('primary', 'secondary'));
ALTER TABLE "exercise_equipment"
  ADD CONSTRAINT "exercise_equipment_code_check" CHECK ("equipment" ~ '^[a-z][a-z0-9_]{0,39}$');
ALTER TABLE "exercise_alternatives"
  ADD CONSTRAINT "exercise_alternatives_position_check" CHECK ("position" BETWEEN 0 AND 9),
  ADD CONSTRAINT "exercise_alternatives_note_check" CHECK ("note" IS NULL OR char_length("note") <= 200),
  ADD CONSTRAINT "exercise_alternatives_no_self_check" CHECK ("exercise_id" <> "alternative_exercise_id"),
  ADD CONSTRAINT "exercise_alternatives_created_by_check" CHECK ("tenant_id" IS NULL OR "created_by" IS NOT NULL);
ALTER TABLE "exercise_media"
  ADD CONSTRAINT "exercise_media_kind_check" CHECK ("kind" IN ('image', 'video')),
  ADD CONSTRAINT "exercise_media_position_check" CHECK ("position" >= 0),
  ADD CONSTRAINT "exercise_media_caption_check" CHECK ("caption" IS NULL OR char_length("caption") <= 200),
  ADD CONSTRAINT "exercise_media_created_by_check" CHECK ("tenant_id" IS NULL OR "created_by" IS NOT NULL);

-- Verwijzingen. Laag 1: gewone FK op `id` (de oefening bestaat altijd, ook voor platformrijen). Laag 2: de
-- samengestelde FK `(tenant_id, x)`; bij `MATCH SIMPLE` wordt die niet gecontroleerd als `tenant_id` leeg is, daarom
-- dwingen de triggers hieronder de tenantgelijkheid ook voor die rijen af (DATABASE_DESIGN.md §19.2).
ALTER TABLE "exercises"
  ADD CONSTRAINT "exercises_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "exercises_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "exercise_muscle_groups"
  ADD CONSTRAINT "exercise_muscle_groups_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "exercise_muscle_groups_exercise_id_fkey" FOREIGN KEY ("exercise_id") REFERENCES "exercises"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "exercise_muscle_groups_tenant_id_exercise_id_fkey" FOREIGN KEY ("tenant_id", "exercise_id") REFERENCES "exercises"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "exercise_equipment"
  ADD CONSTRAINT "exercise_equipment_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "exercise_equipment_exercise_id_fkey" FOREIGN KEY ("exercise_id") REFERENCES "exercises"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "exercise_equipment_tenant_id_exercise_id_fkey" FOREIGN KEY ("tenant_id", "exercise_id") REFERENCES "exercises"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "exercise_alternatives"
  ADD CONSTRAINT "exercise_alternatives_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "exercise_alternatives_exercise_id_fkey" FOREIGN KEY ("exercise_id") REFERENCES "exercises"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "exercise_alternatives_alternative_exercise_id_fkey" FOREIGN KEY ("alternative_exercise_id") REFERENCES "exercises"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "exercise_alternatives_tenant_id_exercise_id_fkey" FOREIGN KEY ("tenant_id", "exercise_id") REFERENCES "exercises"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "exercise_alternatives_tenant_id_alternative_exercise_id_fkey" FOREIGN KEY ("tenant_id", "alternative_exercise_id") REFERENCES "exercises"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "exercise_alternatives_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "exercise_media"
  ADD CONSTRAINT "exercise_media_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "exercise_media_exercise_id_fkey" FOREIGN KEY ("exercise_id") REFERENCES "exercises"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "exercise_media_tenant_id_exercise_id_fkey" FOREIGN KEY ("tenant_id", "exercise_id") REFERENCES "exercises"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "exercise_media_tenant_id_file_id_fkey" FOREIGN KEY ("tenant_id", "file_id") REFERENCES "file_assets"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "exercise_media_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Files: nieuw bestandsdoel `exercise_media`, eigenaarmodule `training`, `owner_ref` = de oefening (D-140). Het
-- bestand is niet bereikbaar via de algemene Files-endpoints (die zijn beperkt tot `document`); de grenzen per type
-- (afbeelding 10 MiB, MP4 100 MiB) staan in @livcoach/domain en worden bij de registratie en door de worker bewaakt.
ALTER TABLE "file_assets"
  DROP CONSTRAINT "file_assets_purpose_check",
  DROP CONSTRAINT "file_assets_owner_module_check";
ALTER TABLE "file_assets"
  ADD CONSTRAINT "file_assets_purpose_check"
    CHECK ("purpose" IN ('tenant_logo', 'document', 'client_document', 'privacy_export', 'exercise_media')),
  ADD CONSTRAINT "file_assets_owner_module_check"
    CHECK ("owner_module" IN ('tenants', 'files', 'crm', 'privacy', 'training')),
  ADD CONSTRAINT "file_assets_exercise_media_check"
    CHECK (("purpose" = 'exercise_media') = ("owner_module" = 'training')
           AND ("purpose" <> 'exercise_media' OR "owner_ref" IS NOT NULL));

-- Triggers (bedrijfsregels in de database) -----------------------------------------------------------------------
-- Alle vijf: SECURITY INVOKER (RLS geldt dus ook voor de opzoekingen in de trigger), vaste search_path. De
-- foutmeldingen beginnen met een stabiele code (`exercise_archived`, `alternatives_limit`, `media_limit`,
-- `tenant_mismatch`, `invalid_alternative`, `invalid_media`) waarop de API de SQLSTATE 23000 vertaalt.

-- Oefening: naam genormaliseerd door de database zelf; `tenant_id`, `created_by` en `created_at` onveranderlijk;
-- `archived_at` volgt de status; een gearchiveerde oefening is alleen-lezen (alleen terugzetten is toegestaan);
-- verwijderen alleen door de eigenaarsrol (geen enkel API-pad, regel 7).
CREATE FUNCTION "exercises_guard"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF current_user = 'livcoach_owner' THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'exercises: verwijderen is niet toegestaan (archiveren)' USING ERRCODE = '23000';
  END IF;
  -- Locale-onafhankelijk (D-142): `lower` en `\s` volgen anders `lc_ctype` van de database (met C-ctype, de standaard
  -- van CloudNativePG, blijft É staan). Daarom ICU-collatie `und-x-icu` voor het kleine maken en expliciete
  -- ASCII-witruimte; `normalizeExerciseName` in @livcoach/domain doet hetzelfde.
  NEW."name_normalized" := lower(
    regexp_replace(btrim(NEW."name", E' \t\r\n\f\v'), E'[ \t\r\n\f\v]+', ' ', 'g') COLLATE "und-x-icu");
  IF TG_OP = 'UPDATE' THEN
    IF NEW."id" <> OLD."id"
       OR NEW."tenant_id" IS DISTINCT FROM OLD."tenant_id"
       OR NEW."created_by" IS DISTINCT FROM OLD."created_by"
       OR NEW."created_at" <> OLD."created_at" THEN
      RAISE EXCEPTION 'exercises: onveranderlijk veld gewijzigd' USING ERRCODE = '23000';
    END IF;
    IF OLD."status" = 'archived' AND NEW."status" = 'archived'
       AND (NEW."name" IS DISTINCT FROM OLD."name" OR NEW."instructions" IS DISTINCT FROM OLD."instructions") THEN
      RAISE EXCEPTION 'exercise_archived: een gearchiveerde oefening is alleen-lezen' USING ERRCODE = '23000';
    END IF;
    IF NEW."status" = 'archived' THEN
      NEW."archived_at" := CASE WHEN OLD."status" = 'archived' THEN OLD."archived_at" ELSE now() END;
    ELSE
      NEW."archived_at" := NULL;
    END IF;
  ELSE
    IF NEW."status" = 'archived' THEN NEW."archived_at" := now(); ELSE NEW."archived_at" := NULL; END IF;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "exercises_guard" BEFORE INSERT OR UPDATE OR DELETE ON "exercises"
  FOR EACH ROW EXECUTE FUNCTION "exercises_guard"();

-- Spiergroepen en materiaal: de oefening bestaat, hoort bij dezelfde onderneming (ook platform bij platform) en is
-- actief. `FOR SHARE` op de oefeningrij: een gelijktijdig archiveren wacht tot deze schrijfactie klaar is.
CREATE FUNCTION "exercise_children_guard"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  r record;
  v_tenant uuid;
  v_status text;
  v_found boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN r := OLD; ELSE r := NEW; END IF;
  SELECT e."tenant_id", e."status", true INTO v_tenant, v_status, v_found
    FROM public.exercises e WHERE e."id" = r."exercise_id" FOR SHARE;
  IF v_found IS NOT TRUE THEN
    RAISE EXCEPTION '%: oefening niet gevonden', TG_TABLE_NAME USING ERRCODE = '23000';
  END IF;
  IF v_tenant IS DISTINCT FROM r."tenant_id" THEN
    RAISE EXCEPTION 'tenant_mismatch: % hoort niet bij de onderneming van de oefening', TG_TABLE_NAME USING ERRCODE = '23000';
  END IF;
  IF v_status <> 'active' THEN
    RAISE EXCEPTION 'exercise_archived: een gearchiveerde oefening is alleen-lezen (%)', TG_TABLE_NAME USING ERRCODE = '23000';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW."id" <> OLD."id" OR NEW."tenant_id" IS DISTINCT FROM OLD."tenant_id"
       OR NEW."exercise_id" <> OLD."exercise_id" OR NEW."created_at" <> OLD."created_at" THEN
      RAISE EXCEPTION '%: onveranderlijk veld gewijzigd', TG_TABLE_NAME USING ERRCODE = '23000';
    END IF;
  END IF;
  RETURN r;
END
$$;
CREATE TRIGGER "exercise_muscle_groups_guard" BEFORE INSERT OR UPDATE OR DELETE ON "exercise_muscle_groups"
  FOR EACH ROW EXECUTE FUNCTION "exercise_children_guard"();
CREATE TRIGGER "exercise_equipment_guard" BEFORE INSERT OR UPDATE OR DELETE ON "exercise_equipment"
  FOR EACH ROW EXECUTE FUNCTION "exercise_children_guard"();

-- Alternatieven (D-138, D-141): beide oefeningen bij dezelfde onderneming; het alternatief is bij het aanmaken
-- actief; hoogstens 10 per oefening. `FOR NO KEY UPDATE` op de voorgeschreven oefening serialiseert gelijktijdige
-- schrijvers (de telling is dus betrouwbaar) en wacht op een gelijktijdig archiveren; het alternatief krijgt alleen
-- `FOR KEY SHARE`, zodat twee oefeningen die elkaar als alternatief vervangen elkaar niet in een deadlock zetten.
CREATE FUNCTION "exercise_alternatives_guard"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  r record;
  v_tenant uuid;
  v_status text;
  v_found boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN r := OLD; ELSE r := NEW; END IF;
  SELECT e."tenant_id", e."status", true INTO v_tenant, v_status, v_found
    FROM public.exercises e WHERE e."id" = r."exercise_id" FOR NO KEY UPDATE;
  IF v_found IS NOT TRUE THEN
    RAISE EXCEPTION 'exercise_alternatives: oefening niet gevonden' USING ERRCODE = '23000';
  END IF;
  IF v_tenant IS DISTINCT FROM r."tenant_id" THEN
    RAISE EXCEPTION 'tenant_mismatch: alternatief hoort niet bij de onderneming van de oefening' USING ERRCODE = '23000';
  END IF;
  IF v_status <> 'active' THEN
    RAISE EXCEPTION 'exercise_archived: een gearchiveerde oefening is alleen-lezen (exercise_alternatives)' USING ERRCODE = '23000';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW."id" <> OLD."id" OR NEW."tenant_id" IS DISTINCT FROM OLD."tenant_id"
       OR NEW."exercise_id" <> OLD."exercise_id"
       OR NEW."alternative_exercise_id" <> OLD."alternative_exercise_id"
       OR NEW."created_at" <> OLD."created_at" THEN
      RAISE EXCEPTION 'exercise_alternatives: onveranderlijk veld gewijzigd' USING ERRCODE = '23000';
    END IF;
    RETURN NEW;
  END IF;
  -- INSERT
  v_found := NULL;
  SELECT e."tenant_id", e."status", true INTO v_tenant, v_status, v_found
    FROM public.exercises e WHERE e."id" = NEW."alternative_exercise_id" FOR KEY SHARE;
  IF v_found IS NOT TRUE THEN
    RAISE EXCEPTION 'invalid_alternative: onbekend alternatief' USING ERRCODE = '23000';
  END IF;
  IF v_tenant IS DISTINCT FROM NEW."tenant_id" THEN
    RAISE EXCEPTION 'tenant_mismatch: alternatief hoort bij een andere onderneming' USING ERRCODE = '23000';
  END IF;
  IF v_status <> 'active' THEN
    RAISE EXCEPTION 'invalid_alternative: het alternatief is gearchiveerd' USING ERRCODE = '23000';
  END IF;
  IF (SELECT count(*) FROM public.exercise_alternatives a WHERE a."exercise_id" = NEW."exercise_id") >= 10 THEN
    RAISE EXCEPTION 'alternatives_limit: hoogstens 10 alternatieven per oefening' USING ERRCODE = '23000';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "exercise_alternatives_guard" BEFORE INSERT OR UPDATE OR DELETE ON "exercise_alternatives"
  FOR EACH ROW EXECUTE FUNCTION "exercise_alternatives_guard"();

-- Media (D-140): het bestand hoort bij dezelfde onderneming, heeft doel `exercise_media`, eigenaarmodule `training`,
-- `owner_ref` = de oefening, en `kind` past bij het type; hoogstens 10 per oefening; bij een platformrij nooit
-- (`file_assets` kent alleen tenantbestanden).
CREATE FUNCTION "exercise_media_guard"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  r record;
  v_tenant uuid;
  v_status text;
  v_found boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN r := OLD; ELSE r := NEW; END IF;
  SELECT e."tenant_id", e."status", true INTO v_tenant, v_status, v_found
    FROM public.exercises e WHERE e."id" = r."exercise_id" FOR NO KEY UPDATE;
  IF v_found IS NOT TRUE THEN
    RAISE EXCEPTION 'exercise_media: oefening niet gevonden' USING ERRCODE = '23000';
  END IF;
  IF v_tenant IS DISTINCT FROM r."tenant_id" THEN
    RAISE EXCEPTION 'tenant_mismatch: media hoort niet bij de onderneming van de oefening' USING ERRCODE = '23000';
  END IF;
  IF v_status <> 'active' THEN
    RAISE EXCEPTION 'exercise_archived: een gearchiveerde oefening is alleen-lezen (exercise_media)' USING ERRCODE = '23000';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW."id" <> OLD."id" OR NEW."tenant_id" IS DISTINCT FROM OLD."tenant_id"
       OR NEW."exercise_id" <> OLD."exercise_id" OR NEW."file_id" <> OLD."file_id"
       OR NEW."kind" <> OLD."kind" OR NEW."created_at" <> OLD."created_at" THEN
      RAISE EXCEPTION 'exercise_media: onveranderlijk veld gewijzigd' USING ERRCODE = '23000';
    END IF;
    RETURN NEW;
  END IF;
  -- INSERT
  IF NEW."tenant_id" IS NULL THEN
    RAISE EXCEPTION 'invalid_media: een platformoefening heeft geen media' USING ERRCODE = '23000';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.file_assets f
    WHERE f."tenant_id" = NEW."tenant_id" AND f."id" = NEW."file_id"
      AND f."purpose" = 'exercise_media' AND f."owner_module" = 'training' AND f."owner_ref" = NEW."exercise_id"
      AND ((NEW."kind" = 'image' AND f."mime_type" LIKE 'image/%')
        OR (NEW."kind" = 'video' AND f."mime_type" = 'video/mp4'))
  ) THEN
    RAISE EXCEPTION 'invalid_media: het bestand hoort niet bij deze oefening of past niet bij het soort' USING ERRCODE = '23000';
  END IF;
  IF (SELECT count(*) FROM public.exercise_media m WHERE m."exercise_id" = NEW."exercise_id") >= 10 THEN
    RAISE EXCEPTION 'media_limit: hoogstens 10 mediabestanden per oefening' USING ERRCODE = '23000';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "exercise_media_guard" BEFORE INSERT OR UPDATE OR DELETE ON "exercise_media"
  FOR EACH ROW EXECUTE FUNCTION "exercise_media_guard"();

-- Rechten: expliciet per tabel per rol. Geen DEFAULT PRIVILEGES. -------------------------------------------------
REVOKE ALL ON TABLE "exercises", "exercise_muscle_groups", "exercise_equipment", "exercise_alternatives", "exercise_media" FROM PUBLIC;
-- livcoach_app: geen DELETE op `exercises` (archiveren, regel 7). De kindtabellen zijn configuratie van de oefening,
-- geen trainings- of voedingshistorie: de applicatie mag ze vervangen (DELETE en INSERT).
GRANT SELECT, INSERT ON TABLE "exercises" TO livcoach_app;
GRANT UPDATE ("name", "name_normalized", "instructions", "status", "archived_at", "updated_at") ON TABLE "exercises" TO livcoach_app;
GRANT SELECT, INSERT, DELETE ON TABLE "exercise_muscle_groups" TO livcoach_app;
GRANT UPDATE ("role", "updated_at") ON TABLE "exercise_muscle_groups" TO livcoach_app;
GRANT SELECT, INSERT, DELETE ON TABLE "exercise_equipment" TO livcoach_app;
GRANT SELECT, INSERT, DELETE ON TABLE "exercise_alternatives" TO livcoach_app;
GRANT UPDATE ("position", "note", "updated_at") ON TABLE "exercise_alternatives" TO livcoach_app;
GRANT SELECT, INSERT, DELETE ON TABLE "exercise_media" TO livcoach_app;
GRANT UPDATE ("caption", "position", "updated_at") ON TABLE "exercise_media" TO livcoach_app;
-- livcoach_platform, livcoach_worker, livcoach_readonly: bewust niets (D-016, D-061, D-111, D-137).

-- RLS: aan, geforceerd; per werkwoord, alleen voor de applicatierol (D-065, D-137). Lezen: ook platformrijen, maar
-- nooit zonder tenantcontext (faalt dicht). Schrijven: alleen de eigen onderneming; een platformrij is dus niet aan
-- te maken, te wijzigen of te archiveren. Geen delete-policy op `exercises`.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['exercises', 'exercise_muscle_groups', 'exercise_equipment', 'exercise_alternatives', 'exercise_media']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY "tenant_select" ON %I AS PERMISSIVE FOR SELECT TO livcoach_app
      USING (nullif(current_setting('app.tenant_id', true), '') IS NOT NULL
             AND ("tenant_id" IS NULL OR "tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid))$p$, t);
    EXECUTE format($p$CREATE POLICY "tenant_insert" ON %I AS PERMISSIVE FOR INSERT TO livcoach_app
      WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
    EXECUTE format($p$CREATE POLICY "tenant_update" ON %I AS PERMISSIVE FOR UPDATE TO livcoach_app
      USING ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
    IF t <> 'exercises' THEN
      EXECUTE format($p$CREATE POLICY "tenant_delete" ON %I AS PERMISSIVE FOR DELETE TO livcoach_app
        USING ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
    END IF;
  END LOOP;
END
$$;
