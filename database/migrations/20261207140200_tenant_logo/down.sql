-- Rollback van 20261207140200_tenant_logo. Zet `tenant_branding.logo_file_id` leeg (de koppeling
-- verdwijnt; de bestanden zelf blijven in `file_assets`) en herstelt de lookup-functies zoals in
-- 20261207085339_tenants en 20261207120100_identity.
-- De eigenaar valt zelf onder FORCE ROW LEVEL SECURITY en zou zonder deze omweg geen rij zien.
ALTER TABLE "tenant_branding" NO FORCE ROW LEVEL SECURITY;
UPDATE "tenant_branding" SET "logo_file_id" = NULL WHERE "logo_file_id" IS NOT NULL;
ALTER TABLE "tenant_branding" FORCE ROW LEVEL SECURITY;
DROP FUNCTION IF EXISTS "lookup_tenant_logo"(uuid, uuid);
DROP FUNCTION IF EXISTS "lookup_tenant_by_slug"(text);
DROP FUNCTION IF EXISTS "lookup_tenant_by_login_code"(text);
DROP FUNCTION IF EXISTS "lookup_invitation_by_token_hash"(text);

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

REVOKE ALL ON FUNCTION "lookup_tenant_by_slug"(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION "lookup_tenant_by_login_code"(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION "lookup_invitation_by_token_hash"(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "lookup_tenant_by_slug"(text) TO livcoach_app;
GRANT EXECUTE ON FUNCTION "lookup_tenant_by_login_code"(text) TO livcoach_app;
GRANT EXECUTE ON FUNCTION "lookup_invitation_by_token_hash"(text) TO livcoach_app;

DROP TRIGGER IF EXISTS "tenant_branding_logo_guard" ON "tenant_branding";
DROP FUNCTION IF EXISTS "tenant_branding_logo_guard"();
DROP POLICY IF EXISTS "logo_definer_select" ON "file_assets";
ALTER TABLE "tenant_branding" DROP CONSTRAINT IF EXISTS "tenant_branding_tenant_id_logo_file_id_fkey";
