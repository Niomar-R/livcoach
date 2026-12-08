-- Pakketten (module CRM, D-117) en afspraken (module Scheduling, D-114), P2.3: tabellen (gegenereerd door Prisma
-- uit schema.prisma; de gegenereerde DropForeignKey/AddForeignKey voor `tenant_invitations` is verwijderd, die hoort
-- bij P2.2 en blijft `SET NULL (client_id)`) en daarna het handgeschreven deel.

-- CreateTable
CREATE TABLE "coaching_packages" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "price_cents" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'EUR',
    "duration_days" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'active',
    "archived_at" TIMESTAMPTZ(6),
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "coaching_packages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_packages" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "client_id" UUID NOT NULL,
    "package_id" UUID NOT NULL,
    "package_name" TEXT NOT NULL,
    "package_description" TEXT,
    "price_cents" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "duration_days" INTEGER,
    "starts_on" DATE NOT NULL,
    "ends_on" DATE,
    "status" TEXT NOT NULL DEFAULT 'active',
    "ended_at" TIMESTAMPTZ(6),
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_packages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "appointments" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "client_id" UUID NOT NULL,
    "trainer_user_id" UUID NOT NULL,
    "starts_at" TIMESTAMPTZ(6) NOT NULL,
    "ends_at" TIMESTAMPTZ(6) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'planned',
    "title" TEXT,
    "location" TEXT,
    "is_online" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT,
    "cancelled_at" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "appointments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "coaching_packages_tenant_id_status_idx" ON "coaching_packages"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "coaching_packages_tenant_id_id_key" ON "coaching_packages"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "client_packages_tenant_id_client_id_idx" ON "client_packages"("tenant_id", "client_id");

-- CreateIndex
CREATE INDEX "client_packages_tenant_id_package_id_idx" ON "client_packages"("tenant_id", "package_id");

-- CreateIndex
CREATE UNIQUE INDEX "client_packages_tenant_id_id_key" ON "client_packages"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "appointments_tenant_id_starts_at_idx" ON "appointments"("tenant_id", "starts_at");

-- CreateIndex
CREATE INDEX "appointments_tenant_id_client_id_starts_at_idx" ON "appointments"("tenant_id", "client_id", "starts_at");

-- CreateIndex
CREATE INDEX "appointments_tenant_id_trainer_user_id_starts_at_idx" ON "appointments"("tenant_id", "trainer_user_id", "starts_at");

-- CreateIndex
CREATE UNIQUE INDEX "appointments_tenant_id_id_key" ON "appointments"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "coaching_packages" ADD CONSTRAINT "coaching_packages_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_packages" ADD CONSTRAINT "client_packages_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_packages" ADD CONSTRAINT "client_packages_tenant_id_client_id_fkey" FOREIGN KEY ("tenant_id", "client_id") REFERENCES "clients"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_packages" ADD CONSTRAINT "client_packages_tenant_id_package_id_fkey" FOREIGN KEY ("tenant_id", "package_id") REFERENCES "coaching_packages"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_tenant_id_client_id_fkey" FOREIGN KEY ("tenant_id", "client_id") REFERENCES "clients"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_tenant_id_trainer_user_id_fkey" FOREIGN KEY ("tenant_id", "trainer_user_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Handgeschreven onderdeel (Prisma kan dit niet modelleren). Zie DATABASE_DESIGN.md §2, §3, §5, §9 en §17.
-- Soort: tenant, alle drie de tabellen. `coaching_packages` en `client_packages` zijn van CRM, `appointments`
-- van Scheduling. Platformrol (D-016, D-061, D-111): GEEN grant en GEEN policy op enige van deze tabellen;
-- `livcoach_worker` en `livcoach_readonly` ook niet (de worker alleen EXECUTE op de wisfunctie onderaan).
-- ---------------------------------------------------------------------------

-- Uitsluitingsconstraints op afspraken hebben gelijkheid op uuid in een GiST-index nodig. `btree_gist` is een
-- standaard contrib-extensie en als `trusted` gemarkeerd: de eigenaar van de database (livcoach_owner) mag haar aanmaken.
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- CHECK-constraints ---------------------------------------------------------------------------
ALTER TABLE "coaching_packages"
  ADD CONSTRAINT "coaching_packages_status_check" CHECK ("status" IN ('active', 'archived')),
  ADD CONSTRAINT "coaching_packages_archived_check" CHECK (("status" = 'archived') = ("archived_at" IS NOT NULL)),
  ADD CONSTRAINT "coaching_packages_name_check" CHECK (btrim("name") <> '' AND char_length("name") <= 120),
  ADD CONSTRAINT "coaching_packages_description_check" CHECK ("description" IS NULL OR char_length("description") <= 2000),
  -- Geld in gehele centen plus valutacode (D-070); de bovengrens (10 miljoen) is een vangnet tegen verkeerde invoer.
  ADD CONSTRAINT "coaching_packages_price_check" CHECK ("price_cents" BETWEEN 0 AND 1000000000),
  ADD CONSTRAINT "coaching_packages_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "coaching_packages_duration_check" CHECK ("duration_days" IS NULL OR "duration_days" BETWEEN 1 AND 3650);

ALTER TABLE "client_packages"
  ADD CONSTRAINT "client_packages_status_check" CHECK ("status" IN ('active', 'ended', 'cancelled')),
  ADD CONSTRAINT "client_packages_ended_check" CHECK (("status" = 'active') = ("ended_at" IS NULL)),
  ADD CONSTRAINT "client_packages_period_check" CHECK ("ends_on" IS NULL OR "ends_on" >= "starts_on"),
  ADD CONSTRAINT "client_packages_name_check" CHECK (btrim("package_name") <> '' AND char_length("package_name") <= 120),
  ADD CONSTRAINT "client_packages_description_check" CHECK ("package_description" IS NULL OR char_length("package_description") <= 2000),
  ADD CONSTRAINT "client_packages_price_check" CHECK ("price_cents" BETWEEN 0 AND 1000000000),
  ADD CONSTRAINT "client_packages_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "client_packages_duration_check" CHECK ("duration_days" IS NULL OR "duration_days" BETWEEN 1 AND 3650);

ALTER TABLE "appointments"
  ADD CONSTRAINT "appointments_status_check" CHECK ("status" IN ('planned', 'completed', 'cancelled')),
  ADD CONSTRAINT "appointments_period_check"
    CHECK ("ends_at" > "starts_at" AND "ends_at" - "starts_at" <= interval '24 hours'),
  ADD CONSTRAINT "appointments_status_times_check"
    CHECK (("status" = 'cancelled') = ("cancelled_at" IS NOT NULL)
           AND ("status" = 'completed') = ("completed_at" IS NOT NULL)),
  ADD CONSTRAINT "appointments_title_check" CHECK ("title" IS NULL OR (btrim("title") <> '' AND char_length("title") <= 120)),
  ADD CONSTRAINT "appointments_location_check" CHECK ("location" IS NULL OR (btrim("location") <> '' AND char_length("location") <= 200)),
  ADD CONSTRAINT "appointments_notes_check" CHECK ("notes" IS NULL OR char_length("notes") <= 2000);

-- Overlapregel (PL-01): één trainer kan niet op twee plekken tegelijk zijn en een klant heeft niet twee afspraken
-- tegelijk. Een geannuleerde afspraak telt niet mee; aansluitende afspraken (einde = begin) mogen ([) halfopen).
-- Een databaseconstraint, dus ook gelijktijdige aanvragen kunnen de regel niet omzeilen (23P01).
ALTER TABLE "appointments"
  ADD CONSTRAINT "appointments_trainer_no_overlap" EXCLUDE USING gist
    ("tenant_id" WITH =, "trainer_user_id" WITH =, tstzrange("starts_at", "ends_at") WITH &&)
    WHERE ("status" <> 'cancelled'),
  ADD CONSTRAINT "appointments_client_no_overlap" EXCLUDE USING gist
    ("tenant_id" WITH =, "client_id" WITH =, tstzrange("starts_at", "ends_at") WITH &&)
    WHERE ("status" <> 'cancelled');

-- Triggers (bedrijfsregels in de database) -----------------------------------------------------
-- Pakketdefinitie: sleutelvelden onveranderlijk. De prijs mag wel veranderen: lopende koppelingen houden hun
-- eigen momentopname (hieronder), dus een nieuwe prijs verandert niets van wat een klant kreeg.
CREATE FUNCTION "coaching_packages_guard"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF current_user = 'livcoach_owner' THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'coaching_packages: verwijderen is niet toegestaan (archiveren)' USING ERRCODE = '23000';
  END IF;
  IF NEW.id <> OLD.id OR NEW.tenant_id <> OLD.tenant_id OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'coaching_packages: onveranderlijk veld gewijzigd' USING ERRCODE = '23000';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "coaching_packages_guard" BEFORE UPDATE OR DELETE ON "coaching_packages"
  FOR EACH ROW EXECUTE FUNCTION "coaching_packages_guard"();

-- Koppeling: bij het koppelen legt de database zelf vast wat de klant kreeg (naam, omschrijving, prijs, valuta
-- en looptijd van het pakket op dat moment) en overschrijft wat de applicatie meestuurde; alleen een actief pakket
-- van dezelfde onderneming is te koppelen. De momentopname is daarna onveranderlijk; alleen periode en status
-- (active -> ended of cancelled, eenmalig) mogen veranderen, en een afgesloten koppeling verandert niet meer.
-- Verwijderen alleen door de eigenaarsrol, via de wisinterface.
CREATE FUNCTION "client_packages_guard"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  p public.coaching_packages%ROWTYPE;
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- FOR SHARE: een gelijktijdig archiveren van het pakket wacht tot deze koppeling klaar is.
    SELECT * INTO p FROM public.coaching_packages cp
      WHERE cp.tenant_id = NEW.tenant_id AND cp.id = NEW.package_id FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'client_packages: pakket niet gevonden' USING ERRCODE = '23503';
    END IF;
    IF p.status <> 'active' THEN
      RAISE EXCEPTION 'client_packages: een gearchiveerd pakket is niet te koppelen' USING ERRCODE = '23000';
    END IF;
    NEW.package_name := p.name;
    NEW.package_description := p.description;
    NEW.price_cents := p.price_cents;
    NEW.currency := p.currency;
    NEW.duration_days := p.duration_days;
    NEW.status := 'active';
    NEW.ended_at := NULL;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF current_user = 'livcoach_owner' THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'client_packages: verwijderen is niet toegestaan' USING ERRCODE = '23000';
  END IF;
  IF NEW.id <> OLD.id OR NEW.tenant_id <> OLD.tenant_id OR NEW.client_id <> OLD.client_id
     OR NEW.package_id <> OLD.package_id OR NEW.package_name <> OLD.package_name
     OR NEW.package_description IS DISTINCT FROM OLD.package_description
     OR NEW.price_cents <> OLD.price_cents OR NEW.currency <> OLD.currency
     OR NEW.duration_days IS DISTINCT FROM OLD.duration_days
     OR NEW.created_at <> OLD.created_at OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'client_packages: onveranderlijk veld gewijzigd' USING ERRCODE = '23000';
  END IF;
  IF OLD.status <> 'active'
     AND (NEW.status <> OLD.status OR NEW.starts_on <> OLD.starts_on OR NEW.ends_on IS DISTINCT FROM OLD.ends_on
          OR NEW.ended_at IS DISTINCT FROM OLD.ended_at) THEN
    RAISE EXCEPTION 'client_packages: een afgesloten koppeling is niet te wijzigen' USING ERRCODE = '23000';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "client_packages_guard" BEFORE INSERT OR UPDATE OR DELETE ON "client_packages"
  FOR EACH ROW EXECUTE FUNCTION "client_packages_guard"();

-- Afspraak: een nieuwe afspraak is altijd `planned`; klant en aanmaakgegevens zijn onveranderlijk; planned ->
-- completed of cancelled is eenmalig. Daarna verandert alleen de interne notitie nog (historie blijft staan, regel 7).
-- Verwijderen alleen door de eigenaarsrol, via de wisinterface.
CREATE FUNCTION "appointments_guard"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'planned' THEN
      RAISE EXCEPTION 'appointments: een nieuwe afspraak is altijd gepland' USING ERRCODE = '23000';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF current_user = 'livcoach_owner' THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'appointments: verwijderen is niet toegestaan (annuleren)' USING ERRCODE = '23000';
  END IF;
  IF NEW.id <> OLD.id OR NEW.tenant_id <> OLD.tenant_id OR NEW.client_id <> OLD.client_id
     OR NEW.created_at <> OLD.created_at OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'appointments: onveranderlijk veld gewijzigd' USING ERRCODE = '23000';
  END IF;
  IF OLD.status <> 'planned'
     AND (NEW.status <> OLD.status OR NEW.trainer_user_id <> OLD.trainer_user_id
          OR NEW.starts_at <> OLD.starts_at OR NEW.ends_at <> OLD.ends_at
          OR NEW.title IS DISTINCT FROM OLD.title OR NEW.location IS DISTINCT FROM OLD.location
          OR NEW.is_online <> OLD.is_online
          OR NEW.cancelled_at IS DISTINCT FROM OLD.cancelled_at
          OR NEW.completed_at IS DISTINCT FROM OLD.completed_at) THEN
    RAISE EXCEPTION 'appointments: een afgeronde of geannuleerde afspraak is niet te wijzigen' USING ERRCODE = '23000';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "appointments_guard" BEFORE INSERT OR UPDATE OR DELETE ON "appointments"
  FOR EACH ROW EXECUTE FUNCTION "appointments_guard"();

-- Rechten: expliciet per tabel per rol. Geen DEFAULT PRIVILEGES. ----------------------------------
REVOKE ALL ON TABLE "coaching_packages", "client_packages", "appointments" FROM PUBLIC;
-- livcoach_app: geen DELETE (archiveren, annuleren; regel 7). Fysiek wissen alleen via de wisfuncties onderaan.
GRANT SELECT, INSERT, UPDATE ON TABLE "coaching_packages" TO livcoach_app;
GRANT SELECT, INSERT ON TABLE "client_packages" TO livcoach_app;
GRANT UPDATE ("starts_on", "ends_on", "status", "ended_at", "updated_at") ON TABLE "client_packages" TO livcoach_app;
GRANT SELECT, INSERT ON TABLE "appointments" TO livcoach_app;
GRANT UPDATE ("trainer_user_id", "starts_at", "ends_at", "status", "title", "location", "is_online", "notes",
              "cancelled_at", "completed_at", "updated_at") ON TABLE "appointments" TO livcoach_app;
-- livcoach_platform, livcoach_worker, livcoach_readonly: bewust niets op deze tabellen (D-016, D-061, D-111).

-- RLS: aan, geforceerd, `tenant_isolation` voor de applicatierol (DATABASE_DESIGN.md §3.2). -----------
DO $rls$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['coaching_packages', 'client_packages', 'appointments']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY "tenant_isolation" ON %I AS PERMISSIVE FOR ALL TO livcoach_app
      USING      ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  END LOOP;
  -- De wisfuncties (hieronder) draaien als eigenaar en zien, ook onder FORCE ROW LEVEL SECURITY, alleen de
  -- rijen van de onderneming in de huidige context. `coaching_packages` is geen persoonsgegeven: geen policy.
  FOREACH t IN ARRAY ARRAY['client_packages', 'appointments']
  LOOP
    EXECUTE format($p$CREATE POLICY "erase_definer" ON %I AS PERMISSIVE FOR ALL TO livcoach_owner
      USING      ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  END LOOP;
END
$rls$;

-- Wisinterface Scheduling (D-124): wist alle afspraken van één klant in de huidige tenantcontext. Zelfde patroon
-- als `crm_erase_client` (SECURITY DEFINER als eigenaar, tenant uit `app.tenant_id`, faalt zonder context, EXECUTE
-- alleen voor `livcoach_worker`, nooit voor de API-rol). Scheduling raakt de tabel `clients` niet aan en kent het
-- dossier alleen via `client_id`: een tweede aanroep (herstart van de job) vindt niets meer en is dus veilig.
-- VOLGORDE: het verwijderproces van Privacy wist de afspraken vóór het dossier (`crm_erase_client`), omdat
-- `appointments.client_id` naar `clients` verwijst (ON DELETE RESTRICT); de omgekeerde volgorde faalt dicht.
-- Schrijft een auditregel zonder persoonsgegevens en geeft het aantal terug.
CREATE POLICY "erase_definer_insert_scheduling" ON "audit_logs" AS PERMISSIVE FOR INSERT TO livcoach_owner
  WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    AND "action" = 'scheduling.client.erased');

CREATE FUNCTION "scheduling_erase_client"(p_client_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
  n_appointments int;
BEGIN
  IF v_tenant IS NULL THEN
    RAISE EXCEPTION 'scheduling_erase_client: geen tenantcontext' USING ERRCODE = 'insufficient_privilege';
  END IF;
  DELETE FROM public.appointments WHERE tenant_id = v_tenant AND client_id = p_client_id;
  GET DIAGNOSTICS n_appointments = ROW_COUNT;
  INSERT INTO public.audit_logs (id, tenant_id, actor_type, action, target_type, target_id, metadata)
  VALUES (uuidv7(), v_tenant, 'system', 'scheduling.client.erased', 'client', p_client_id,
    jsonb_build_object('appointments', n_appointments));
  RETURN jsonb_build_object('appointments', n_appointments);
END
$$;
REVOKE ALL ON FUNCTION "scheduling_erase_client"(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "scheduling_erase_client"(uuid) TO livcoach_worker;

-- `crm_erase_client` (P2.2) wist nu ook de pakketkoppelingen van de klant (CRM is eigenaar van `client_packages`;
-- ze verwijzen naar `clients`). De afspraken van Scheduling verwijdert `scheduling_erase_client`, die eerst draait.
-- Zelfde handtekening en rechten als voorheen (EXECUTE alleen `livcoach_worker`).
CREATE OR REPLACE FUNCTION "crm_erase_client"(p_client_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
  n_answers int; n_intakes int; n_goals int; n_notes int; n_docs int; n_prefs int; n_consents int;
  n_history int; n_profiles int; n_clients int; n_packages int;
  v_files uuid[]; n_files int;
BEGIN
  IF v_tenant IS NULL THEN
    RAISE EXCEPTION 'crm_erase_client: geen tenantcontext' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.clients c WHERE c.tenant_id = v_tenant AND c.id = p_client_id) THEN
    RAISE EXCEPTION 'crm_erase_client: klant niet gevonden' USING ERRCODE = 'no_data_found';
  END IF;
  SELECT coalesce(array_agg(d.file_id ORDER BY d.id), ARRAY[]::uuid[]) INTO v_files
    FROM public.client_documents d WHERE d.tenant_id = v_tenant AND d.client_id = p_client_id;
  DELETE FROM public.intake_answers a WHERE a.tenant_id = v_tenant
    AND a.intake_id IN (SELECT i.id FROM public.client_intakes i WHERE i.tenant_id = v_tenant AND i.client_id = p_client_id);
  GET DIAGNOSTICS n_answers = ROW_COUNT;
  DELETE FROM public.client_intakes WHERE tenant_id = v_tenant AND client_id = p_client_id;
  GET DIAGNOSTICS n_intakes = ROW_COUNT;
  DELETE FROM public.client_goals WHERE tenant_id = v_tenant AND client_id = p_client_id;
  GET DIAGNOSTICS n_goals = ROW_COUNT;
  DELETE FROM public.client_notes WHERE tenant_id = v_tenant AND client_id = p_client_id;
  GET DIAGNOSTICS n_notes = ROW_COUNT;
  DELETE FROM public.client_documents WHERE tenant_id = v_tenant AND client_id = p_client_id;
  GET DIAGNOSTICS n_docs = ROW_COUNT;
  DELETE FROM public.client_preferences WHERE tenant_id = v_tenant AND client_id = p_client_id;
  GET DIAGNOSTICS n_prefs = ROW_COUNT;
  DELETE FROM public.client_consents WHERE tenant_id = v_tenant AND client_id = p_client_id;
  GET DIAGNOSTICS n_consents = ROW_COUNT;
  DELETE FROM public.client_status_history WHERE tenant_id = v_tenant AND client_id = p_client_id;
  GET DIAGNOSTICS n_history = ROW_COUNT;
  DELETE FROM public.client_packages WHERE tenant_id = v_tenant AND client_id = p_client_id;
  GET DIAGNOSTICS n_packages = ROW_COUNT;
  DELETE FROM public.client_profiles WHERE tenant_id = v_tenant AND client_id = p_client_id;
  GET DIAGNOSTICS n_profiles = ROW_COUNT;
  DELETE FROM public.clients WHERE tenant_id = v_tenant AND id = p_client_id;
  GET DIAGNOSTICS n_clients = ROW_COUNT;
  WITH gone AS (
    UPDATE public.file_assets f SET status = 'deleted', deleted_at = now()
    WHERE f.tenant_id = v_tenant AND f.id = ANY (v_files) AND f.purpose = 'client_document' AND f.status <> 'deleted'
    RETURNING f.id
  ), ev AS (
    INSERT INTO public.outbox_events (id, tenant_id, event_type, payload)
    SELECT uuidv7(), v_tenant, 'files.file.deleted', jsonb_build_object('fileId', g.id) FROM gone g
    RETURNING 1
  ), au AS (
    INSERT INTO public.audit_logs (id, tenant_id, actor_type, action, target_type, target_id)
    SELECT uuidv7(), v_tenant, 'system', 'files.file.deleted', 'file', g.id FROM gone g
    RETURNING 1
  )
  SELECT count(*) INTO n_files FROM gone;
  INSERT INTO public.audit_logs (id, tenant_id, actor_type, action, target_type, target_id, metadata)
  VALUES (uuidv7(), v_tenant, 'system', 'crm.client.erased', 'client', p_client_id,
    jsonb_build_object('files', n_files));
  RETURN jsonb_build_object('file_ids', to_jsonb(v_files), 'files', n_files, 'intake_answers', n_answers, 'client_intakes', n_intakes, 'client_goals', n_goals,
    'client_notes', n_notes, 'client_documents', n_docs, 'client_preferences', n_prefs,
    'client_consents', n_consents, 'client_packages', n_packages, 'client_status_history', n_history, 'client_profiles', n_profiles,
    'clients', n_clients);
END
$$;
REVOKE ALL ON FUNCTION "crm_erase_client"(uuid) FROM PUBLIC;
-- Alleen de worker van het Privacy-verwijderproces; nooit de API-rol (onomkeerbaar, rule 7).
GRANT EXECUTE ON FUNCTION "crm_erase_client"(uuid) TO livcoach_worker;
