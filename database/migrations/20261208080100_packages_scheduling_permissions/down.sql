-- Rollback van 20261208080100_packages_scheduling_permissions. Verwijdert de rechten van pakketten en afspraken en hun
-- koppelingen aan rollen en herstelt `create_system_roles` zoals in 20261207160200_crm_permissions.
-- De eigenaar valt zelf onder FORCE ROW LEVEL SECURITY en zou zonder deze omweg geen rij zien.
ALTER TABLE "role_permissions" NO FORCE ROW LEVEL SECURITY;
DELETE FROM "role_permissions" WHERE "permission_id" IN (SELECT "id" FROM "permissions" WHERE "code" IN ('crm.packages.read', 'crm.packages.write', 'crm.self.packages', 'scheduling.appointments.read', 'scheduling.appointments.write', 'scheduling.self.appointments'));
ALTER TABLE "role_permissions" FORCE ROW LEVEL SECURITY;
DELETE FROM "permissions" WHERE "code" IN ('crm.packages.read', 'crm.packages.write', 'crm.self.packages', 'scheduling.appointments.read', 'scheduling.appointments.write', 'scheduling.self.appointments');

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
    UNION ALL
    SELECT 'trainer', c FROM unnest(ARRAY[
      'crm.clients.read', 'crm.clients.write', 'crm.clients.invite',
      'crm.goals.read', 'crm.goals.write', 'crm.preferences.read', 'crm.preferences.write',
      'crm.notes.read', 'crm.notes.write', 'crm.intakes.read', 'crm.intakes.write',
      'crm.documents.read', 'crm.documents.write', 'crm.consents.read', 'crm.consents.write'
    ]) AS c
    UNION ALL
    SELECT 'client', c FROM unnest(ARRAY[
      'crm.self.read', 'crm.self.intake', 'crm.self.documents', 'crm.self.consents'
    ]) AS c
  ) d ON d.role_key = r.key
  JOIN public.permissions p ON p.code = d.code
  WHERE r.tenant_id = p_tenant_id AND r.is_system
  ON CONFLICT (tenant_id, role_id, permission_id) DO NOTHING
$$;
