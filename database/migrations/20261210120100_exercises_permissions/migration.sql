-- Rechten van de oefeningendatabase (module Training), P3.1, vorm `module.onderwerp.actie` (IDENTITY_ACCESS.md §19).
--   training.exercises.read : oefeningen, spiergroepen, materiaal, alternatieven en media bekijken; de
--                             classificatielijsten ophalen; een ondertekende URL voor media vragen
--   training.exercises.write: aanmaken, wijzigen, archiveren en terugzetten; spiergroepen, materiaal, alternatieven
--                             en media beheren (impliceert `read` niet; de routes controleren per actie het recht)
-- Er is bewust geen `training.exercises.archive`: archiveren is bewerken. De klant krijgt geen recht op de
-- bibliotheek (D-008, D-138): `training.self.*` komt met P3.3.
INSERT INTO "permissions" ("id", "code", "module_key") VALUES
  (uuidv7(), 'training.exercises.read', 'training'),
  (uuidv7(), 'training.exercises.write', 'training');

-- Standaardtoewijzing (vervangt de versie van 20261208080100_packages_scheduling_permissions): owner = alle rechten in
-- `permissions`; trainer = CRM-beheer, pakketten, afspraken en de oefeningendatabase; client = de self-rechten.
-- Idempotent.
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
      'scheduling.appointments.read', 'scheduling.appointments.write',
      'training.exercises.read', 'training.exercises.write'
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
