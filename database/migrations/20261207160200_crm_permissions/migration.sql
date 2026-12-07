-- Rechten van de module CRM (P2.2), vorm `module.onderwerp.actie` (IDENTITY_ACCESS.md §7.3).
--
-- Personeel (trainer, owner):
--   crm.clients.read / write / invite : klantdossiers (basis en profiel), aanmaken, wijzigen, archiveren,
--                                       status, intake openzetten; uitnodigen, opnieuw versturen, intrekken
--   crm.goals.*, crm.preferences.*    : doelen en algemene voorkeuren
--   crm.notes.*                       : coachnotities (nooit zichtbaar voor de klant)
--   crm.intakes.*                     : intakesjablonen, intakes starten, invullen namens de klant, afronden
--   crm.documents.*                   : klantdocumenten
--   crm.consents.*                    : toestemmingen vastleggen en intrekken
-- Klant (alleen het eigen dossier, alleen wat de trainer zichtbaar maakt):
--   crm.self.read / intake / documents / consents
INSERT INTO "permissions" ("id", "code", "module_key") VALUES
  (uuidv7(), 'crm.clients.read',      'crm'),
  (uuidv7(), 'crm.clients.write',     'crm'),
  (uuidv7(), 'crm.clients.invite',    'crm'),
  (uuidv7(), 'crm.goals.read',        'crm'),
  (uuidv7(), 'crm.goals.write',       'crm'),
  (uuidv7(), 'crm.preferences.read',  'crm'),
  (uuidv7(), 'crm.preferences.write', 'crm'),
  (uuidv7(), 'crm.notes.read',        'crm'),
  (uuidv7(), 'crm.notes.write',       'crm'),
  (uuidv7(), 'crm.intakes.read',      'crm'),
  (uuidv7(), 'crm.intakes.write',     'crm'),
  (uuidv7(), 'crm.documents.read',    'crm'),
  (uuidv7(), 'crm.documents.write',   'crm'),
  (uuidv7(), 'crm.consents.read',     'crm'),
  (uuidv7(), 'crm.consents.write',    'crm'),
  (uuidv7(), 'crm.self.read',         'crm'),
  (uuidv7(), 'crm.self.intake',       'crm'),
  (uuidv7(), 'crm.self.documents',    'crm'),
  (uuidv7(), 'crm.self.consents',     'crm');

-- Standaardtoewijzing (vervangt de versie van 20261207130000_authorization): owner = alle rechten in
-- `permissions`; trainer = het CRM-beheer; client = alleen de vier `crm.self.*`-rechten. Idempotent.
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

-- Backfill: bestaande ondernemingen krijgen de nieuwe rechten op hun systeemrollen.
SELECT create_system_roles(t."id") FROM "tenants" t;
