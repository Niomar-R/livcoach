-- Logo van een onderneming (P2.1, D-116). `tenant_branding.logo_file_id` is een identifier van een
-- `file_assets`-rij. Tenants hangt niet van Files af (SAAS_ARCHITECTURE.md §2.3): de koppeling is een
-- composite foreign key op (tenant_id, id) plus een trigger die de inhoud van de verwijzing bewaakt.

-- AddForeignKey
ALTER TABLE "tenant_branding" ADD CONSTRAINT "tenant_branding_tenant_id_logo_file_id_fkey" FOREIGN KEY ("tenant_id", "logo_file_id") REFERENCES "file_assets"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Handgeschreven onderdeel.
-- ---------------------------------------------------------------------------

-- De eigenaar (functies hieronder zijn SECURITY DEFINER) leest uitsluitend logobestanden. Dit geeft
-- geen enkele rol toegang tot andere bestanden: de policy geldt alleen voor livcoach_owner, en
-- migraties of beheer lezen deze tabel verder niet.
CREATE POLICY "logo_definer_select" ON "file_assets"
  AS PERMISSIVE FOR SELECT TO livcoach_owner USING ("purpose" = 'tenant_logo');

-- Een logo moet een beschikbaar (dus schoon gescand) bestand met doel `tenant_logo` zijn. De FK
-- zorgt al dat het bestand bestaat en bij dezelfde onderneming hoort. Draait als eigenaar omdat de
-- platformrol geen enkele grant op `file_assets` heeft.
CREATE FUNCTION "tenant_branding_logo_guard"() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NEW.logo_file_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.logo_file_id IS DISTINCT FROM OLD.logo_file_id) THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.file_assets f
      WHERE f.tenant_id = NEW.tenant_id AND f.id = NEW.logo_file_id
        AND f.purpose = 'tenant_logo' AND f.status = 'available'
    ) THEN
      RAISE EXCEPTION 'tenant_branding: logo moet een beschikbaar logobestand van deze onderneming zijn'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION "tenant_branding_logo_guard"() FROM PUBLIC;
CREATE TRIGGER "tenant_branding_logo_guard" BEFORE INSERT OR UPDATE OF "logo_file_id" ON "tenant_branding"
  FOR EACH ROW EXECUTE FUNCTION "tenant_branding_logo_guard"();

-- Opzoeken vóór het inloggen: de functies leveren nu ook `logo_file_id` (alleen als het bestand
-- beschikbaar is). Het logo is zelf geen geheim: het staat op het inlogscherm. Wel wordt het alleen
-- via een vaste, niet te raden combinatie van onderneming en bestand geleverd (zie hieronder).
DROP FUNCTION "lookup_tenant_by_slug"(text);
DROP FUNCTION "lookup_tenant_by_login_code"(text);
DROP FUNCTION "lookup_invitation_by_token_hash"(text);

CREATE FUNCTION "lookup_tenant_by_slug"(p_slug text)
RETURNS TABLE (id uuid, name text, status text, primary_color text, logo_file_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT t.id, t.name, t.status, b.primary_color, f.id
  FROM public.tenants t
  LEFT JOIN public.tenant_branding b ON b.tenant_id = t.id
  LEFT JOIN public.file_assets f ON f.tenant_id = b.tenant_id AND f.id = b.logo_file_id
    AND f.purpose = 'tenant_logo' AND f.status = 'available'
  WHERE t.slug = lower(btrim(p_slug))
$$;

CREATE FUNCTION "lookup_tenant_by_login_code"(p_login_code text)
RETURNS TABLE (id uuid, name text, status text, primary_color text, logo_file_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT t.id, t.name, t.status, b.primary_color, f.id
  FROM public.tenants t
  LEFT JOIN public.tenant_branding b ON b.tenant_id = t.id
  LEFT JOIN public.file_assets f ON f.tenant_id = b.tenant_id AND f.id = b.logo_file_id
    AND f.purpose = 'tenant_logo' AND f.status = 'available'
  WHERE t.login_code = btrim(p_login_code)
$$;

CREATE FUNCTION "lookup_invitation_by_token_hash"(p_token_hash text)
RETURNS TABLE (
  invitation_id uuid, tenant_id uuid, tenant_name text, tenant_status text,
  primary_color text, email text, role_key text, expires_at timestamptz, logo_file_id uuid
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT i.id, t.id, t.name, t.status, b.primary_color, i.email, r.key, i.expires_at, f.id
  FROM public.tenant_invitations i
  JOIN public.tenants t ON t.id = i.tenant_id
  JOIN public.roles r ON r.tenant_id = i.tenant_id AND r.id = i.role_id
  LEFT JOIN public.tenant_branding b ON b.tenant_id = t.id
  LEFT JOIN public.file_assets f ON f.tenant_id = b.tenant_id AND f.id = b.logo_file_id
    AND f.purpose = 'tenant_logo' AND f.status = 'available'
  WHERE i.token_hash = p_token_hash
    AND i.accepted_at IS NULL
    AND i.revoked_at IS NULL
    AND i.expires_at > now()
$$;

-- Levering van het logo zelf (pre- en post-login, via de API): alleen als dit bestand het huidige,
-- beschikbare logo van deze onderneming is en de onderneming niet gesloten is. Geeft precies de
-- velden die de API nodig heeft om het object uit de privé-opslag te lezen.
CREATE FUNCTION "lookup_tenant_logo"(p_tenant_id uuid, p_file_id uuid)
RETURNS TABLE (storage_key text, mime_type text, size_bytes integer, checksum text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT f.storage_key, f.mime_type, f.size_bytes, f.checksum
  FROM public.tenant_branding b
  JOIN public.tenants t ON t.id = b.tenant_id
  JOIN public.file_assets f ON f.tenant_id = b.tenant_id AND f.id = b.logo_file_id
  WHERE b.tenant_id = p_tenant_id AND b.logo_file_id = p_file_id
    AND t.status <> 'closed'
    AND f.purpose = 'tenant_logo' AND f.status = 'available'
$$;

REVOKE ALL ON FUNCTION "lookup_tenant_by_slug"(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION "lookup_tenant_by_login_code"(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION "lookup_invitation_by_token_hash"(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION "lookup_tenant_logo"(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "lookup_tenant_by_slug"(text) TO livcoach_app;
GRANT EXECUTE ON FUNCTION "lookup_tenant_by_login_code"(text) TO livcoach_app;
GRANT EXECUTE ON FUNCTION "lookup_invitation_by_token_hash"(text) TO livcoach_app;
GRANT EXECUTE ON FUNCTION "lookup_tenant_logo"(uuid, uuid) TO livcoach_app;
