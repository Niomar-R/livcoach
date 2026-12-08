-- Rechten van pakketten (module CRM) en afspraken (module Scheduling), P2.3, vorm `module.onderwerp.actie`.
--   crm.packages.read / write           : pakketten definiëren, wijzigen, archiveren; aan klanten koppelen (personeel)
--   scheduling.appointments.read / write: afspraken bekijken, aanmaken, wijzigen, annuleren, afronden (personeel)
--   crm.self.packages                   : klant ziet de eigen pakketten (alleen-lezen, D-008, D-117)
--   scheduling.self.appointments        : klant ziet de eigen afspraken (alleen-lezen, D-114)
INSERT INTO "permissions" ("id", "code", "module_key") VALUES
  (uuidv7(), 'crm.packages.read', 'crm'),
  (uuidv7(), 'crm.packages.write', 'crm'),
  (uuidv7(), 'crm.self.packages', 'crm'),
  (uuidv7(), 'scheduling.appointments.read', 'scheduling'),
  (uuidv7(), 'scheduling.appointments.write', 'scheduling'),
  (uuidv7(), 'scheduling.self.appointments', 'scheduling');

-- Standaardtoewijzing (vervangt de versie van 20261207160200_crm_permissions): owner = alle rechten in `permissions`;
-- trainer = CRM-beheer plus pakketten en afspraken; client = de self-rechten. Idempotent.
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
      'crm.documents.read', 'crm.documents.write', 'crm.consents.read', 'crm.consents.write',
      'crm.packages.read', 'crm.packages.write',
      'scheduling.appointments.read', 'scheduling.appointments.write'
    ]) AS c
    UNION ALL
    SELECT 'client', c FROM unnest(ARRAY[
      'crm.self.read', 'crm.self.intake', 'crm.self.documents', 'crm.self.consents',
      'crm.self.packages', 'scheduling.self.appointments'
    ]) AS c
  ) d ON d.role_key = r.key
  JOIN public.permissions p ON p.code = d.code
  WHERE r.tenant_id = p_tenant_id AND r.is_system
  ON CONFLICT (tenant_id, role_id, permission_id) DO NOTHING
$$;

-- Backfill: bestaande ondernemingen krijgen de nieuwe rechten op hun systeemrollen.
SELECT create_system_roles(t."id") FROM "tenants" t;
