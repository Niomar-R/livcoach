-- CreateTable
CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL,
    "tenant_id" UUID,
    "actor_type" TEXT NOT NULL,
    "actor_id" UUID,
    "action" TEXT NOT NULL,
    "target_type" TEXT,
    "target_id" UUID,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "ip" TEXT,
    "request_id" TEXT,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "security_events" (
    "id" UUID NOT NULL,
    "tenant_id" UUID,
    "event_type" TEXT NOT NULL,
    "actor_type" TEXT,
    "user_id" UUID,
    "ip" TEXT,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "occurred_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "security_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "audit_logs_tenant_id_occurred_at_idx" ON "audit_logs"("tenant_id", "occurred_at" DESC);

-- CreateIndex
CREATE INDEX "audit_logs_tenant_id_action_occurred_at_idx" ON "audit_logs"("tenant_id", "action", "occurred_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "audit_logs_tenant_id_id_key" ON "audit_logs"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "security_events_tenant_id_occurred_at_idx" ON "security_events"("tenant_id", "occurred_at" DESC);

-- CreateIndex
CREATE INDEX "security_events_tenant_id_event_type_occurred_at_idx" ON "security_events"("tenant_id", "event_type", "occurred_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "security_events_tenant_id_id_key" ON "security_events"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "security_events" ADD CONSTRAINT "security_events_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Handgeschreven onderdeel (Prisma kan dit niet modelleren). Zie DATABASE_DESIGN.md §3.4, §11 en
-- IDENTITY_ACCESS.md §9. Module Audit (D-124).
--
-- Soort: gemengd. `tenant_id` is optioneel: rijen zonder `tenant_id` (platformacties) schrijft en
-- leest alleen `livcoach_platform`. Append-only: geen UPDATE/DELETE-grant voor welke rol dan ook,
-- plus een trigger als vangnet (ook voor de eigenaar).
-- ---------------------------------------------------------------------------

ALTER TABLE "audit_logs"
  ADD CONSTRAINT "audit_logs_actor_type_check"
    CHECK ("actor_type" IN ('user', 'platform_admin', 'system')),
  ADD CONSTRAINT "audit_logs_action_not_blank_check" CHECK (btrim("action") <> '');

ALTER TABLE "security_events"
  ADD CONSTRAINT "security_events_actor_type_check"
    CHECK ("actor_type" IS NULL OR "actor_type" IN ('user', 'platform_admin', 'system')),
  ADD CONSTRAINT "security_events_event_type_not_blank_check" CHECK (btrim("event_type") <> '');

-- Rechten: expliciet, alleen SELECT en INSERT. ----------------------------------------------
REVOKE ALL ON TABLE "audit_logs", "security_events" FROM PUBLIC;
GRANT SELECT, INSERT ON TABLE "audit_logs", "security_events" TO livcoach_app;
-- Platformbeheer: alle rijen lezen (auditgegevens inzien, IDENTITY_ACCESS.md §8) en eigen
-- platformrijen schrijven. De tabellen bevatten geen dossierinhoud (SECURITY_PRIVACY.md §9).
GRANT SELECT, INSERT ON TABLE "audit_logs", "security_events" TO livcoach_platform;

-- RLS ------------------------------------------------------------------------------------------
ALTER TABLE "audit_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "audit_logs" FORCE ROW LEVEL SECURITY;
ALTER TABLE "security_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "security_events" FORCE ROW LEVEL SECURITY;

-- Applicatierol: alleen eigen rijen (tenant_id = context); rijen zonder tenant_id nooit.
CREATE POLICY "tenant_select" ON "audit_logs"
  AS PERMISSIVE FOR SELECT TO livcoach_app
  USING ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY "tenant_insert" ON "audit_logs"
  AS PERMISSIVE FOR INSERT TO livcoach_app
  WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY "tenant_select" ON "security_events"
  AS PERMISSIVE FOR SELECT TO livcoach_app
  USING ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY "tenant_insert" ON "security_events"
  AS PERMISSIVE FOR INSERT TO livcoach_app
  WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);

-- Platformrol: alles lezen, alles toevoegen (ook rijen zonder tenant_id).
CREATE POLICY "platform_select" ON "audit_logs"
  AS PERMISSIVE FOR SELECT TO livcoach_platform USING (true);
CREATE POLICY "platform_insert" ON "audit_logs"
  AS PERMISSIVE FOR INSERT TO livcoach_platform WITH CHECK (true);
CREATE POLICY "platform_select" ON "security_events"
  AS PERMISSIVE FOR SELECT TO livcoach_platform USING (true);
CREATE POLICY "platform_insert" ON "security_events"
  AS PERMISSIVE FOR INSERT TO livcoach_platform WITH CHECK (true);

-- Append-only vangnet -----------------------------------------------------------------------
CREATE FUNCTION "audit_append_only"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END
$$;

CREATE TRIGGER "audit_logs_append_only_row" BEFORE UPDATE OR DELETE ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION "audit_append_only"();
CREATE TRIGGER "audit_logs_append_only_truncate" BEFORE TRUNCATE ON "audit_logs"
  FOR EACH STATEMENT EXECUTE FUNCTION "audit_append_only"();
CREATE TRIGGER "security_events_append_only_row" BEFORE UPDATE OR DELETE ON "security_events"
  FOR EACH ROW EXECUTE FUNCTION "audit_append_only"();
CREATE TRIGGER "security_events_append_only_truncate" BEFORE TRUNCATE ON "security_events"
  FOR EACH STATEMENT EXECUTE FUNCTION "audit_append_only"();
