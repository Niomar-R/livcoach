-- Rollback van 20261207130000_authorization. DESTRUCTIEF: verwijdert de rechtenlijst en alle
-- koppelingen tussen rollen en rechten (die zijn opnieuw af te leiden met create_system_roles).
-- Alleen voor ontwikkeling, test en een bewuste, afgesproken terugdraaiactie.
-- Herstelt `create_system_roles` zoals in 20261207120100_identity.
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
  ON CONFLICT (tenant_id, key) DO NOTHING
$$;
DROP TABLE IF EXISTS "role_permissions";
DROP TABLE IF EXISTS "permissions";
