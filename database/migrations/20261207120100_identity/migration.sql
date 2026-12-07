-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "email_normalized" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "last_login_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "roles" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "is_system" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_roles" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_sessions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "refresh_token_hash" TEXT NOT NULL,
    "previous_refresh_token_hash" TEXT,
    "rotated_at" TIMESTAMPTZ(6),
    "rotation_count" INTEGER NOT NULL DEFAULT 0,
    "device" TEXT,
    "ip" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_used_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "absolute_expires_at" TIMESTAMPTZ(6) NOT NULL,
    "revoked_at" TIMESTAMPTZ(6),
    "revoked_reason" TEXT,

    CONSTRAINT "user_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "password_reset_tokens" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "used_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "password_reset_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant_invitations" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "email_normalized" TEXT NOT NULL,
    "role_id" UUID NOT NULL,
    "client_id" UUID,
    "token_hash" TEXT NOT NULL,
    "invited_by" UUID,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "accepted_at" TIMESTAMPTZ(6),
    "revoked_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tenant_invitations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_admins" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "email_normalized" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "mfa_secret" TEXT NOT NULL,
    "mfa_last_step" BIGINT,
    "status" TEXT NOT NULL DEFAULT 'active',
    "last_login_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_admins_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_admin_sessions" (
    "id" UUID NOT NULL,
    "platform_admin_id" UUID NOT NULL,
    "refresh_token_hash" TEXT NOT NULL,
    "previous_refresh_token_hash" TEXT,
    "rotated_at" TIMESTAMPTZ(6),
    "rotation_count" INTEGER NOT NULL DEFAULT 0,
    "device" TEXT,
    "ip" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_used_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "absolute_expires_at" TIMESTAMPTZ(6) NOT NULL,
    "revoked_at" TIMESTAMPTZ(6),
    "revoked_reason" TEXT,

    CONSTRAINT "platform_admin_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_tenant_id_id_key" ON "users"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "users_tenant_id_email_normalized_key" ON "users"("tenant_id", "email_normalized");

-- CreateIndex
CREATE UNIQUE INDEX "roles_tenant_id_id_key" ON "roles"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "roles_tenant_id_key_key" ON "roles"("tenant_id", "key");

-- CreateIndex
CREATE UNIQUE INDEX "user_roles_tenant_id_id_key" ON "user_roles"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "user_roles_tenant_id_user_id_role_id_key" ON "user_roles"("tenant_id", "user_id", "role_id");

-- CreateIndex
CREATE INDEX "user_sessions_tenant_id_user_id_idx" ON "user_sessions"("tenant_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "user_sessions_tenant_id_id_key" ON "user_sessions"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "password_reset_tokens_tenant_id_user_id_idx" ON "password_reset_tokens"("tenant_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "password_reset_tokens_tenant_id_id_key" ON "password_reset_tokens"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "password_reset_tokens_tenant_id_token_hash_key" ON "password_reset_tokens"("tenant_id", "token_hash");

-- CreateIndex
CREATE INDEX "tenant_invitations_tenant_id_email_normalized_idx" ON "tenant_invitations"("tenant_id", "email_normalized");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_invitations_tenant_id_id_key" ON "tenant_invitations"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_invitations_token_hash_key" ON "tenant_invitations"("token_hash");

-- CreateIndex
CREATE UNIQUE INDEX "platform_admins_email_normalized_key" ON "platform_admins"("email_normalized");

-- CreateIndex
CREATE INDEX "platform_admin_sessions_platform_admin_id_idx" ON "platform_admin_sessions"("platform_admin_id");

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "roles" ADD CONSTRAINT "roles_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_tenant_id_user_id_fkey" FOREIGN KEY ("tenant_id", "user_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_tenant_id_role_id_fkey" FOREIGN KEY ("tenant_id", "role_id") REFERENCES "roles"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_sessions" ADD CONSTRAINT "user_sessions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_sessions" ADD CONSTRAINT "user_sessions_tenant_id_user_id_fkey" FOREIGN KEY ("tenant_id", "user_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "password_reset_tokens" ADD CONSTRAINT "password_reset_tokens_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "password_reset_tokens" ADD CONSTRAINT "password_reset_tokens_tenant_id_user_id_fkey" FOREIGN KEY ("tenant_id", "user_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_invitations" ADD CONSTRAINT "tenant_invitations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_invitations" ADD CONSTRAINT "tenant_invitations_tenant_id_role_id_fkey" FOREIGN KEY ("tenant_id", "role_id") REFERENCES "roles"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_admin_sessions" ADD CONSTRAINT "platform_admin_sessions_platform_admin_id_fkey" FOREIGN KEY ("platform_admin_id") REFERENCES "platform_admins"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Handgeschreven onderdeel (Prisma kan dit niet modelleren). Zie DATABASE_DESIGN.md §2, §3, §4,
-- §11 en IDENTITY_ACCESS.md. Module Identity.
-- ---------------------------------------------------------------------------

-- CHECK-constraints --------------------------------------------------------------------------
ALTER TABLE "users"
  ADD CONSTRAINT "users_status_check" CHECK ("status" IN ('active', 'deactivated')),
  ADD CONSTRAINT "users_email_not_blank_check" CHECK (btrim("email") <> ''),
  -- Normaliseren = witruimte weg en kleine letters, niets anders (IDENTITY_ACCESS.md §2).
  ADD CONSTRAINT "users_email_normalized_check" CHECK ("email_normalized" = lower(btrim("email"))),
  ADD CONSTRAINT "users_password_hash_not_blank_check" CHECK (btrim("password_hash") <> '');

ALTER TABLE "roles"
  ADD CONSTRAINT "roles_key_format_check" CHECK ("key" ~ '^[a-z][a-z0-9_]{0,31}$'),
  ADD CONSTRAINT "roles_name_not_blank_check" CHECK (btrim("name") <> '');

ALTER TABLE "user_sessions"
  ADD CONSTRAINT "user_sessions_expiry_check" CHECK ("expires_at" <= "absolute_expires_at"),
  ADD CONSTRAINT "user_sessions_token_hash_not_blank_check" CHECK (btrim("refresh_token_hash") <> '');

ALTER TABLE "password_reset_tokens"
  ADD CONSTRAINT "password_reset_tokens_hash_not_blank_check" CHECK (btrim("token_hash") <> '');

ALTER TABLE "tenant_invitations"
  ADD CONSTRAINT "tenant_invitations_email_normalized_check"
    CHECK ("email_normalized" = lower(btrim("email")) AND btrim("email") <> ''),
  ADD CONSTRAINT "tenant_invitations_hash_not_blank_check" CHECK (btrim("token_hash") <> ''),
  ADD CONSTRAINT "tenant_invitations_final_state_check"
    CHECK ("accepted_at" IS NULL OR "revoked_at" IS NULL);

ALTER TABLE "platform_admins"
  ADD CONSTRAINT "platform_admins_status_check" CHECK ("status" IN ('active', 'deactivated')),
  ADD CONSTRAINT "platform_admins_email_normalized_check"
    CHECK ("email_normalized" = lower(btrim("email")) AND btrim("email") <> ''),
  -- Het TOTP-geheim staat alleen versleuteld in de database (AES-256-GCM, versieprefix).
  ADD CONSTRAINT "platform_admins_mfa_secret_sealed_check" CHECK ("mfa_secret" LIKE 'v1:%');

ALTER TABLE "platform_admin_sessions"
  ADD CONSTRAINT "platform_admin_sessions_expiry_check" CHECK ("expires_at" <= "absolute_expires_at");

-- Systeemrollen zijn niet te verwijderen en hun sleutel is vast (IDENTITY_ACCESS.md §7.2). ------
CREATE FUNCTION "roles_protect_system"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND OLD.is_system THEN
    RAISE EXCEPTION 'system roles cannot be deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.is_system AND (NEW.key <> OLD.key OR NOT NEW.is_system) THEN
    RAISE EXCEPTION 'system roles cannot be changed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END
$$;
CREATE TRIGGER "roles_protect_system" BEFORE UPDATE OR DELETE ON "roles"
  FOR EACH ROW EXECUTE FUNCTION "roles_protect_system"();

-- Rechten: expliciet per tabel per rol. Geen default privileges. -----------------------------
REVOKE ALL ON TABLE "users", "roles", "user_roles", "user_sessions", "password_reset_tokens",
  "tenant_invitations", "platform_admins", "platform_admin_sessions" FROM PUBLIC;

-- livcoach_app (API/workers). Geen DELETE op `users` (historie blijft, een account wordt
-- gedeactiveerd) en geen DELETE op rollen, sessies, herstel- en uitnodigingstokens.
GRANT SELECT, INSERT, UPDATE ON TABLE "users" TO livcoach_app;
GRANT SELECT, INSERT, UPDATE ON TABLE "roles" TO livcoach_app;
GRANT SELECT, INSERT, DELETE ON TABLE "user_roles" TO livcoach_app;
GRANT SELECT, INSERT, UPDATE ON TABLE "user_sessions" TO livcoach_app;
GRANT SELECT, INSERT, UPDATE ON TABLE "password_reset_tokens" TO livcoach_app;
GRANT SELECT, INSERT, UPDATE ON TABLE "tenant_invitations" TO livcoach_app;
-- Geen enkele grant voor livcoach_app op `platform_admins` en `platform_admin_sessions`.

-- livcoach_platform (Control Plane, D-061). Minimaal en per kolom: accounts van ondernemingen
-- zien en blokkeren (IDENTITY_ACCESS.md §8), sessies intrekken. Géén toegang tot
-- `password_hash`, de hashes van verversingstokens, herstel- en uitnodigingstokens, rollen.
GRANT SELECT ("id", "tenant_id", "email", "email_normalized", "status", "last_login_at", "created_at", "updated_at")
  ON TABLE "users" TO livcoach_platform;
GRANT UPDATE ("status", "updated_at") ON TABLE "users" TO livcoach_platform;
GRANT SELECT ("id", "tenant_id", "user_id", "device", "ip", "created_at", "last_used_at", "expires_at", "revoked_at", "revoked_reason")
  ON TABLE "user_sessions" TO livcoach_platform;
GRANT UPDATE ("revoked_at", "revoked_reason") ON TABLE "user_sessions" TO livcoach_platform;
-- Platformbeheerders en hun sessies (geen DELETE: een beheerder wordt gedeactiveerd).
GRANT SELECT, INSERT, UPDATE ON TABLE "platform_admins" TO livcoach_platform;
GRANT SELECT, INSERT, UPDATE ON TABLE "platform_admin_sessions" TO livcoach_platform;

-- RLS ----------------------------------------------------------------------------------------
-- `platform_admins` en `platform_admin_sessions` hebben geen tenant_id (soort Platform, §3.4): geen
-- RLS; de bescherming is dat alleen livcoach_platform grants heeft.
ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "users" FORCE ROW LEVEL SECURITY;
ALTER TABLE "roles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "roles" FORCE ROW LEVEL SECURITY;
ALTER TABLE "user_roles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "user_roles" FORCE ROW LEVEL SECURITY;
ALTER TABLE "user_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "user_sessions" FORCE ROW LEVEL SECURITY;
ALTER TABLE "password_reset_tokens" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "password_reset_tokens" FORCE ROW LEVEL SECURITY;
ALTER TABLE "tenant_invitations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tenant_invitations" FORCE ROW LEVEL SECURITY;

-- Policy `tenant_isolation` exact volgens DATABASE_DESIGN.md §3.2, beperkt tot de applicatierol.
CREATE POLICY "tenant_isolation" ON "users"
  AS PERMISSIVE FOR ALL TO livcoach_app
  USING      ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY "tenant_isolation" ON "roles"
  AS PERMISSIVE FOR ALL TO livcoach_app
  USING      ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY "tenant_isolation" ON "user_roles"
  AS PERMISSIVE FOR ALL TO livcoach_app
  USING      ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY "tenant_isolation" ON "user_sessions"
  AS PERMISSIVE FOR ALL TO livcoach_app
  USING      ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY "tenant_isolation" ON "password_reset_tokens"
  AS PERMISSIVE FOR ALL TO livcoach_app
  USING      ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY "tenant_isolation" ON "tenant_invitations"
  AS PERMISSIVE FOR ALL TO livcoach_app
  USING      ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);

-- Platformbeheer (D-061): policy voor de kolombeperkte grants hierboven. Wat de rol mag lezen en
-- wijzigen bepalen de kolomgrants; de policy laat alle ondernemingen toe.
CREATE POLICY "platform_manage" ON "users"
  AS PERMISSIVE FOR ALL TO livcoach_platform USING (true) WITH CHECK (true);
CREATE POLICY "platform_manage" ON "user_sessions"
  AS PERMISSIVE FOR ALL TO livcoach_platform USING (true) WITH CHECK (true);

-- SECURITY DEFINER-functies -------------------------------------------------------------------
-- De functie-eigenaar `livcoach_owner` heeft op de betrokken tabellen een eigen policy nodig
-- (FORCE ROW LEVEL SECURITY). Migraties lezen of schrijven deze tabellen niet.
CREATE POLICY "lookup_definer_select" ON "tenant_invitations"
  AS PERMISSIVE FOR SELECT TO livcoach_owner USING (true);
CREATE POLICY "lookup_definer_select" ON "roles"
  AS PERMISSIVE FOR SELECT TO livcoach_owner USING (true);
CREATE POLICY "provision_definer_insert" ON "roles"
  AS PERMISSIVE FOR INSERT TO livcoach_owner
  WITH CHECK ("is_system" AND "key" IN ('owner', 'trainer', 'client'));

-- Opzoeken van een uitnodiging vóór het inloggen (token-hash -> onderneming). Geeft alleen een
-- rij voor een uitnodiging die nog bruikbaar is (niet geaccepteerd, niet ingetrokken, niet
-- verlopen), en uitsluitend de velden die de uitnodigingspagina toont. De aanroeper kent het token
-- al; de functie berekent zelf niets uit het token.
CREATE FUNCTION "lookup_invitation_by_token_hash"(p_token_hash text)
RETURNS TABLE (
  invitation_id uuid, tenant_id uuid, tenant_name text, tenant_status text,
  primary_color text, email text, role_key text, expires_at timestamptz
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT i.id, t.id, t.name, t.status, b.primary_color, i.email, r.key, i.expires_at
  FROM public.tenant_invitations i
  JOIN public.tenants t ON t.id = i.tenant_id
  JOIN public.roles r ON r.tenant_id = i.tenant_id AND r.id = i.role_id
  LEFT JOIN public.tenant_branding b ON b.tenant_id = t.id
  WHERE i.token_hash = p_token_hash
    AND i.accepted_at IS NULL
    AND i.revoked_at IS NULL
    AND i.expires_at > now()
$$;

-- Maakt de drie systeemrollen aan voor een nieuwe onderneming (idempotent). Aan te roepen vanuit
-- het aanmaken van een onderneming (Control Plane, rol livcoach_platform). Geeft geen gegevens terug.
CREATE FUNCTION "create_system_roles"(p_tenant_id uuid)
RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  INSERT INTO public.roles (id, tenant_id, key, name, is_system)
  VALUES
    (uuidv7(), p_tenant_id, 'owner', 'Eigenaar', true),
    (uuidv7(), p_tenant_id, 'trainer', 'Trainer', true),
    (uuidv7(), p_tenant_id, 'client', 'Klant', true)
  ON CONFLICT (tenant_id, key) DO NOTHING
$$;

REVOKE ALL ON FUNCTION "lookup_invitation_by_token_hash"(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION "create_system_roles"(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "lookup_invitation_by_token_hash"(text) TO livcoach_app;
-- Alleen de platformrol: een onderneming aanmaken is platformbeheer. De applicatierol mag dit niet:
-- de functie schrijft voor een willekeurige tenant_id en omzeilt dus de RLS van de aanroeper.
GRANT EXECUTE ON FUNCTION "create_system_roles"(uuid) TO livcoach_platform;
