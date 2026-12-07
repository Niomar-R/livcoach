-- Module CRM (P2.2): tabellen (gegenereerd door Prisma uit schema.prisma) en daarna het handgeschreven deel.

-- CreateTable
CREATE TABLE "clients" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "user_id" UUID,
    "status" TEXT NOT NULL DEFAULT 'prospect',
    "first_name" TEXT NOT NULL,
    "last_name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "email_normalized" TEXT NOT NULL,
    "phone" TEXT,
    "intake_open_for_client" BOOLEAN NOT NULL DEFAULT false,
    "archived_at" TIMESTAMPTZ(6),
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "clients_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_profiles" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "client_id" UUID NOT NULL,
    "date_of_birth" DATE,
    "sex" TEXT,
    "height_cm" DECIMAL(4,1),
    "address_line" TEXT,
    "postal_code" TEXT,
    "city" TEXT,
    "country" CHAR(2),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_goals" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "client_id" UUID NOT NULL,
    "description" TEXT NOT NULL,
    "target_date" DATE,
    "status" TEXT NOT NULL DEFAULT 'open',
    "archived_at" TIMESTAMPTZ(6),
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_goals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "intake_forms" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "archived_at" TIMESTAMPTZ(6),
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "intake_forms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "intake_form_versions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "form_id" UUID NOT NULL,
    "version_no" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "published_at" TIMESTAMPTZ(6),
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "intake_form_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "intake_questions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "form_version_id" UUID NOT NULL,
    "question_key" TEXT NOT NULL,
    "question_text" TEXT NOT NULL,
    "help_text" TEXT,
    "answer_type" TEXT NOT NULL,
    "options" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "required" BOOLEAN NOT NULL DEFAULT false,
    "position" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "intake_questions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_intakes" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "client_id" UUID NOT NULL,
    "form_version_id" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "submitted_at" TIMESTAMPTZ(6),
    "submitted_by" UUID,
    "reviewed_at" TIMESTAMPTZ(6),
    "reviewed_by" UUID,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_intakes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "intake_answers" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "intake_id" UUID NOT NULL,
    "question_key" TEXT NOT NULL,
    "question_text" TEXT NOT NULL,
    "answer_type" TEXT NOT NULL,
    "answer" TEXT,
    "answer_choices" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "answered_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "intake_answers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_notes" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "client_id" UUID NOT NULL,
    "author_user_id" UUID NOT NULL,
    "body" TEXT NOT NULL,
    "archived_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_notes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_documents" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "client_id" UUID NOT NULL,
    "file_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "visible_to_client" BOOLEAN NOT NULL DEFAULT false,
    "archived_at" TIMESTAMPTZ(6),
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_preferences" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "client_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_preferences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_consents" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "client_id" UUID NOT NULL,
    "consent_type" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "granted_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "recorded_by" UUID,
    "withdrawn_at" TIMESTAMPTZ(6),
    "withdrawn_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_consents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_status_history" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "client_id" UUID NOT NULL,
    "from_status" TEXT,
    "to_status" TEXT NOT NULL,
    "changed_by" UUID,
    "changed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_status_history_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "clients_tenant_id_last_name_first_name_idx" ON "clients"("tenant_id", "last_name", "first_name");

-- CreateIndex
CREATE INDEX "clients_tenant_id_status_idx" ON "clients"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "clients_tenant_id_id_key" ON "clients"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "clients_tenant_id_user_id_key" ON "clients"("tenant_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "clients_tenant_id_email_normalized_key" ON "clients"("tenant_id", "email_normalized");

-- CreateIndex
CREATE UNIQUE INDEX "client_profiles_tenant_id_id_key" ON "client_profiles"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "client_profiles_tenant_id_client_id_key" ON "client_profiles"("tenant_id", "client_id");

-- CreateIndex
CREATE INDEX "client_goals_tenant_id_client_id_idx" ON "client_goals"("tenant_id", "client_id");

-- CreateIndex
CREATE UNIQUE INDEX "client_goals_tenant_id_id_key" ON "client_goals"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "intake_forms_tenant_id_id_key" ON "intake_forms"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "intake_form_versions_tenant_id_id_key" ON "intake_form_versions"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "intake_form_versions_tenant_id_form_id_version_no_key" ON "intake_form_versions"("tenant_id", "form_id", "version_no");

-- CreateIndex
CREATE UNIQUE INDEX "intake_questions_tenant_id_id_key" ON "intake_questions"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "intake_questions_tenant_id_form_version_id_question_key_key" ON "intake_questions"("tenant_id", "form_version_id", "question_key");

-- CreateIndex
CREATE INDEX "client_intakes_tenant_id_client_id_idx" ON "client_intakes"("tenant_id", "client_id");

-- CreateIndex
CREATE UNIQUE INDEX "client_intakes_tenant_id_id_key" ON "client_intakes"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "intake_answers_tenant_id_id_key" ON "intake_answers"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "intake_answers_tenant_id_intake_id_question_key_key" ON "intake_answers"("tenant_id", "intake_id", "question_key");

-- CreateIndex
CREATE INDEX "client_notes_tenant_id_client_id_idx" ON "client_notes"("tenant_id", "client_id");

-- CreateIndex
CREATE UNIQUE INDEX "client_notes_tenant_id_id_key" ON "client_notes"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "client_documents_tenant_id_client_id_idx" ON "client_documents"("tenant_id", "client_id");

-- CreateIndex
CREATE UNIQUE INDEX "client_documents_tenant_id_id_key" ON "client_documents"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "client_documents_tenant_id_file_id_key" ON "client_documents"("tenant_id", "file_id");

-- CreateIndex
CREATE UNIQUE INDEX "client_preferences_tenant_id_id_key" ON "client_preferences"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "client_preferences_tenant_id_client_id_key_key" ON "client_preferences"("tenant_id", "client_id", "key");

-- CreateIndex
CREATE INDEX "client_consents_tenant_id_client_id_idx" ON "client_consents"("tenant_id", "client_id");

-- CreateIndex
CREATE UNIQUE INDEX "client_consents_tenant_id_id_key" ON "client_consents"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "client_status_history_tenant_id_client_id_changed_at_idx" ON "client_status_history"("tenant_id", "client_id", "changed_at");

-- CreateIndex
CREATE UNIQUE INDEX "client_status_history_tenant_id_id_key" ON "client_status_history"("tenant_id", "id");


ALTER TABLE "clients" ADD CONSTRAINT "clients_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "clients" ADD CONSTRAINT "clients_tenant_id_user_id_fkey" FOREIGN KEY ("tenant_id", "user_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "client_profiles" ADD CONSTRAINT "client_profiles_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "client_profiles" ADD CONSTRAINT "client_profiles_tenant_id_client_id_fkey" FOREIGN KEY ("tenant_id", "client_id") REFERENCES "clients"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "client_goals" ADD CONSTRAINT "client_goals_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "client_goals" ADD CONSTRAINT "client_goals_tenant_id_client_id_fkey" FOREIGN KEY ("tenant_id", "client_id") REFERENCES "clients"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "intake_forms" ADD CONSTRAINT "intake_forms_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "intake_form_versions" ADD CONSTRAINT "intake_form_versions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "intake_form_versions" ADD CONSTRAINT "intake_form_versions_tenant_id_form_id_fkey" FOREIGN KEY ("tenant_id", "form_id") REFERENCES "intake_forms"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "intake_questions" ADD CONSTRAINT "intake_questions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "intake_questions" ADD CONSTRAINT "intake_questions_tenant_id_form_version_id_fkey" FOREIGN KEY ("tenant_id", "form_version_id") REFERENCES "intake_form_versions"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "client_intakes" ADD CONSTRAINT "client_intakes_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "client_intakes" ADD CONSTRAINT "client_intakes_tenant_id_client_id_fkey" FOREIGN KEY ("tenant_id", "client_id") REFERENCES "clients"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "client_intakes" ADD CONSTRAINT "client_intakes_tenant_id_form_version_id_fkey" FOREIGN KEY ("tenant_id", "form_version_id") REFERENCES "intake_form_versions"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "intake_answers" ADD CONSTRAINT "intake_answers_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "intake_answers" ADD CONSTRAINT "intake_answers_tenant_id_intake_id_fkey" FOREIGN KEY ("tenant_id", "intake_id") REFERENCES "client_intakes"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "client_notes" ADD CONSTRAINT "client_notes_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "client_notes" ADD CONSTRAINT "client_notes_tenant_id_client_id_fkey" FOREIGN KEY ("tenant_id", "client_id") REFERENCES "clients"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "client_notes" ADD CONSTRAINT "client_notes_tenant_id_author_user_id_fkey" FOREIGN KEY ("tenant_id", "author_user_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "client_documents" ADD CONSTRAINT "client_documents_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "client_documents" ADD CONSTRAINT "client_documents_tenant_id_client_id_fkey" FOREIGN KEY ("tenant_id", "client_id") REFERENCES "clients"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "client_documents" ADD CONSTRAINT "client_documents_tenant_id_file_id_fkey" FOREIGN KEY ("tenant_id", "file_id") REFERENCES "file_assets"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "client_preferences" ADD CONSTRAINT "client_preferences_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "client_preferences" ADD CONSTRAINT "client_preferences_tenant_id_client_id_fkey" FOREIGN KEY ("tenant_id", "client_id") REFERENCES "clients"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "client_consents" ADD CONSTRAINT "client_consents_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "client_consents" ADD CONSTRAINT "client_consents_tenant_id_client_id_fkey" FOREIGN KEY ("tenant_id", "client_id") REFERENCES "clients"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "client_status_history" ADD CONSTRAINT "client_status_history_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "client_status_history" ADD CONSTRAINT "client_status_history_tenant_id_client_id_fkey" FOREIGN KEY ("tenant_id", "client_id") REFERENCES "clients"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Handgeschreven onderdeel (Prisma kan dit niet modelleren). Module CRM (P2.2). Zie
-- DATABASE_DESIGN.md §2, §3 en §5, SECURITY_PRIVACY.md en IDENTITY_ACCESS.md §7. Soort: tenant, alle
-- 13 tabellen. De tabellen bevatten gezondheidsgegevens (AVG art. 9).
--
-- Platformrol (D-016, D-061, D-111): GEEN grant en GEEN policy op enige CRM-tabel. De catalogus- en
-- isolatietests bewaken dat. De worker-rol heeft ook niets (D-128). `livcoach_readonly` ook niet.
-- ---------------------------------------------------------------------------

-- CHECK-constraints ---------------------------------------------------------------------------
ALTER TABLE "clients"
  -- De exacte statusset is een open punt in FUNCTIONAL_DESIGN.md §4.1; dit is de gekozen startset.
  ADD CONSTRAINT "clients_status_check" CHECK ("status" IN ('prospect', 'active', 'paused', 'ended')),
  ADD CONSTRAINT "clients_name_check"
    CHECK (btrim("first_name") <> '' AND btrim("last_name") <> ''
           AND char_length("first_name") <= 100 AND char_length("last_name") <= 100),
  -- Normaliseren = witruimte weg en kleine letters, niets anders (zoals `users`, D-003).
  ADD CONSTRAINT "clients_email_normalized_check"
    CHECK ("email_normalized" = lower(btrim("email")) AND btrim("email") <> '' AND char_length("email") <= 254),
  ADD CONSTRAINT "clients_phone_check" CHECK ("phone" IS NULL OR char_length("phone") BETWEEN 3 AND 30),
  ADD CONSTRAINT "clients_archived_check" CHECK ("archived_at" IS NULL OR "archived_at" >= "created_at");

ALTER TABLE "client_profiles"
  ADD CONSTRAINT "client_profiles_sex_check" CHECK ("sex" IS NULL OR "sex" IN ('female', 'male', 'other')),
  ADD CONSTRAINT "client_profiles_height_check" CHECK ("height_cm" IS NULL OR "height_cm" BETWEEN 50 AND 260),
  ADD CONSTRAINT "client_profiles_birth_check" CHECK ("date_of_birth" IS NULL OR "date_of_birth" >= DATE '1900-01-01'),
  ADD CONSTRAINT "client_profiles_country_check" CHECK ("country" IS NULL OR "country" ~ '^[A-Z]{2}$'),
  ADD CONSTRAINT "client_profiles_text_check"
    CHECK (char_length(coalesce("address_line", '')) <= 200 AND char_length(coalesce("postal_code", '')) <= 20
           AND char_length(coalesce("city", '')) <= 100);

ALTER TABLE "client_goals"
  ADD CONSTRAINT "client_goals_status_check" CHECK ("status" IN ('open', 'achieved', 'abandoned')),
  ADD CONSTRAINT "client_goals_description_check" CHECK (char_length("description") BETWEEN 1 AND 2000);

ALTER TABLE "intake_forms"
  ADD CONSTRAINT "intake_forms_name_check" CHECK (char_length(btrim("name")) BETWEEN 1 AND 200),
  ADD CONSTRAINT "intake_forms_description_check" CHECK ("description" IS NULL OR char_length("description") <= 2000);

ALTER TABLE "intake_form_versions"
  ADD CONSTRAINT "intake_form_versions_no_check" CHECK ("version_no" >= 1),
  ADD CONSTRAINT "intake_form_versions_status_check" CHECK ("status" IN ('draft', 'published')),
  ADD CONSTRAINT "intake_form_versions_published_check" CHECK (("status" = 'published') = ("published_at" IS NOT NULL));

ALTER TABLE "intake_questions"
  ADD CONSTRAINT "intake_questions_key_check" CHECK ("question_key" ~ '^[a-z][a-z0-9_]{0,63}$'),
  ADD CONSTRAINT "intake_questions_text_check" CHECK (char_length(btrim("question_text")) BETWEEN 1 AND 1000),
  ADD CONSTRAINT "intake_questions_help_check" CHECK ("help_text" IS NULL OR char_length("help_text") <= 2000),
  ADD CONSTRAINT "intake_questions_type_check"
    CHECK ("answer_type" IN ('text', 'long_text', 'number', 'boolean', 'single_choice', 'multi_choice', 'date')),
  -- Keuzevragen hebben 2 tot 50 opties, andere vragen geen.
  ADD CONSTRAINT "intake_questions_options_check"
    CHECK (CASE WHEN "answer_type" IN ('single_choice', 'multi_choice')
                THEN cardinality("options") BETWEEN 2 AND 50
                ELSE cardinality("options") = 0 END),
  ADD CONSTRAINT "intake_questions_position_check" CHECK ("position" >= 0);

ALTER TABLE "client_intakes"
  ADD CONSTRAINT "client_intakes_status_check" CHECK ("status" IN ('draft', 'submitted', 'completed')),
  ADD CONSTRAINT "client_intakes_submitted_check" CHECK (("status" = 'draft') = ("submitted_at" IS NULL)),
  ADD CONSTRAINT "client_intakes_reviewed_check" CHECK (("status" = 'completed') = ("reviewed_at" IS NOT NULL));

ALTER TABLE "intake_answers"
  ADD CONSTRAINT "intake_answers_type_check"
    CHECK ("answer_type" IN ('text', 'long_text', 'number', 'boolean', 'single_choice', 'multi_choice', 'date')),
  -- Een meerkeuzeantwoord staat in `answer_choices`, elk ander antwoord in `answer`.
  ADD CONSTRAINT "intake_answers_value_check"
    CHECK (CASE WHEN "answer_type" = 'multi_choice'
                THEN "answer" IS NULL AND cardinality("answer_choices") BETWEEN 1 AND 50
                ELSE "answer" IS NOT NULL AND char_length("answer") <= 8000 AND cardinality("answer_choices") = 0 END),
  ADD CONSTRAINT "intake_answers_key_check" CHECK ("question_key" ~ '^[a-z][a-z0-9_]{0,63}$');

ALTER TABLE "client_notes"
  ADD CONSTRAINT "client_notes_body_check" CHECK (char_length(btrim("body")) BETWEEN 1 AND 20000);

ALTER TABLE "client_documents"
  ADD CONSTRAINT "client_documents_title_check" CHECK (char_length(btrim("title")) BETWEEN 1 AND 200);

ALTER TABLE "client_preferences"
  ADD CONSTRAINT "client_preferences_key_check" CHECK ("key" ~ '^[a-z][a-z0-9_.]{0,63}$'),
  ADD CONSTRAINT "client_preferences_value_check" CHECK (char_length("value") BETWEEN 1 AND 1000);

ALTER TABLE "client_consents"
  ADD CONSTRAINT "client_consents_type_check"
    CHECK ("consent_type" IN ('health_data_processing', 'privacy_statement', 'progress_photos')),
  ADD CONSTRAINT "client_consents_version_check" CHECK (char_length(btrim("version")) BETWEEN 1 AND 50),
  ADD CONSTRAINT "client_consents_source_check"
    CHECK ("source" IN ('invitation_accept', 'trainer_recorded', 'client_app')),
  ADD CONSTRAINT "client_consents_withdrawn_check"
    CHECK (("withdrawn_at" IS NULL) = ("withdrawn_by" IS NULL) AND ("withdrawn_at" IS NULL OR "withdrawn_at" >= "granted_at"));

-- Hoogstens één geldige (niet ingetrokken) toestemming per klant en soort.
CREATE UNIQUE INDEX "client_consents_active_key"
  ON "client_consents"("tenant_id", "client_id", "consent_type") WHERE "withdrawn_at" IS NULL;

ALTER TABLE "client_status_history"
  ADD CONSTRAINT "client_status_history_from_check"
    CHECK ("from_status" IS NULL OR "from_status" IN ('prospect', 'active', 'paused', 'ended')),
  ADD CONSTRAINT "client_status_history_to_check" CHECK ("to_status" IN ('prospect', 'active', 'paused', 'ended')),
  ADD CONSTRAINT "client_status_history_change_check" CHECK ("from_status" IS DISTINCT FROM "to_status");

-- Statusgeschiedenis (CL-01): een trigger legt elke statuswijziging vast, ook als de applicatie het vergeet.
-- De gebruiker komt uit de transactielokale instelling `app.actor_id` (gezet door de service naast
-- `app.tenant_id`; pooling-veilig, nooit een sessie-SET). Zonder instelling blijft `changed_by` leeg
-- (systeemwijziging). De trigger draait als aanroeper: de applicatierol heeft INSERT op de historietabel.
CREATE FUNCTION "clients_status_history"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_actor uuid := nullif(current_setting('app.actor_id', true), '')::uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.client_status_history (id, tenant_id, client_id, from_status, to_status, changed_by, changed_at)
    VALUES (uuidv7(), NEW.tenant_id, NEW.id, NULL, NEW.status, v_actor, clock_timestamp());
  ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO public.client_status_history (id, tenant_id, client_id, from_status, to_status, changed_by, changed_at)
    VALUES (uuidv7(), NEW.tenant_id, NEW.id, OLD.status, NEW.status, v_actor, clock_timestamp());
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER "clients_status_history" AFTER INSERT OR UPDATE OF "status" ON "clients"
  FOR EACH ROW EXECUTE FUNCTION "clients_status_history"();

-- Onveranderlijke velden van een klant; het account (`user_id`) wordt eenmalig gekoppeld en daarna nooit gewijzigd.
CREATE FUNCTION "clients_guard"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NEW.id <> OLD.id OR NEW.tenant_id <> OLD.tenant_id OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'clients: onveranderlijk veld gewijzigd' USING ERRCODE = '23000';
  END IF;
  IF OLD.user_id IS NOT NULL AND NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'clients: het gekoppelde account is onveranderlijk' USING ERRCODE = '23000';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "clients_guard" BEFORE UPDATE ON "clients"
  FOR EACH ROW EXECUTE FUNCTION "clients_guard"();

-- Alleen toevoegen: geschiedenis en toestemmingen. Wijzigen kan nooit; verwijderen alleen door de
-- eigenaarsrol, en dat gebeurt uitsluitend via `crm_erase_client` (wisinterface, D-124): de
-- SECURITY DEFINER-functie draait als `livcoach_owner`, de applicatierol heeft geen DELETE-grant.
CREATE FUNCTION "crm_append_only"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_user = 'livcoach_owner' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION '%: alleen toevoegen (% geweigerd)', TG_TABLE_NAME, TG_OP USING ERRCODE = '23000';
END
$$;
CREATE TRIGGER "client_status_history_append_only" BEFORE UPDATE OR DELETE ON "client_status_history"
  FOR EACH ROW EXECUTE FUNCTION "crm_append_only"();

-- Toestemmingen: intrekken zet eenmalig `withdrawn_at` (en `withdrawn_by`); niets anders verandert.
CREATE FUNCTION "client_consents_guard"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF current_user = 'livcoach_owner' THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'client_consents: verwijderen is niet toegestaan' USING ERRCODE = '23000';
  END IF;
  IF OLD.withdrawn_at IS NOT NULL
     OR NEW.withdrawn_at IS NULL
     OR NEW.id <> OLD.id OR NEW.tenant_id <> OLD.tenant_id OR NEW.client_id <> OLD.client_id
     OR NEW.consent_type <> OLD.consent_type OR NEW.version <> OLD.version OR NEW.source <> OLD.source
     OR NEW.granted_at <> OLD.granted_at OR NEW.recorded_by IS DISTINCT FROM OLD.recorded_by
     OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'client_consents: alleen eenmalig intrekken is toegestaan' USING ERRCODE = '23000';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "client_consents_guard" BEFORE UPDATE OR DELETE ON "client_consents"
  FOR EACH ROW EXECUTE FUNCTION "client_consents_guard"();

-- Intakesjabloon: een gepubliceerde versie en haar vragen zijn onveranderlijk (oude antwoorden blijven
-- leesbaar en vergelijkbaar). Publiceren (draft -> published) is eenmalig en onomkeerbaar.
CREATE FUNCTION "intake_form_versions_guard"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NEW.id <> OLD.id OR NEW.tenant_id <> OLD.tenant_id OR NEW.form_id <> OLD.form_id
     OR NEW.version_no <> OLD.version_no OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'intake_form_versions: onveranderlijk veld gewijzigd' USING ERRCODE = '23000';
  END IF;
  IF OLD.status = 'published' THEN
    RAISE EXCEPTION 'intake_form_versions: een gepubliceerde versie is onveranderlijk' USING ERRCODE = '23000';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "intake_form_versions_guard" BEFORE UPDATE ON "intake_form_versions"
  FOR EACH ROW EXECUTE FUNCTION "intake_form_versions_guard"();

CREATE FUNCTION "intake_questions_guard"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_status text;
BEGIN
  SELECT v.status INTO v_status FROM public.intake_form_versions v
   WHERE v.tenant_id = COALESCE(NEW.tenant_id, OLD.tenant_id)
     AND v.id = COALESCE(NEW.form_version_id, OLD.form_version_id);
  IF v_status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'intake_questions: de vragen van een gepubliceerde versie zijn onveranderlijk'
      USING ERRCODE = '23000';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.id <> OLD.id OR NEW.form_version_id <> OLD.form_version_id) THEN
    RAISE EXCEPTION 'intake_questions: onveranderlijk veld gewijzigd' USING ERRCODE = '23000';
  END IF;
  RETURN COALESCE(NEW, OLD);
END
$$;
CREATE TRIGGER "intake_questions_guard" BEFORE INSERT OR UPDATE OR DELETE ON "intake_questions"
  FOR EACH ROW EXECUTE FUNCTION "intake_questions_guard"();

-- Een intake (IN-02, IN-03): alleen te starten op een gepubliceerde versie; draft -> submitted -> completed,
-- nooit terug; na indienen wijzigt niets behalve afronden (reviewed_*). Verwijderen alleen via de wisinterface.
CREATE FUNCTION "client_intakes_guard"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_status text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT v.status INTO v_status FROM public.intake_form_versions v
     WHERE v.tenant_id = NEW.tenant_id AND v.id = NEW.form_version_id;
    IF v_status IS DISTINCT FROM 'published' OR NEW.status <> 'draft' THEN
      RAISE EXCEPTION 'client_intakes: een intake start als concept op een gepubliceerde formulierversie'
        USING ERRCODE = '23000';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF current_user = 'livcoach_owner' THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'client_intakes: verwijderen is niet toegestaan' USING ERRCODE = '23000';
  END IF;
  IF NEW.id <> OLD.id OR NEW.tenant_id <> OLD.tenant_id OR NEW.client_id <> OLD.client_id
     OR NEW.form_version_id <> OLD.form_version_id OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'client_intakes: onveranderlijk veld gewijzigd' USING ERRCODE = '23000';
  END IF;
  IF NEW.status <> OLD.status AND NOT (
       (OLD.status = 'draft' AND NEW.status = 'submitted')
    OR (OLD.status = 'submitted' AND NEW.status = 'completed')
  ) THEN
    RAISE EXCEPTION 'client_intakes: statusovergang % -> % is niet toegestaan', OLD.status, NEW.status
      USING ERRCODE = '23000';
  END IF;
  IF OLD.status <> 'draft' AND (NEW.submitted_at IS DISTINCT FROM OLD.submitted_at
                                OR NEW.submitted_by IS DISTINCT FROM OLD.submitted_by) THEN
    RAISE EXCEPTION 'client_intakes: een ingediende intake wijzigt niet meer' USING ERRCODE = '23000';
  END IF;
  IF OLD.status = 'completed' THEN
    RAISE EXCEPTION 'client_intakes: een afgeronde intake wijzigt niet meer' USING ERRCODE = '23000';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "client_intakes_guard" BEFORE INSERT OR UPDATE OR DELETE ON "client_intakes"
  FOR EACH ROW EXECUTE FUNCTION "client_intakes_guard"();

-- Antwoorden: alleen te schrijven zolang de intake een concept is; daarna onveranderlijk.
CREATE FUNCTION "intake_answers_guard"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_status text;
BEGIN
  IF TG_OP = 'DELETE' AND current_user = 'livcoach_owner' THEN
    RETURN OLD;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'intake_answers: verwijderen is niet toegestaan' USING ERRCODE = '23000';
  END IF;
  SELECT i.status INTO v_status FROM public.client_intakes i
   WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.intake_id;
  IF v_status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'intake_answers: antwoorden van een ingediende intake zijn onveranderlijk'
      USING ERRCODE = '23000';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.id <> OLD.id OR NEW.intake_id <> OLD.intake_id
                           OR NEW.question_key <> OLD.question_key OR NEW.tenant_id <> OLD.tenant_id) THEN
    RAISE EXCEPTION 'intake_answers: onveranderlijk veld gewijzigd' USING ERRCODE = '23000';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "intake_answers_guard" BEFORE INSERT OR UPDATE OR DELETE ON "intake_answers"
  FOR EACH ROW EXECUTE FUNCTION "intake_answers_guard"();

-- Rechten: expliciet per tabel per rol. Geen DEFAULT PRIVILEGES. -----------------------------
REVOKE ALL ON TABLE "clients", "client_profiles", "client_goals", "intake_forms", "intake_form_versions",
  "intake_questions", "client_intakes", "intake_answers", "client_notes", "client_documents",
  "client_preferences", "client_consents", "client_status_history" FROM PUBLIC;

-- livcoach_app: geen DELETE op dossiergegevens (archiveren via `archived_at`, regel 7); fysiek wissen alleen
-- via `crm_erase_client`. Uitzonderingen: `intake_questions` (concepten bewerken; de trigger weigert
-- gepubliceerde versies) en `client_preferences` (geen historie).
GRANT SELECT, INSERT, UPDATE ON TABLE "clients", "client_profiles", "client_goals", "intake_forms",
  "intake_form_versions", "client_intakes", "intake_answers", "client_notes", "client_documents"
  TO livcoach_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "intake_questions", "client_preferences" TO livcoach_app;
GRANT SELECT, INSERT ON TABLE "client_status_history" TO livcoach_app;
GRANT SELECT, INSERT ON TABLE "client_consents" TO livcoach_app;
GRANT UPDATE ("withdrawn_at", "withdrawn_by") ON TABLE "client_consents" TO livcoach_app;
-- livcoach_platform, livcoach_worker, livcoach_readonly: bewust niets op deze tabellen (D-016, D-061, D-111).

-- RLS: aan, geforceerd, `tenant_isolation` voor de applicatierol (DATABASE_DESIGN.md §3.2). --------
DO $rls$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['clients', 'client_profiles', 'client_goals', 'intake_forms',
    'intake_form_versions', 'intake_questions', 'client_intakes', 'intake_answers', 'client_notes',
    'client_documents', 'client_preferences', 'client_consents', 'client_status_history']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY "tenant_isolation" ON %I AS PERMISSIVE FOR ALL TO livcoach_app
      USING      ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  END LOOP;
  -- De wisfunctie (hieronder) draait als eigenaar en ziet, ook onder FORCE ROW LEVEL SECURITY, alleen
  -- de rijen van de onderneming in de huidige context.
  FOREACH t IN ARRAY ARRAY['clients', 'client_profiles', 'client_goals', 'client_intakes', 'intake_answers',
    'client_notes', 'client_documents', 'client_preferences', 'client_consents', 'client_status_history']
  LOOP
    EXECUTE format($p$CREATE POLICY "erase_definer" ON %I AS PERMISSIVE FOR ALL TO livcoach_owner
      USING      ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  END LOOP;
END
$rls$;

-- Bestanden van klantdocumenten: de wisfunctie (hieronder, als eigenaar) markeert ze als verwijderd en
-- vraagt de opruimjob het object te verwijderen, binnen dezelfde transactie. De outbox-policy
-- `file_emit_definer_insert` (files) staat `files.file.deleted` al toe; hier komen de overige rechten bij.
CREATE POLICY "erase_definer_select" ON "file_assets" AS PERMISSIVE FOR SELECT TO livcoach_owner
  USING ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid AND "purpose" = 'client_document');
CREATE POLICY "erase_definer_update" ON "file_assets" AS PERMISSIVE FOR UPDATE TO livcoach_owner
  USING ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid AND "purpose" = 'client_document')
  WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid AND "purpose" = 'client_document');
CREATE POLICY "erase_definer_insert" ON "audit_logs" AS PERMISSIVE FOR INSERT TO livcoach_owner
  WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid
    AND "action" IN ('crm.client.erased', 'files.file.deleted'));

-- Wisinterface (D-124, voorbereiding P2.5): wist alle CRM-gegevens van één klant van de onderneming in de
-- huidige tenantcontext. Een fysieke verwijdering is onomkeerbaar en mag alleen lopen via het
-- verwijderproces van Privacy (`data_deletion_jobs`, P2.5), dat in een worker draait: EXECUTE heeft daarom
-- alleen `livcoach_worker`, nooit `livcoach_app` (geen API-pad). SECURITY DEFINER omdat niemand een
-- DELETE-grant op de dossiertabellen heeft. De tenant komt uit `app.tenant_id` (door de worker met
-- set_config in zijn eigen transactie gezet; zonder context faalt de functie) en de eigenaarspolicies
-- `erase_definer` begrenzen elke DELETE tot die tenant. Bestanden: elk gekoppeld `client_document`-bestand
-- wordt als verwijderd gemarkeerd en krijgt een outbox-event `files.file.deleted`, zodat de bestaande
-- opruimjob het object verwijdert (geen weesobjecten, ook niet bij een niet-afgeronde upload). Het account
-- (Identity) wordt door Identity gewist. Schrijft een auditregel zonder persoonsgegevens. Geeft de aantallen
-- per tabel terug, plus `file_ids`.
CREATE FUNCTION "crm_erase_client"(p_client_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
  n_answers int; n_intakes int; n_goals int; n_notes int; n_docs int; n_prefs int; n_consents int;
  n_history int; n_profiles int; n_clients int;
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
    'client_consents', n_consents, 'client_status_history', n_history, 'client_profiles', n_profiles,
    'clients', n_clients);
END
$$;
REVOKE ALL ON FUNCTION "crm_erase_client"(uuid) FROM PUBLIC;
-- Alleen de worker van het Privacy-verwijderproces; nooit de API-rol (onomkeerbaar, rule 7).
GRANT EXECUTE ON FUNCTION "crm_erase_client"(uuid) TO livcoach_worker;
