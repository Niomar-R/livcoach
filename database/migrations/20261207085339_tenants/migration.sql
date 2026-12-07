-- CreateTable
CREATE TABLE "tenants" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "login_code" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tenants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant_settings" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tenant_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant_branding" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "primary_color" TEXT NOT NULL,
    "logo_file_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tenant_branding_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "tenants_slug_key" ON "tenants"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "tenants_login_code_key" ON "tenants"("login_code");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_settings_tenant_id_id_key" ON "tenant_settings"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_settings_tenant_id_key_key" ON "tenant_settings"("tenant_id", "key");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_branding_tenant_id_key" ON "tenant_branding"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_branding_tenant_id_id_key" ON "tenant_branding"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "tenant_settings" ADD CONSTRAINT "tenant_settings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_branding" ADD CONSTRAINT "tenant_branding_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Handgeschreven onderdeel (Prisma kan dit niet modelleren). Zie DATABASE_DESIGN.md §2, §3, §4.
-- ---------------------------------------------------------------------------

-- CHECK-constraints --------------------------------------------------------
ALTER TABLE "tenants"
  ADD CONSTRAINT "tenants_status_check"
    CHECK ("status" IN ('pending', 'active', 'suspended', 'closed')),
  -- Eén DNS-label (komt in het subdomein, D-081), kleine letters, cijfers en koppeltekens.
  ADD CONSTRAINT "tenants_slug_format_check"
    CHECK ("slug" ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$'),
  -- Gereserveerde hostnamen (IDENTITY_ACCESS.md §3).
  ADD CONSTRAINT "tenants_slug_reserved_check"
    CHECK ("slug" NOT IN ('admin', 'api', 'www', 'app', 'mail', 'static')),
  ADD CONSTRAINT "tenants_name_not_blank_check" CHECK (btrim("name") <> ''),
  ADD CONSTRAINT "tenants_login_code_not_blank_check" CHECK (btrim("login_code") <> '');

ALTER TABLE "tenant_settings"
  ADD CONSTRAINT "tenant_settings_key_not_blank_check" CHECK (btrim("key") <> '');

-- Alleen een primaire kleur (D-119). `logo_file_id` heeft bewust geen FK: Files komt in P2 (D-116).
ALTER TABLE "tenant_branding"
  ADD CONSTRAINT "tenant_branding_primary_color_check"
    CHECK ("primary_color" ~ '^#[0-9A-Fa-f]{6}$');

-- Rechten: expliciet per tabel per rol. Geen default privileges. -------------
-- Alle objecten zijn van de uitvoerende rol (livcoach_owner). PUBLIC krijgt nooit iets.
REVOKE ALL ON TABLE "tenants", "tenant_settings", "tenant_branding" FROM PUBLIC;

-- livcoach_app (API/workers): `tenants` alleen lezen (eigen rij); branding alleen lezen (instellen
-- gebeurt in de Control Plane, D-116); instellingen volledig binnen de eigen onderneming.
GRANT SELECT ON TABLE "tenants" TO livcoach_app;
GRANT SELECT ON TABLE "tenant_branding" TO livcoach_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "tenant_settings" TO livcoach_app;

-- livcoach_platform (Control Plane): beheer van ondernemingen. Geen DELETE op `tenants` en
-- `tenant_branding`: een onderneming wordt gesloten (status `closed`), niet fysiek verwijderd.
GRANT SELECT, INSERT, UPDATE ON TABLE "tenants" TO livcoach_platform;
GRANT SELECT, INSERT, UPDATE ON TABLE "tenant_branding" TO livcoach_platform;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "tenant_settings" TO livcoach_platform;

-- livcoach_readonly: nog geen rechten op deze tabellen (monitoring heeft ze niet nodig).

-- RLS ------------------------------------------------------------------------
ALTER TABLE "tenants" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tenants" FORCE ROW LEVEL SECURITY;
ALTER TABLE "tenant_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tenant_settings" FORCE ROW LEVEL SECURITY;
ALTER TABLE "tenant_branding" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tenant_branding" FORCE ROW LEVEL SECURITY;

-- Tenanttabellen: policy `tenant_isolation` exact volgens DATABASE_DESIGN.md §3.2, beperkt tot de
-- applicatierol. Ontbrekende of lege context geeft NULL en dus geen enkele rij.
CREATE POLICY "tenant_isolation" ON "tenant_settings"
  AS PERMISSIVE FOR ALL TO livcoach_app
  USING      ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);

CREATE POLICY "tenant_isolation" ON "tenant_branding"
  AS PERMISSIVE FOR ALL TO livcoach_app
  USING      ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);

-- `tenants` heeft geen tenant_id: de applicatierol ziet alleen de eigen rij.
CREATE POLICY "tenant_isolation" ON "tenants"
  AS PERMISSIVE FOR ALL TO livcoach_app
  USING      ("id" = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("id" = nullif(current_setting('app.tenant_id', true), '')::uuid);

-- Platformbeheer (D-061): aparte policies voor beheer van álle ondernemingen op uitsluitend deze
-- drie tabellen. De werkelijke beperking per werkwoord zit in de GRANTs hierboven. Dit geeft geen
-- toegang tot dossiergegevens: die tabellen krijgen geen policy of grant voor livcoach_platform.
CREATE POLICY "platform_manage" ON "tenants"
  AS PERMISSIVE FOR ALL TO livcoach_platform USING (true) WITH CHECK (true);
CREATE POLICY "platform_manage" ON "tenant_settings"
  AS PERMISSIVE FOR ALL TO livcoach_platform USING (true) WITH CHECK (true);
CREATE POLICY "platform_manage" ON "tenant_branding"
  AS PERMISSIVE FOR ALL TO livcoach_platform USING (true) WITH CHECK (true);

-- Opzoeken vóór het inloggen ------------------------------------------------
-- De SECURITY DEFINER-functies draaien als eigenaar. Omdat de tabellen FORCE RLS hebben, heeft de
-- eigenaar daarvoor een eigen, uitsluitend lezende policy nodig. Migraties lezen deze tabellen niet.
CREATE POLICY "lookup_definer_select" ON "tenants"
  AS PERMISSIVE FOR SELECT TO livcoach_owner USING (true);
CREATE POLICY "lookup_definer_select" ON "tenant_branding"
  AS PERMISSIVE FOR SELECT TO livcoach_owner USING (true);

-- Geeft uitsluitend id, name, status en primary_color terug (IDENTITY_ACCESS.md §3). Vaste
-- search_path en volledig gekwalificeerde namen. Rate limiting gebeurt in de API.
CREATE FUNCTION "lookup_tenant_by_slug"(p_slug text)
RETURNS TABLE (id uuid, name text, status text, primary_color text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT t.id, t.name, t.status, b.primary_color
  FROM public.tenants t
  LEFT JOIN public.tenant_branding b ON b.tenant_id = t.id
  WHERE t.slug = lower(btrim(p_slug))
$$;

CREATE FUNCTION "lookup_tenant_by_login_code"(p_login_code text)
RETURNS TABLE (id uuid, name text, status text, primary_color text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT t.id, t.name, t.status, b.primary_color
  FROM public.tenants t
  LEFT JOIN public.tenant_branding b ON b.tenant_id = t.id
  WHERE t.login_code = btrim(p_login_code)
$$;

-- Functies zijn standaard uitvoerbaar voor PUBLIC: intrekken en alleen aan de applicatierol geven.
REVOKE ALL ON FUNCTION "lookup_tenant_by_slug"(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION "lookup_tenant_by_login_code"(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "lookup_tenant_by_slug"(text) TO livcoach_app;
GRANT EXECUTE ON FUNCTION "lookup_tenant_by_login_code"(text) TO livcoach_app;
