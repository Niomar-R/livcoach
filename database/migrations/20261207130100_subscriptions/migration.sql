-- CreateTable
CREATE TABLE "subscription_plans" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "price_cents" BIGINT,
    "currency" CHAR(3) NOT NULL DEFAULT 'EUR',
    "billing_period" TEXT,
    "included_modules" TEXT[],
    "limits" JSONB NOT NULL DEFAULT '{}',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "subscription_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscriptions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "current_period_start" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "current_period_end" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "module_entitlements" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "module_key" TEXT NOT NULL,
    "enabled_by_plan" BOOLEAN NOT NULL DEFAULT false,
    "enabled_by_tenant" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "module_entitlements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "subscription_plans_name_key" ON "subscription_plans"("name");

-- CreateIndex
CREATE UNIQUE INDEX "subscriptions_tenant_id_key" ON "subscriptions"("tenant_id");

-- CreateIndex
CREATE INDEX "subscriptions_plan_id_idx" ON "subscriptions"("plan_id");

-- CreateIndex
CREATE UNIQUE INDEX "subscriptions_tenant_id_id_key" ON "subscriptions"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "module_entitlements_tenant_id_id_key" ON "module_entitlements"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "module_entitlements_tenant_id_module_key_key" ON "module_entitlements"("tenant_id", "module_key");

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "subscription_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "module_entitlements" ADD CONSTRAINT "module_entitlements_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Handgeschreven onderdeel (Prisma kan dit niet modelleren). Zie DATABASE_DESIGN.md §3 en §4 en
-- IDENTITY_ACCESS.md §7.4. Module Subscriptions (P1.3).
--
-- Prijzen horen hier niet (D-108 is open): `price_cents` is optioneel en de migratie vult geen
-- plannen. Een plan bevat welke modules het toestaat (`included_modules`); de uitkomst per
-- onderneming staat in `module_entitlements`, waar de twee voorwaarden van §7.4 los vastliggen:
-- `enabled_by_plan` (platformbeheer) en `enabled_by_tenant` (de onderneming). Effectief = beide waar.
-- Een ontbrekende rij telt als uitgeschakeld.
-- ---------------------------------------------------------------------------

ALTER TABLE "subscription_plans"
  ADD CONSTRAINT "subscription_plans_name_not_blank_check" CHECK (btrim("name") <> ''),
  ADD CONSTRAINT "subscription_plans_price_check" CHECK ("price_cents" IS NULL OR "price_cents" >= 0),
  ADD CONSTRAINT "subscription_plans_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "subscription_plans_billing_period_check"
    CHECK ("billing_period" IS NULL OR "billing_period" IN ('monthly', 'yearly')),
  ADD CONSTRAINT "subscription_plans_included_modules_check"
    CHECK ("included_modules" <@ ARRAY['crm', 'training', 'nutrition', 'progress', 'communication',
                                       'scheduling', 'finance', 'integrations']::text[]);

ALTER TABLE "subscriptions"
  ADD CONSTRAINT "subscriptions_status_check" CHECK ("status" IN ('trialing', 'active', 'canceled')),
  ADD CONSTRAINT "subscriptions_period_check"
    CHECK ("current_period_end" IS NULL OR "current_period_end" >= "current_period_start");

ALTER TABLE "module_entitlements"
  ADD CONSTRAINT "module_entitlements_module_key_check"
    CHECK ("module_key" IN ('crm', 'training', 'nutrition', 'progress', 'communication',
                            'scheduling', 'finance', 'integrations'));

-- Rechten: expliciet per tabel per rol. ----------------------------------------------------------
REVOKE ALL ON TABLE "subscription_plans", "subscriptions", "module_entitlements" FROM PUBLIC;

-- livcoach_platform schrijft plannen, abonnementen en wat het abonnement toestaat. Geen DELETE: een
-- plan wordt gedeactiveerd, een abonnement krijgt status `canceled`. Op `module_entitlements` mag het
-- platform alleen `enabled_by_plan` wijzigen (kolomgrant): de uitschakel-vlag van de onderneming is van de onderneming.
GRANT SELECT, INSERT, UPDATE ON TABLE "subscription_plans" TO livcoach_platform;
GRANT SELECT, INSERT, UPDATE ON TABLE "subscriptions" TO livcoach_platform;
GRANT SELECT, INSERT ON TABLE "module_entitlements" TO livcoach_platform;
GRANT UPDATE ("enabled_by_plan", "updated_at") ON TABLE "module_entitlements" TO livcoach_platform;

-- livcoach_app leest het abonnement en de entitlements van de eigen onderneming en mag alleen de eigen
-- uitschakel-vlag wijzigen (kolomgrant). Geen toegang tot `subscription_plans`: plannen (en later hun
-- prijzen) zijn platformgegevens die een onderneming niet hoeft te zien.
GRANT SELECT ON TABLE "subscriptions" TO livcoach_app;
GRANT SELECT ON TABLE "module_entitlements" TO livcoach_app;
GRANT UPDATE ("enabled_by_tenant", "updated_at") ON TABLE "module_entitlements" TO livcoach_app;

-- RLS ------------------------------------------------------------------------------------------
-- `subscription_plans` heeft geen tenant_id (soort Platform, §3.4): geen RLS; alleen
-- livcoach_platform heeft grants.
ALTER TABLE "subscriptions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "subscriptions" FORCE ROW LEVEL SECURITY;
ALTER TABLE "module_entitlements" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "module_entitlements" FORCE ROW LEVEL SECURITY;

CREATE POLICY "tenant_select" ON "subscriptions"
  AS PERMISSIVE FOR SELECT TO livcoach_app
  USING ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY "tenant_select" ON "module_entitlements"
  AS PERMISSIVE FOR SELECT TO livcoach_app
  USING ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY "tenant_update" ON "module_entitlements"
  AS PERMISSIVE FOR UPDATE TO livcoach_app
  USING ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);

-- Platformbeheer: alle ondernemingen; de werkwoorden bepalen de GRANTs hierboven.
CREATE POLICY "platform_manage" ON "subscriptions"
  AS PERMISSIVE FOR ALL TO livcoach_platform USING (true) WITH CHECK (true);
CREATE POLICY "platform_manage" ON "module_entitlements"
  AS PERMISSIVE FOR ALL TO livcoach_platform USING (true) WITH CHECK (true);

-- Functies voor het aanmaken van een onderneming en het melden van een entitlementwijziging ------
-- livcoach_platform heeft bewust geen grant op `tenant_invitations` (tokenhashes) en `outbox_events`.
-- Twee smalle SECURITY DEFINER-functies (eigenaar, vaste search_path, alleen EXECUTE voor de
-- platformrol) doen precies dit, zodat ze in dezelfde transactie lopen als de rest van het aanmaken
-- van een onderneming. De eigenaar krijgt hiervoor eigen, beperkte INSERT-policies.
CREATE POLICY "provision_definer_insert" ON "tenant_invitations"
  AS PERMISSIVE FOR INSERT TO livcoach_owner
  WITH CHECK (EXISTS (
    SELECT 1 FROM "roles" r
    WHERE r."tenant_id" = "tenant_invitations"."tenant_id"
      AND r."id" = "tenant_invitations"."role_id"
      AND r."is_system" AND r."key" = 'owner'
  ));
CREATE POLICY "emit_definer_insert" ON "outbox_events"
  AS PERMISSIVE FOR INSERT TO livcoach_owner
  WITH CHECK ("event_type" IN ('subscriptions.entitlement.changed', 'identity.invitation.created'));

-- Nodigt de eerste eigenaar van een onderneming uit (IDENTITY_ACCESS.md §8): een uitnodiging voor de
-- systeemrol `owner` en het bijbehorende mail-event (versleuteld geheim in `p_event_payload`, door
-- de API gemaakt). Alleen voor een onderneming met status `pending` of `active`.
CREATE FUNCTION "provision_owner_invitation"(
  p_tenant_id uuid, p_invitation_id uuid, p_email text, p_token_hash text,
  p_expires_at timestamptz, p_event_payload jsonb
) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_role_id uuid;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.tenants t WHERE t.id = p_tenant_id AND t.status IN ('pending', 'active')
  ) THEN
    RAISE EXCEPTION 'tenant is not eligible for an owner invitation' USING ERRCODE = 'check_violation';
  END IF;
  SELECT r.id INTO v_role_id
  FROM public.roles r WHERE r.tenant_id = p_tenant_id AND r.key = 'owner' AND r.is_system;
  IF v_role_id IS NULL THEN
    RAISE EXCEPTION 'tenant has no owner role' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO public.tenant_invitations
    (id, tenant_id, email, email_normalized, role_id, token_hash, expires_at)
  VALUES
    (p_invitation_id, p_tenant_id, btrim(p_email), lower(btrim(p_email)), v_role_id, p_token_hash,
     p_expires_at);
  INSERT INTO public.outbox_events (id, tenant_id, event_type, payload)
  VALUES (uuidv7(), p_tenant_id, 'identity.invitation.created', p_event_payload);
END
$$;

-- Meldt dat de entitlements van een onderneming zijn gewijzigd (SAAS_ARCHITECTURE.md §4.8); de
-- outbox-relay maakt daarop de entitlement-cache van die onderneming ongeldig.
CREATE FUNCTION "emit_entitlement_changed"(p_tenant_id uuid)
RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  INSERT INTO public.outbox_events (id, tenant_id, event_type, payload)
  VALUES (uuidv7(), p_tenant_id, 'subscriptions.entitlement.changed', '{}'::jsonb)
$$;

REVOKE ALL ON FUNCTION "provision_owner_invitation"(uuid, uuid, text, text, timestamptz, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION "emit_entitlement_changed"(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "provision_owner_invitation"(uuid, uuid, text, text, timestamptz, jsonb) TO livcoach_platform;
GRANT EXECUTE ON FUNCTION "emit_entitlement_changed"(uuid) TO livcoach_platform;
