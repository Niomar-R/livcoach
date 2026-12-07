-- CreateTable
CREATE TABLE "permissions" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "module_key" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "permissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "role_permissions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "role_id" UUID NOT NULL,
    "permission_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "role_permissions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "permissions_code_key" ON "permissions"("code");

-- CreateIndex
CREATE INDEX "role_permissions_permission_id_idx" ON "role_permissions"("permission_id");

-- CreateIndex
CREATE UNIQUE INDEX "role_permissions_tenant_id_id_key" ON "role_permissions"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "role_permissions_tenant_id_role_id_permission_id_key" ON "role_permissions"("tenant_id", "role_id", "permission_id");

-- AddForeignKey
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_tenant_id_role_id_fkey" FOREIGN KEY ("tenant_id", "role_id") REFERENCES "roles"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_permission_id_fkey" FOREIGN KEY ("permission_id") REFERENCES "permissions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Handgeschreven onderdeel (Prisma kan dit niet modelleren). Zie DATABASE_DESIGN.md §3 en §4 en
-- IDENTITY_ACCESS.md §7. Module Access Control (P1.3).
--
-- `permissions`: soort platform (geen tenant_id, geen RLS), vaste lijst die alleen via migraties
-- verandert; de applicatierol leest. `role_permissions`: soort tenant (D-072); de applicatierol leest,
-- vullen gebeurt uitsluitend door `create_system_roles` (SECURITY DEFINER). Een onderneming kan dus
-- geen rechten verzinnen of toekennen (IDENTITY_ACCESS.md §7.3).
-- ---------------------------------------------------------------------------

ALTER TABLE "permissions"
  -- `module.onderwerp.actie`, kleine letters en underscores (IDENTITY_ACCESS.md §7.3).
  ADD CONSTRAINT "permissions_code_format_check"
    CHECK ("code" ~ '^[a-z][a-z_]*\.[a-z][a-z_]*\.[a-z][a-z_]*$'),
  ADD CONSTRAINT "permissions_module_key_check" CHECK ("module_key" = split_part("code", '.', 1));

REVOKE ALL ON TABLE "permissions", "role_permissions" FROM PUBLIC;
GRANT SELECT ON TABLE "permissions" TO livcoach_app;
GRANT SELECT ON TABLE "role_permissions" TO livcoach_app;
-- Geen enkele grant voor livcoach_platform op deze twee tabellen.

ALTER TABLE "role_permissions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "role_permissions" FORCE ROW LEVEL SECURITY;

CREATE POLICY "tenant_select" ON "role_permissions"
  AS PERMISSIVE FOR SELECT TO livcoach_app
  USING ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);

-- De functie-eigenaar vult `role_permissions` via `create_system_roles`. Alleen voor systeemrollen.
-- Migraties lezen of schrijven deze tabel verder niet. `INSERT ... ON CONFLICT` vraagt ook een
-- SELECT-policy voor de eigenaar (anders weigert PostgreSQL de rij); de functie is de enige gebruiker.
CREATE POLICY "provision_definer_select" ON "role_permissions"
  AS PERMISSIVE FOR SELECT TO livcoach_owner USING (true);
CREATE POLICY "provision_definer_insert" ON "role_permissions"
  AS PERMISSIVE FOR INSERT TO livcoach_owner
  WITH CHECK (EXISTS (
    SELECT 1 FROM "roles" r
    WHERE r."tenant_id" = "role_permissions"."tenant_id"
      AND r."id" = "role_permissions"."role_id"
      AND r."is_system"
  ));

-- Rechten van P1 (IDENTITY_ACCESS.md §7.3 en §12). Latere fases voegen hun rechten in een eigen
-- migratie toe en passen `create_system_roles` (CREATE OR REPLACE) en de backfill aan.
INSERT INTO "permissions" ("id", "code", "module_key") VALUES
  (uuidv7(), 'tenants.modules.manage',    'tenants'),
  (uuidv7(), 'identity.invitations.read', 'identity'),
  (uuidv7(), 'identity.invitations.manage', 'identity'),
  (uuidv7(), 'identity.users.read',       'identity'),
  (uuidv7(), 'identity.roles.assign',     'identity'),
  (uuidv7(), 'identity.sessions.revoke',  'identity'),
  (uuidv7(), 'audit.logs.read',           'audit');

-- Maakt de drie systeemrollen aan en geeft ze hun standaardrechten (idempotent). Vervangt de versie
-- van 20261207120100_identity. Aan te roepen vanuit het aanmaken van een onderneming (rol
-- livcoach_platform); niet voor de applicatierol (de functie schrijft voor een willekeurige tenant_id).
-- Standaardtoewijzing: owner = alle rechten in `permissions` (IDENTITY_ACCESS.md §7.2); trainer en
-- client krijgen in P1 geen recht (een trainer heeft geen beheer van de onderneming). Latere fases
-- voegen hier regels toe voor trainer en client.
CREATE OR REPLACE FUNCTION "create_system_roles"(p_tenant_id uuid)
RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  INSERT INTO public.roles (id, tenant_id, key, name, is_system)
  VALUES
    (uuidv7(), p_tenant_id, 'owner', 'Eigenaar', true),
    (uuidv7(), p_tenant_id, 'trainer', 'Trainer', true),
    (uuidv7(), p_tenant_id, 'client', 'Klant', true)
  ON CONFLICT (tenant_id, key) DO NOTHING;

  INSERT INTO public.role_permissions (id, tenant_id, role_id, permission_id)
  SELECT uuidv7(), r.tenant_id, r.id, p.id
  FROM public.roles r
  JOIN (
    SELECT 'owner'::text AS role_key, x.code FROM public.permissions x
    -- UNION ALL SELECT 'trainer', 'crm.clients.read'   (voorbeeld voor een latere fase)
  ) d ON d.role_key = r.key
  JOIN public.permissions p ON p.code = d.code
  WHERE r.tenant_id = p_tenant_id AND r.is_system
  ON CONFLICT (tenant_id, role_id, permission_id) DO NOTHING
$$;

-- Backfill: bestaande ondernemingen krijgen de standaardrechten van hun systeemrollen.
SELECT create_system_roles(t."id") FROM "tenants" t;
