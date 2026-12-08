-- Rechten van Privacy (P2.5, D-136), vorm `module.onderwerp.actie`.
--   privacy.export.request   : een export van de gegevens van één klant aanvragen, de exports tonen en downloaden
--   privacy.deletion.request : een verwijdering van één klant plannen, de verwijderingen tonen en annuleren
-- Standaard alleen voor de rol owner (trainer en klant krijgen ze niet). Zie IDENTITY_ACCESS.md.
INSERT INTO "permissions" ("id", "code", "module_key") VALUES
  (uuidv7(), 'privacy.export.request', 'privacy'),
  (uuidv7(), 'privacy.deletion.request', 'privacy');

-- `create_system_roles` (20261208080100) geeft de rol owner alle rechten in `permissions` en blijft ongewijzigd:
-- nieuwe ondernemingen krijgen deze twee dus automatisch. Backfill: bestaande ondernemingen krijgen ze nu ook op
-- hun systeemrol owner (idempotent; trainer en klant ongewijzigd).
SELECT create_system_roles(t."id") FROM "tenants" t;
