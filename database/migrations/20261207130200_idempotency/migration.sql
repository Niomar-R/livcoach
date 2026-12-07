-- CreateTable
CREATE TABLE "idempotency_keys" (
    "id" UUID NOT NULL,
    "tenant_id" UUID,
    "endpoint" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "request_hash" TEXT NOT NULL,
    "actor_type" TEXT NOT NULL,
    "actor_id" UUID NOT NULL,
    "response" JSONB,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "idempotency_keys_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idempotency_keys_expires_at_idx" ON "idempotency_keys"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "idempotency_keys_tenant_id_endpoint_key_key" ON "idempotency_keys"("tenant_id", "endpoint", "key");

-- CreateIndex
CREATE UNIQUE INDEX "idempotency_keys_tenant_id_id_key" ON "idempotency_keys"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "idempotency_keys" ADD CONSTRAINT "idempotency_keys_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Handgeschreven onderdeel. Idempotency-Key (SAAS_ARCHITECTURE.md §4.9, D-072). Soort: gemengd,
-- `tenant_id` optioneel: NULL is de platformscope (Control Plane), die alleen livcoach_platform
-- ziet; rijen van een onderneming ziet alleen die onderneming.
-- ---------------------------------------------------------------------------

-- Een NULL-tenant telt in de unieke index hierboven als altijd verschillend; de platformscope krijgt
-- daarom een eigen, gedeeltelijke unieke index.
CREATE UNIQUE INDEX "idempotency_keys_platform_endpoint_key_key"
  ON "idempotency_keys"("endpoint", "key") WHERE "tenant_id" IS NULL;

ALTER TABLE "idempotency_keys"
  ADD CONSTRAINT "idempotency_keys_actor_type_check" CHECK ("actor_type" IN ('user', 'platform_admin')),
  ADD CONSTRAINT "idempotency_keys_key_check" CHECK (btrim("key") <> '' AND length("key") <= 128),
  ADD CONSTRAINT "idempotency_keys_endpoint_check" CHECK (btrim("endpoint") <> ''),
  -- Een platformrij hoort bij een platformbeheerder, een rij van een onderneming bij een gebruiker.
  ADD CONSTRAINT "idempotency_keys_scope_check"
    CHECK (("tenant_id" IS NULL) = ("actor_type" = 'platform_admin'));

-- Rechten: expliciet. Geen DELETE: verlopen rijen worden vervangen bij hergebruik van de sleutel;
-- opruimen volgt als aparte taak (zie DATABASE_DESIGN.md §4).
REVOKE ALL ON TABLE "idempotency_keys" FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON TABLE "idempotency_keys" TO livcoach_app;
GRANT SELECT, INSERT, UPDATE ON TABLE "idempotency_keys" TO livcoach_platform;

ALTER TABLE "idempotency_keys" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "idempotency_keys" FORCE ROW LEVEL SECURITY;

CREATE POLICY "tenant_isolation" ON "idempotency_keys"
  AS PERMISSIVE FOR ALL TO livcoach_app
  USING      ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
-- De platformrol ziet en schrijft uitsluitend platformrijen, nooit de opgeslagen antwoorden van een onderneming.
CREATE POLICY "platform_scope" ON "idempotency_keys"
  AS PERMISSIVE FOR ALL TO livcoach_platform
  USING ("tenant_id" IS NULL) WITH CHECK ("tenant_id" IS NULL);
