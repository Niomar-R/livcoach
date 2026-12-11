# Databaseontwerp

Dit document beschrijft het datamodel van LivCoach: conventies, tenantisolatie, alle tabellen per domein en de constraints die de belangrijkste bedrijfsregels afdwingen. Het is een ontwerp. In P0 zijn geen tabellen aangemaakt; elke fase maakt de tabellen van zijn eigen domein aan volgens dit document. Gebouwd: de module Tenants (`tenants`, `tenant_settings`, `tenant_branding`, migratie `20261207085339_tenants`, P1.1) en in P1.2 Audit (`audit_logs`, `security_events`, migratie `20261207120000_audit`), Identity (`users`, `roles`, `user_roles`, `user_sessions`, `password_reset_tokens`, `tenant_invitations`, `platform_admins`, `platform_admin_sessions`, migratie `20261207120100_identity`) en de outbox (`outbox_events`, migratie `20261207120200_outbox`).

Bron: [bron/PRODUCTFUNDAMENT.md](bron/PRODUCTFUNDAMENT.md), hoofdstuk 4. Onderdelen die verder gaan dan de bron zijn voorstellen en staan met hun nummer in [DECISIONS.md](DECISIONS.md).

## 1. Uitgangspunten

- Eén PostgreSQL-database met één gedeeld schema (D-021).
- Elke ondernemingsgebonden tabel heeft een verplichte `tenant_id` en een RLS-policy (D-022, ontwikkelregel 4).
- De database is de laatste verdedigingslinie. De applicatie controleert rechten; de database maakt het onmogelijk om bij een fout in die controle gegevens van een andere onderneming te raken.
- Historie gaat niet verloren (ontwikkelregel 7). Wat een klant heeft uitgevoerd of toegewezen heeft gekregen, blijft staan zoals het was.
- Elke module is eigenaar van zijn eigen tabellen. Een andere module leest of schrijft die tabellen niet rechtstreeks; zie [SAAS_ARCHITECTURE.md](SAAS_ARCHITECTURE.md).

## 2. Conventies

| Onderwerp | Regel |
|---|---|
| Naamgeving | `snake_case`, tabelnamen in het meervoud, Engels. Prisma-modellen in PascalCase met `@@map`. |
| Primaire sleutel | `id uuid`, versie 7, gegenereerd door de applicatie (D-064). Tijdgeordend, dus gunstig voor indexen, en niet te raden. |
| Tijd | `timestamptz`, altijd UTC. Kalenderdatums zonder tijd als `date`. |
| Standaardkolommen | `created_at`, `updated_at` op elke tabel; `created_by` waar herkomst telt. |
| Tenantkolom | `tenant_id uuid NOT NULL REFERENCES tenants(id)` op elke tenanttabel, ook op koppeltabellen. |
| Samengestelde uniciteit | Elke tenanttabel heeft `UNIQUE (tenant_id, id)` (D-063). |
| Verwijzingen binnen een onderneming | Foreign keys tussen tenanttabellen gebruiken `(tenant_id, x_id) REFERENCES x (tenant_id, id)`. Een rij kan daardoor niet naar een rij van een andere onderneming wijzen, ook niet als de applicatie een verkeerde id doorgeeft. |
| Indexen | Elke index op een tenanttabel begint met `tenant_id`. |
| Geld | `bigint` in centen plus `currency char(3)` (D-070). Nooit `float`. |
| Hoeveelheden en voedingswaarden | `numeric` met vaste schaal. Afronden gebeurt bij weergave, niet bij opslag. |
| Statusvelden | `text` met een `CHECK`-constraint. Geen PostgreSQL-enums: die zijn lastig backward-compatible te wijzigen. |
| Verwijderen | Standaard geen fysieke verwijdering van dossier-, trainings-, voedings- en financiële gegevens. Archiveren via `archived_at`. Fysiek verwijderen loopt alleen via `data_deletion_jobs`; zie [SECURITY_PRIVACY.md](SECURITY_PRIVACY.md). |
| Vrije instellingen | `jsonb` alleen voor instellingen zonder relationele betekenis. Geen bedrijfsgegevens in `jsonb`. |
| Tokens | Alleen een hash van een token wordt opgeslagen, nooit het token zelf. |

## 3. Tenantisolatie

### 3.1 Databaserollen

| Rol | Gebruik | Rechten |
|---|---|---|
| `livcoach_owner` | Alleen migraties | Eigenaar van alle objecten. Wordt niet door de draaiende applicatie gebruikt. |
| `livcoach_app` | API en workers | `SELECT/INSERT/UPDATE/DELETE` op tabellen. Geen DDL, geen `BYPASSRLS`, geen eigenaarschap. |
| `livcoach_platform` | Control Plane | Rechten op platformtabellen en op beheergegevens van ondernemingen. Geen rechten op dossier-, trainings-, voedings-, voortgangs-, communicatie- en financiële tabellen van ondernemingen (D-016, D-061). |
| `livcoach_worker` | Outbox-relay en verwijderproces in `services/workers` (D-128) | Geen enkele tabelgrant; alleen `EXECUTE` op `claim_outbox_events`, `mark_outbox_events_processed` en (P2.2) `crm_erase_client`. |
| `livcoach_readonly` | Backupcontrole en monitoring | Alleen wat voor die taak nodig is. |

**Zoals gebouwd (P1).** Lokaal en in CI maakt `infrastructure/docker/postgres/init/01-roles.sql` de vijf rollen aan (alleen ontwikkelwachtwoorden); productie maakt ze via de infrastructuur aan. `livcoach_owner` bezit database en schema `public`; `PUBLIC` heeft geen `CREATE` en geen `CONNECT`. Geen van de andere rollen is superuser, heeft `BYPASSRLS`, `CREATEDB` of `CREATEROLE` (de eigenaar heeft `CREATEDB` alleen lokaal en in CI voor de shadow-database en de migratietest). Rechten worden **expliciet per tabel per rol in de migratie** gegeven; er zijn geen `DEFAULT PRIVILEGES`, zodat een nieuwe tabel nooit automatisch voor `livcoach_platform` leesbaar is.

| Tabel | `livcoach_app` | `livcoach_platform` | `livcoach_readonly` |
|---|---|---|---|
| `tenants` | `SELECT` (alleen eigen rij) | `SELECT, INSERT, UPDATE` | geen |
| `tenant_settings` | `SELECT, INSERT, UPDATE, DELETE` | `SELECT, INSERT, UPDATE, DELETE` | geen |
| `tenant_branding` | `SELECT` | `SELECT, INSERT, UPDATE` | geen |

Toegevoegd in P1.2 (alle rechten expliciet in de migratie van de tabel; `livcoach_readonly` heeft op geen van deze tabellen rechten):

| Tabel | `livcoach_app` | `livcoach_platform` |
|---|---|---|
| `audit_logs`, `security_events` | `SELECT, INSERT` (alleen eigen rijen) | `SELECT, INSERT` (alle rijen, ook zonder `tenant_id`) |
| `users` | `SELECT, INSERT, UPDATE` | kolom `SELECT` op `id, tenant_id, email, email_normalized, status, last_login_at, created_at, updated_at`; `UPDATE` alleen op `status, updated_at`. Geen `password_hash`, geen `INSERT`, geen `DELETE`. |
| `roles` | `SELECT, INSERT, UPDATE` | geen (systeemrollen via `create_system_roles`, alleen platformrol) |
| `user_roles` | `SELECT, INSERT, DELETE` | geen |
| `user_sessions` | `SELECT, INSERT, UPDATE` | kolom `SELECT` op alles behalve de tokenhashes; `UPDATE` alleen op `revoked_at, revoked_reason` |
| `password_reset_tokens`, `tenant_invitations` | `SELECT, INSERT, UPDATE` | geen |
| `outbox_events` | `SELECT, INSERT` (eigen rijen); verwerken alleen via de functies van `livcoach_worker` | geen |
| `platform_admins`, `platform_admin_sessions` | geen | `SELECT, INSERT, UPDATE` |

De platformrol heeft hiermee precies de beheertabellen (`tenants`, `tenant_settings`, `tenant_branding`, `users` en `user_sessions` kolombeperkt, de twee platformtabellen, de twee auditlogtabellen) en geen enkele dossiertabel; de isolatietests bewaken de exacte lijst. Een eigenaar en een platformbeheerder kunnen een account niet verwijderen (fysiek verwijderen loopt via `data_deletion_jobs`).

`tenants` en `tenant_branding` worden door de applicatierol niet geschreven: een onderneming wordt gesloten (status `closed`), niet verwijderd, en de huisstijl wordt in de Control Plane ingesteld (D-116).

Omdat een tabeleigenaar RLS standaard omzeilt, krijgt elke tenanttabel ook `FORCE ROW LEVEL SECURITY`. Zo blijft de policy gelden als er ooit per ongeluk met de eigenaarsrol wordt verbonden.

### 3.2 Policy

Elke tenanttabel krijgt dezelfde policy, als ruwe SQL in de migratie die de tabel aanmaakt (D-062):

```sql
ALTER TABLE clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE clients FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON clients
  USING      (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
```

Zoals gebouwd is de policy beperkt tot de applicatierol (`... FOR ALL TO livcoach_app`). Op `tenants` zelf, dat geen `tenant_id` heeft, vergelijkt dezelfde policy `id` met de context, zodat de applicatierol alleen de eigen rij ziet.

**Platformpolicies (D-061).** `livcoach_platform` krijgt per tabel een aparte policy `platform_manage` (`FOR ALL TO livcoach_platform USING (true) WITH CHECK (true)`) op uitsluitend `tenants`, `tenant_settings` en `tenant_branding`: beheer van alle ondernemingen, zonder tenantcontext. Welke werkwoorden zijn toegestaan bepalen de `GRANT`s hierboven; de policy beperkt dus niet zelf. Dit is geen toegang tot dossiers: een dossiertabel krijgt geen grant en geen platformpolicy. De isolatietests controleren dat de platformrol op geen enkele andere tabel rechten heeft.

Op de nieuwe tabellen geldt: `users`, `roles`, `user_roles`, `user_sessions`, `password_reset_tokens` en `tenant_invitations` hebben `tenant_isolation` (alle werkwoorden, alleen `livcoach_app`) plus voor `users` en `user_sessions` een `platform_manage`-policy die de kolomgrants van de platformrol toelaat. `audit_logs`, `security_events` en `outbox_events` (gemengd, `tenant_id` optioneel) hebben aparte policies per werkwoord: `tenant_select` en `tenant_insert` voor de applicatierol (alleen `tenant_id = context`; een rij zonder `tenant_id` is voor de applicatierol onzichtbaar en niet te schrijven) en, voor audit en beveiligingsgebeurtenissen, `platform_select` en `platform_insert`. De platformtabellen `platform_admins` en `platform_admin_sessions` hebben geen `tenant_id` en geen RLS (soort Platform); alleen `livcoach_platform` heeft grants. `audit_logs` en `security_events` zijn append-only: geen `UPDATE`- of `DELETE`-grant voor welke rol ook, en een trigger weigert wijzigen, verwijderen en `TRUNCATE` ook voor de tabeleigenaar.

Als de instelling ontbreekt of leeg is, levert de vergelijking `NULL` op en geeft de policy geen enkele rij terug. Ontbrekende context faalt dus dicht. De `nullif` is nodig omdat een instelling die eerder in de sessie lokaal is gezet daarna een lege tekenreeks teruggeeft in plaats van `NULL`.

### 3.3 Tenantcontext vanuit de applicatie

- Elke request die tenantgegevens raakt, loopt in een transactie die begint met `SELECT set_config('app.tenant_id', $1, true)`. Het derde argument maakt de instelling lokaal voor de transactie.
- De waarde komt uit de geverifieerde sessie, nooit uit een parameter, header of body van de client.
- Dit wordt op één plek geregeld (`@livcoach/database`): de applicatieclient (`createAppDatabase`, verbindt als `livcoach_app`) stelt de ruwe Prisma-client **niet** beschikbaar. Tenantwerk kan alleen via `withTenant(tenantId, fn)`, dat een interactieve transactie opent, als eerste statement `SELECT set_config('app.tenant_id', $1, true)` uitvoert en dan `fn(tx)` draait. `tenantId` moet een UUID zijn, anders volgt een fout vóór er een query loopt. Zo kan een module niet per ongeluk buiten een tenanttransactie werken (een clientextensie is daarvoor niet nodig en laat de ruwe client wél bereikbaar). De platformclient (`createPlatformDatabase`, verbindt als `livcoach_platform`) heeft geen tenantcontext en biedt alleen `transaction(fn)`.
- Omdat de instelling transactiegebonden is, werkt dit met connection pooling in transactiemodus. Sessiegebonden instellingen (`SET` zonder `LOCAL`) zijn verboden: die lekken via de pool naar een volgende request. Aangetoond met PgBouncer in transaction mode (P1.4): zie [INFRASTRUCTURE.md](INFRASTRUCTURE.md) §6.1 voor de tests en de vereiste instellingen.
- Workers zetten dezelfde context per job. Een job draagt de `tenant_id` expliciet in zijn payload.
- Het opzoeken van een onderneming vóór het inloggen (op basis van code of slug) gebeurt via een `SECURITY DEFINER`-functie die alleen id, status en openbare brandinggegevens teruggeeft. De applicatierol krijgt geen brede leestoegang tot `tenants`.
  Zoals gebouwd: `lookup_tenant_by_slug(text)` en `lookup_tenant_by_login_code(text)` geven uitsluitend `id`, `name`, `status`, `primary_color` terug (ook voor `suspended` en `closed`; de aanroeper beslist), met vaste `search_path = pg_catalog, pg_temp` en gekwalificeerde namen. `EXECUTE` is van `PUBLIC` ingetrokken en alleen aan `livcoach_app` gegeven (`AppDatabase.lookupTenant`). Omdat de tabellen `FORCE ROW LEVEL SECURITY` hebben, krijgt de functie-eigenaar `livcoach_owner` op `tenants` en `tenant_branding` een uitsluitend lezende policy `lookup_definer_select`; migraties lezen deze tabellen niet. De slug wordt vergeleken na `lower(btrim())`, de ondernemingscode exact na `btrim()`.
  Daarbij in P1.2: `lookup_invitation_by_token_hash(text)` (uitnodiging vóór het inloggen: onderneming, naam, status, kleur, e-mailadres, rolsleutel, vervaldatum; alleen voor een uitnodiging die niet is geaccepteerd, ingetrokken of verlopen; `EXECUTE` voor `livcoach_app`), `create_system_roles(uuid)` (maakt `owner`, `trainer` en `client` aan voor een nieuwe onderneming, idempotent; **alleen** `EXECUTE` voor `livcoach_platform`, want de functie schrijft voor een willekeurige `tenant_id` en zou voor de applicatierol de RLS omzeilen; `PlatformDatabase.createSystemRoles`) en voor de outbox-relay `claim_outbox_events(int)` en `mark_outbox_events_processed(uuid[])` (**alleen** `EXECUTE` voor `livcoach_worker`, D-128: de API-rol kan geen events van andere ondernemingen claimen of markeren; `WorkerDatabase.processOutbox` roept beide aan in één transactie). Allemaal `SECURITY DEFINER` met vaste `search_path`, `EXECUTE` van `PUBLIC` ingetrokken; de eigenaar heeft op de betrokken tabellen een eigen, beperkte policy (`lookup_definer_select`, `provision_definer_insert`, `relay_definer_select/update`). `livcoach_worker` heeft naast `CONNECT` en `USAGE` op het schema geen enkel recht; tenantwerk van workers loopt via `withTenant` als `livcoach_app`.

### 3.4 Soorten tabellen

| Soort | `tenant_id` | Policy | Voorbeelden |
|---|---|---|---|
| **Tenant** | verplicht | `tenant_isolation` | `clients`, `workout_plans`, `invoices` |
| **Platform** | geen | Geen RLS. Ondernemingen lezen via de applicatierol; schrijven alleen via platformbeheer of importtaken. | `permissions`, `subscription_plans`, `food_items` |
| **Gemengd** | optioneel | Lezen: `tenant_id IS NULL OR tenant_id = <huidige>`. Schrijven: alleen eigen rijen. | `exercises`, `recipes`, `measurement_types` |

Gemengde tabellen (D-065) zijn bibliotheken: het platform levert een basisset, een onderneming voegt eigen rijen toe. Een onderneming past een platformrij niet aan maar maakt een eigen kopie. Een gemengde tabel bevat nooit persoonsgegevens. Voor de applicatierol hebben gemengde tabellen aparte policies per werkwoord in plaats van `tenant_isolation`, en kindtabellen van een gemengde tabel bewaken de tenantgelijkheid met een trigger (een samengestelde FK controleert niets bij een lege `tenant_id`); uitgewerkt voor de oefeningen in §19.

### 3.5 Bewaking

- Een geautomatiseerde controle draait in CI en na elke migratie in elke omgeving: elke tabel met een kolom `tenant_id` moet RLS aan hebben, geforceerd, met een policy. Een ontbrekende policy laat de build of de uitrol falen.
- Gebouwd als `database/tests/db/catalog.test.ts`: leest `pg_class` en `pg_policy` als `livcoach_app`, controleert RLS, FORCE en minstens één policy voor elke tabel met `tenant_id` (en `tenants`), en `UNIQUE (tenant_id, id)`. Draait in CI (job `database`) en moet na elke migratie in elke omgeving draaien.
- De verplichte isolatietests uit de roadmap draaien tegen een echte PostgreSQL met de applicatierol, niet met de eigenaarsrol.

## 4. Identity en SaaS

| Tabel | Soort | Kernvelden | Constraints en opmerkingen |
|---|---|---|---|
| `tenants` | Platform | `id`, `name`, `slug`, `login_code`, `status` | `slug` en `login_code` uniek. Status: `pending`, `active`, `suspended`, `closed` (standaard `pending`). `slug` is één DNS-label (`^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$`) en niet `admin`, `api`, `www`, `app`, `mail` of `static`. RLS: een onderneming ziet alleen zichzelf; platformbeheer ziet alles (§3.2). |
| `users` | Tenant | `id`, `tenant_id`, `email`, `email_normalized`, `password_hash`, `status`, `last_login_at` | `UNIQUE (tenant_id, email_normalized)`. Geen uniciteit op e-mail alleen (D-003). Status: `active`, `deactivated`; `CHECK` dat `email_normalized = lower(btrim(email))`. |
| `roles` | Tenant | `id`, `tenant_id`, `key`, `name`, `is_system` | `UNIQUE (tenant_id, key)`. Systeemrollen worden bij het aanmaken van een onderneming aangemaakt (`create_system_roles`); een trigger weigert verwijderen en hernoemen ervan. |
| `permissions` | Platform | `id`, `code`, `module_key` | `code` uniek. Vaste lijst, beheerd via migraties. |
| `role_permissions` | Tenant | `tenant_id`, `role_id`, `permission_id` | Toevoeging (D-072): de bron noemt geen koppeling tussen rollen en rechten. |
| `user_roles` | Tenant | `id`, `tenant_id`, `user_id`, `role_id` | Zoals gebouwd: eigen `id` (anders faalt `UNIQUE (tenant_id, id)`, D-063) plus `UNIQUE (tenant_id, user_id, role_id)`; samengestelde FK's naar `users` en `roles`. |
| `tenant_invitations` | Tenant | `id`, `tenant_id`, `email`, `email_normalized`, `role_id`, `client_id`, `token_hash`, `invited_by`, `expires_at`, `accepted_at`, `revoked_at` | Toevoeging (D-072). Eenmalig bruikbaar. `token_hash` globaal uniek (opzoeken vóór het inloggen); samengestelde FK naar `roles`; `client_id` met samengestelde FK `(tenant_id, client_id)` naar `clients`, `ON DELETE SET NULL (client_id)` (P2.2); een openstaande klantuitnodiging zonder dossier is niet te accepteren; niet tegelijk geaccepteerd en ingetrokken. |
| `subscription_plans` | Platform | `id`, `name`, `price_cents`, `currency`, `billing_period`, `limits` | |
| `subscriptions` | Tenant | `tenant_id`, `plan_id`, `status`, `current_period_start`, `current_period_end` | Schrijven alleen via platformbeheer. |
| `module_entitlements` | Tenant | `tenant_id`, `module_key`, `enabled`, `enabled_by_plan` | `UNIQUE (tenant_id, module_key)`. Een module is actief als het abonnement hem toestaat en de onderneming hem niet heeft uitgeschakeld. |
| `tenant_settings` | Tenant | `id`, `tenant_id`, `key`, `value` (`jsonb`) | `UNIQUE (tenant_id, key)`, `UNIQUE (tenant_id, id)`. |
| `tenant_branding` | Tenant | `id`, `tenant_id`, `logo_file_id`, `primary_color` | Eén rij per onderneming (`UNIQUE (tenant_id)`). `primary_color` is `#RRGGBB` (CHECK); `logo_file_id` is `uuid NULL` zonder foreign key tot Files bestaat (P2, D-116). Zie [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md). |
| `platform_admins` | Platform | `id`, `email`, `email_normalized`, `password_hash`, `mfa_secret`, `mfa_last_step`, `status`, `last_login_at` | Toevoeging (D-061). Volledig gescheiden van `users`. `mfa_secret` is versleuteld (AES-256-GCM, `CHECK` op de prefix `v1:`); `mfa_last_step` voorkomt hergebruik van een TOTP-code. |
| `platform_admin_sessions` | Platform | `id`, `platform_admin_id`, `refresh_token_hash`, `previous_refresh_token_hash`, `rotation_count`, `expires_at`, `absolute_expires_at`, `revoked_at`, `revoked_reason` | Toevoeging (D-061). Zelfde ontwerp als `user_sessions` (§11). |

De facturatie van het platform aan ondernemingen (Control Plane, module Facturatie) is een apart onderwerp van de facturatie van een onderneming aan haar klanten. De tabellen daarvoor worden vastgesteld samen met D-108.

## 5. Klantendossiers

Alle tabellen zijn tenanttabellen.

| Tabel | Kernvelden | Constraints en opmerkingen |
|---|---|---|
| `clients` | `id`, `tenant_id`, `user_id`, `status`, `first_name`, `last_name`, `email`, `phone` | `user_id` is optioneel: een dossier bestaat al voordat de klant een account heeft. `UNIQUE (tenant_id, user_id)`. |
| `client_profiles` | `client_id`, geboortedatum, geslacht, lengte, adres | Eén op één met `clients`. |
| `client_goals` | `client_id`, `description`, `target_date`, `status` | |
| `client_intakes` | `client_id`, `form_version`, `status`, `submitted_at` | Een ingediende intake wijzigt niet meer; een nieuwe intake is een nieuwe rij. |
| `intake_answers` | `intake_id`, `question_key`, `question_text`, `answer` | De vraagtekst wordt meegeschreven, zodat een later gewijzigd formulier oude antwoorden leesbaar laat. |
| `client_notes` | `client_id`, `author_user_id`, `body` | Coachnotities. Nooit zichtbaar voor de klant. |
| `client_documents` | `client_id`, `file_id`, `title`, `visible_to_client` | Verwijst naar `file_assets`. |
| `client_preferences` | `client_id`, `key`, `value` | Algemene voorkeuren. Voedingsvoorkeuren staan in `nutrition_preferences`. |
| `client_consents` | `client_id`, `consent_type`, `version`, `granted_at`, `withdrawn_at` | Alleen toevoegen. Intrekken is een nieuwe tijdstempel, geen verwijdering. |
| `client_status_history` | `client_id`, `from_status`, `to_status`, `changed_by`, `changed_at` | Alleen toevoegen. |
| `coaching_packages` | `id`, `name`, `description`, `price_cents`, `currency`, `duration_days`, `status` | Toevoeging (D-117). Pakketten die de trainer aanbiedt. Wijzigen mag (CL-09); lopende koppelingen houden hun momentopname (D-135), dus een nieuwe prijs verandert niets van wat een klant kreeg. Gearchiveerd (`status`, `archived_at`) is een pakket niet meer te koppelen. |
| `client_packages` | `id`, `client_id`, `package_id`, `starts_on`, `ends_on`, `status`, `price_cents`, `currency` | Toevoeging (D-117). Koppeling van een pakket aan een klant, alleen door de trainer (D-008). Naam, omschrijving, prijs, valuta en looptijd worden bij koppelen vastgelegd (door de database), zodat een later gewijzigd pakket de afspraak met de klant niet verandert. Zoals gebouwd: §17. |

Training, voeding, voortgang, communicatie en facturatie verwijzen altijd naar `clients (tenant_id, id)`, niet naar `users`.

## 6. Training

De tabellen `exercises`, `exercise_media`, `exercise_muscle_groups`, `exercise_equipment` en `exercise_alternatives` (P3.1) zijn volledig uitgewerkt in §19; de kernvelden hieronder zijn het globale overzicht uit de bron. De tabellen `workout_templates`, `workout_plans`, `workout_plan_versions`, `workout_days`, `workout_exercises` en `workout_sets` (P3.2) zijn uitgewerkt in §20 (ontwerp, D-143 tot en met D-148); daar staan ook de afwijkingen van dit overzicht.

| Tabel | Soort | Kernvelden | Constraints en opmerkingen |
|---|---|---|---|
| `exercises` | Gemengd | `id`, `tenant_id`, `name`, `instructions` | Platformbibliotheek plus eigen oefeningen. |
| `exercise_media` | Gemengd | `exercise_id`, `file_id`, `kind` | |
| `exercise_muscle_groups` | Gemengd | `exercise_id`, `muscle_group` | |
| `exercise_equipment` | Gemengd | `exercise_id`, `equipment` | |
| `exercise_alternatives` | Gemengd | `exercise_id`, `alternative_exercise_id` | |
| `workout_templates` | Tenant | `id`, `name`, `description` | Herbruikbaar. Een schema ontstaat door een template te kopiëren; er blijft geen levende koppeling. |
| `workout_plans` | Tenant | `id`, `client_id`, `name`, `status`, `current_version_id` | |
| `workout_plan_versions` | Tenant | `id`, `plan_id`, `version_no`, `published_at` | `UNIQUE (tenant_id, plan_id, version_no)`. Een gepubliceerde versie is onveranderlijk. |
| `workout_days` | Tenant | `id`, `plan_version_id`, `position`, `name` | Hoort bij een versie, niet bij het plan. |
| `workout_exercises` | Tenant | `id`, `workout_day_id`, `exercise_id`, `position`, `notes` | |
| `workout_sets` | Tenant | `id`, `workout_exercise_id`, `position`, `target_reps`, `target_weight`, `rest_seconds` | |
| `assigned_workout_plans` | Tenant | `id`, `client_id`, `plan_version_id`, `starts_on`, `ends_on`, `status` | Wijst een specifieke versie toe. |
| `workout_sessions` | Tenant | `id`, `client_id`, `assigned_plan_id`, `plan_version_id`, `workout_day_id`, `client_generated_id`, `started_at`, `completed_at` | `UNIQUE (tenant_id, client_id, client_generated_id)`. |
| `workout_set_logs` | Tenant | `id`, `session_id`, `exercise_id`, `exercise_name`, `set_no`, `reps`, `weight`, `client_generated_id` | `UNIQUE (tenant_id, session_id, client_generated_id)`. De naam van de oefening wordt meegeschreven. |

Hoe de regels uit de bron worden afgedwongen:

- **Schema wijzigen raakt geen historie (D-014).** Een wijziging aan een gepubliceerd schema maakt een nieuwe `workout_plan_versions`-rij met eigen dagen, oefeningen en sets. Sessies verwijzen naar de versie die gold toen ze werden uitgevoerd. Een trigger weigert wijzigingen aan dagen, oefeningen en sets van een gepubliceerde versie.
- **Geen dubbele registraties.** De app genereert `client_generated_id` bij het aanmaken van een sessie of set. Een herhaalde inzending botst op de unieke index en wordt als geslaagd beantwoord met de bestaande rij.
- **Registraties blijven behouden bij synchronisatie.** Logrijen worden nooit overschreven door een latere synchronisatie; een correctie is een expliciete bewerking met een audittrail.

## 7. Voeding

De uitwerking van berekening, toleranties en versies staat in [NUTRITION_ENGINE.md](NUTRITION_ENGINE.md). Hier staat alleen de indeling.

| Tabel | Soort | Laag | Opmerkingen |
|---|---|---|---|
| `food_items` | Platform | 1 | Centrale voedingsproducten. |
| `food_brands` | Platform | 1 | |
| `food_categories` | Platform | 1 | |
| `food_nutrients` | Platform | 1 | Definitie van voedingsstoffen met eenheid. |
| `food_item_nutrients` | Platform | 1 | Waarde per 100 gram, met `source_id`, `source_version` en `valid_from`. Alleen toevoegen: een nieuwe waarde is een nieuwe rij (D-015). |
| `food_ingredients` | Platform | 1 | |
| `food_allergens` | Platform | 1 | |
| `food_sources` | Platform | 2 | Externe bron met licentiegegevens. |
| `food_source_records` | Platform | 2 | Externe identificatie per product, `UNIQUE (source_id, external_id)`. |
| `food_import_jobs` | Platform | 2 | Import en synchronisatie. |
| `tenant_food_items` | Tenant | 3 | Eigen producten van een onderneming. |
| `recipes` | Gemengd | 1 en 3 | Platformrecepten plus eigen recepten. |
| `recipe_ingredients` | Gemengd | 1 en 3 | Verwijst naar `food_items` of `tenant_food_items`; precies één van beide gevuld (`CHECK`). |
| `meals` | Tenant | 3 | Maaltijd binnen een schemadag, met doelwaarden. |
| `meal_options` | Tenant | 3 | Alternatief voor een maaltijd, met `approval_status`, `approved_by`, `approved_at`. Alleen een goedgekeurd alternatief is zichtbaar voor de klant (D-009). |
| `meal_option_ingredients` | Tenant | 3 | |
| `nutrition_plans` | Tenant | 3 | Een klant kan meerdere schema's hebben. |
| `nutrition_plan_versions` | Tenant | 3 | Toevoeging (D-074). Onveranderlijke versie van een schema, naar het voorbeeld van `workout_plan_versions`. Dagen, maaltijden en alternatieven horen bij een versie. |
| `nutrition_plan_days` | Tenant | 3 | Hoort bij een planversie. |
| `nutrition_plan_assignments` | Tenant | 3 | Wijst een specifieke planversie toe aan een klant en legt de berekende totalen per maaltijd vast. |
| `tenant_food_item_nutrients` | Tenant | 3 | Toevoeging (D-074). Waardeversies voor eigen producten, gelijk aan `food_item_nutrients`. |
| `nutrition_preferences` | Tenant | 3 | Door de klant ingevoerd; status `pending`, `approved`, `rejected`. |
| `nutrition_preference_approvals` | Tenant | 3 | Beslissing van de trainer, alleen toevoegen. |
| `food_diary_entries` | Tenant | 3 | Met `client_generated_id` tegen dubbele inzending. |
| `water_intake_entries` | Tenant | 3 | Idem. |

Aanvullingen op de bron, nodig voor het mechanisme in [NUTRITION_ENGINE.md](NUTRITION_ENGINE.md) §6 (voorstel D-074):

- Elke ingrediëntregel (`recipe_ingredients`, `meal_option_ingredients`) verwijst naar een vaste waardeversie, niet naar "de huidige waarde" van een product.
- Een waardeversie die in gebruik is, kan niet worden gewijzigd of verwijderd; een trigger weigert `UPDATE` en `DELETE`.
- `meals` bewaart de doelwaarden per voedingsstof waartegen alternatieven worden getoetst.
- Toleranties per voedingsstof staan als instelling op de onderneming, met een optionele afwijking per schema. De kolommen worden vastgesteld in P4.
- `food_ingredients` is in de bron niet omschreven. Aangenomen betekenis: de samenstellingsdeclaratie van een product. Te bevestigen in P4.

## 8. Voortgang

| Tabel | Soort | Kernvelden | Opmerkingen |
|---|---|---|---|
| `measurements` | Tenant | `id`, `client_id`, `measured_at`, `recorded_by` | Een meetmoment. |
| `measurement_types` | Gemengd | `id`, `tenant_id`, `key`, `name`, `unit` | Platformset plus eigen typen. |
| `body_measurements` | Tenant | `measurement_id`, `measurement_type_id`, `value` | `UNIQUE (tenant_id, measurement_id, measurement_type_id)`. |
| `progress_photos` | Tenant | `client_id`, `measurement_id`, `file_id`, `pose`, `taken_at` | Bestand in privé-opslag. |
| `progress_goals` | Tenant | `client_id`, `measurement_type_id`, `start_value`, `target_value`, `target_date` | |
| `goal_milestones` | Tenant | `goal_id`, `target_value`, `target_date`, `reached_at` | |
| `progress_notes` | Tenant | `client_id`, `author_user_id`, `body`, `visible_to_client` | |
| `progress_visibility` | Tenant | `client_id`, `item_key`, `visible` | `UNIQUE (tenant_id, client_id, item_key)`. Ontbreekt een rij, dan is het onderdeel niet zichtbaar (D-011). |

Metingen, foto's en intakegegevens zijn gezondheidsgegevens. De eisen daarvoor staan in [SECURITY_PRIVACY.md](SECURITY_PRIVACY.md).

## 9. Communicatie en planning

Alle tabellen zijn tenanttabellen, behalve waar aangegeven.

| Tabel | Kernvelden | Opmerkingen |
|---|---|---|
| `conversations` | `id`, `client_id`, `kind` | |
| `conversation_participants` | `conversation_id`, `user_id`, `last_read_message_id` | |
| `messages` | `id`, `conversation_id`, `sender_user_id`, `body`, `client_generated_id`, `sent_at` | `UNIQUE (tenant_id, conversation_id, client_generated_id)`. |
| `message_attachments` | `message_id`, `file_id` | |
| `notification_preferences` | `user_id`, `channel`, `event_key`, `enabled` | |
| `notification_templates` | `tenant_id` optioneel, `event_key`, `channel`, `subject`, `body` | Gemengd: platformsjablonen plus eigen varianten. |
| `notification_deliveries` | `user_id`, `event_key`, `channel`, `status`, `sent_at`, `error` | |
| `appointments` | `id`, `client_id`, `trainer_user_id`, `starts_at`, `ends_at`, `status`, `location` | Alleen de trainer maakt en wijzigt afspraken (D-008). Onderdeel van de MVP, fase P2 (D-114). Zoals gebouwd: §17. |
| `appointment_reminders` | `appointment_id`, `remind_at`, `channel`, `sent_at` | Volgt met de communicatiefase (P8), omdat herinneringen via notificaties lopen. |

## 10. Facturatie

Alle tabellen zijn tenanttabellen. De uitwerking staat in [FINANCE_ARCHITECTURE.md](FINANCE_ARCHITECTURE.md).

| Tabel | Kernvelden | Constraints en opmerkingen |
|---|---|---|
| `customer_billing_profiles` | `client_id`, naam, adres, btw-nummer | |
| `invoices` | `id`, `client_id`, `status`, `number`, `issued_at`, `due_at`, `currency`, totalen in centen, vastgelegde afzender- en ontvangergegevens | `number` is leeg tot uitgifte. `UNIQUE (tenant_id, number)`. Na uitgifte onveranderlijk (D-013). |
| `invoice_lines` | `invoice_id`, `position`, `description`, `quantity`, `unit_price_cents`, `vat_rate`, `vat_cents`, `total_cents` | Alle bedragen en het btw-tarief worden op de regel vastgelegd. |
| `invoice_sequences` | `tenant_id`, `series`, `year`, `next_number` | `UNIQUE (tenant_id, series, year)`. Nummer wordt toegekend onder `SELECT … FOR UPDATE` (D-071). |
| `invoice_documents` | `invoice_id`, `file_id`, `checksum`, `generated_at` | De gegenereerde PDF. |
| `credit_notes` | `id`, `invoice_id`, `number`, `reason`, `issued_at`, bedragen | Verplichte verwijzing naar de oorspronkelijke factuur. Eigen nummerreeks. |
| `payments` | `id`, `client_id`, `amount_cents`, `currency`, `received_at`, `method_id`, `provider`, `provider_reference` | `UNIQUE (tenant_id, provider, provider_reference)`: een dubbele betaalmelding wordt niet tweemaal verwerkt. |
| `payment_allocations` | `payment_id`, `invoice_id`, `amount_cents` | De som per factuur mag het openstaande bedrag niet overschrijden. |
| `payment_methods` | `id`, `key`, `name`, `enabled` | |
| `financial_settings` | `tenant_id`, bedrijfsgegevens, btw-instellingen, betaaltermijn | Eén rij per onderneming. |
| `accounting_integrations` | `tenant_id`, `provider`, `status`, verwijzing naar geheim | Toegangstokens staan niet in deze tabel maar versleuteld in de geheimenopslag. |
| `external_invoice_mappings` | `invoice_id`, `integration_id`, `external_id`, `synced_at`, `sync_status` | `UNIQUE (tenant_id, integration_id, invoice_id)`. |

Onveranderlijkheid wordt in de database afgedwongen: een trigger weigert `UPDATE` en `DELETE` op `invoices` en `invoice_lines` zodra de factuur is uitgegeven, met uitzondering van de velden die de betaalstatus bijhouden.

## 11. Bestanden en beveiliging

| Tabel | Soort | Kernvelden | Opmerkingen |
|---|---|---|---|
| `file_assets` | Tenant | `id`, `storage_key`, `mime_type`, `size_bytes`, `checksum`, `owner_module`, `uploaded_by` | `storage_key` begint met de `tenant_id`. Geen openbare URL in de database (D-030). |
| `file_access_grants` | Tenant | `file_id`, `user_id` of `role_id`, `expires_at` | |
| `audit_logs` | Gemengd, `tenant_id` optioneel | `actor_type` (`user`, `platform_admin`, `system`), `actor_id`, `action`, `target_type`, `target_id`, `metadata`, `ip`, `request_id`, `occurred_at` | Alleen toevoegen (grants, RLS en trigger). Platformacties hebben geen `tenant_id` en zijn alleen zichtbaar voor platformbeheer. |
| `user_sessions` | Tenant | `user_id`, `refresh_token_hash`, `previous_refresh_token_hash`, `rotated_at`, `rotation_count`, `device`, `ip`, `last_used_at`, `expires_at`, `absolute_expires_at`, `revoked_at`, `revoked_reason` | Alleen hashes (SHA-256) van het huidige en vorige verversingstoken; `expires_at` is de rollende grens en mag de absolute grens niet overschrijden (`CHECK`). Samengestelde FK naar `users`. |
| `password_reset_tokens` | Tenant | `user_id`, `token_hash`, `expires_at`, `used_at` | `UNIQUE (tenant_id, token_hash)`. `used_at` betekent gebruikt of vervangen door een nieuw verzoek. |
| `security_events` | Gemengd, `tenant_id` optioneel | `event_type`, `actor_type`, `user_id`, `ip`, `metadata`, `occurred_at` | Mislukte logins, geblokkeerde toegang, hergebruik van tokens, rate limiting. Alleen toevoegen, zoals `audit_logs`. |
| `data_export_jobs` | Tenant | `client_id`, `status`, `file_id`, `requested_by` | Inzageverzoeken. |
| `data_deletion_jobs` | Tenant | `client_id`, `status`, `scope`, `requested_by`, `completed_at` | Verwijderverzoeken. |
| `idempotency_keys` | Tenant | `key`, `endpoint`, `request_hash`, `response`, `expires_at` | Toevoeging (D-072). `UNIQUE (tenant_id, endpoint, key)`. |
| `outbox_events` | Gemengd, `tenant_id` optioneel | `id`, `tenant_id`, `event_type`, `version`, `payload`, `created_at`, `processed_at` | Toevoeging (D-072, D-073). Zie [SAAS_ARCHITECTURE.md](SAAS_ARCHITECTURE.md) §3.3. Geheimen voor de consument staan versleuteld in `payload.secret` en worden bij verwerken verwijderd. Applicatierol: alleen `SELECT, INSERT` op eigen rijen; verwerken door `livcoach_worker` via `claim_outbox_events` en `mark_outbox_events_processed`. |

## 12. Migraties

- Migraties staan in `database/migrations` en worden centraal en serieel aangemaakt: één persoon of sessie tegelijk wijst nummers toe.
- Geen migratie zonder migratietest en rollbackstrategie (ontwikkelregel 9).
- RLS-policies, triggers en `SECURITY DEFINER`-functies staan als ruwe SQL in dezelfde migratie als de tabel waar ze bij horen. Een tabel bestaat nooit zonder zijn policy.
- Migraties zijn backward-compatible waar een uitrol zonder onderbreking dat vraagt: eerst toevoegen, dan de applicatie omzetten, daarna pas opruimen.
- **Werkwijze (Prisma 7.10).** Modellen staan in `database/schema.prisma` met `@@map`/`@map` (snake_case) en `@default(uuid(7))`. Een migratie wordt aangemaakt met `prisma migrate dev --create-only --name <naam>` (shadow-database: lokaal heeft `livcoach_owner` `CREATEDB`) en daarna met ruwe SQL aangevuld: `CHECK`-constraints, grants, `ENABLE`/`FORCE ROW LEVEL SECURITY`, policies en functies, in dezelfde migratie als de tabel. Toepassen: `prisma migrate deploy` als `livcoach_owner` (`DATABASE_URL_MIGRATE`, gelezen door `prisma.config.ts`). `prisma migrate diff` mag geen verschil tussen migraties en `schema.prisma` tonen.
- **Rollback.** Elke migratiemap heeft naast `migration.sql` een handgeschreven `down.sql` die alles van die migratie ongedaan maakt. `pnpm --filter @livcoach/database migrate:down [n]` voert de `down.sql` van de laatste `n` toegepaste migraties uit (nieuwste eerst, in één transactie per migratie) en verwijdert de rij in `_prisma_migrations`, zodat `migrate deploy` ze opnieuw toepast. Een down-migratie van een tabel verwijdert de gegevens: in productie alleen na een back-up en na afspraak.
- **Migratietest.** `database/tests/db/migrations.test.ts` maakt een lege database, past alle migraties toe, draait ze terug (verwacht: leeg schema), past ze opnieuw toe en vergelijkt het schema met de eerste keer. Hij eist ook dat elke migratiemap een `down.sql` heeft.
- Migraties draaien met `livcoach_owner` als aparte stap vóór de uitrol van de applicatie; zie [INFRASTRUCTURE.md](INFRASTRUCTURE.md).

## 13. Open punten

- Tabellen voor de facturatie van het platform aan ondernemingen (hangt af van D-108).
- Partitionering van `audit_logs`, `security_events` en `notification_deliveries` zodra het volume daarom vraagt.
- Versleuteling op kolomniveau: niet in de MVP (D-131), opnieuw toetsen bij de DPIA.
- Zichtbaarheid van klanten tussen trainers binnen één onderneming (D-113).

## 14. Zoals gebouwd (P1.3)

Migraties `20261207130000_authorization`, `20261207130100_subscriptions`, `20261207130200_idempotency`. Tabellen `permissions` en `role_permissions` (app alleen SELECT), `subscription_plans` (alleen platform; geen echte prijzen, D-108), `subscriptions`, `module_entitlements` (app: SELECT en UPDATE op `enabled_by_tenant`; platform: UPDATE op `enabled_by_plan`) en `idempotency_keys` (tenantscope via `tenant_isolation`, platformscope via `tenant_id IS NULL` en een partiële unieke index). Het aanmaken van een tenant gebeurt atomair via `SECURITY DEFINER`-functies (`provision_owner_invitation`, `emit_entitlement_changed`) met EXECUTE alleen voor `livcoach_platform`.

## 15. Zoals gebouwd (P2.1)

*Aanvulling P2.1b:* migratie `20261207150000_platform_password_reset` (zie het einde van dit hoofdstuk).

Migraties `20261207140000_files`, `20261207140100_files_permissions`, `20261207140200_tenant_logo`; elk met `down.sql`.

**`file_assets`**: `id`, `tenant_id`, `purpose` (`tenant_logo`, `document`), `status`, `storage_key` (uniek), `mime_type`, `size_bytes`, `original_name`, `checksum_sha256`, `scan_result`, `scanned_at`, `uploaded_by` (samengestelde FK naar `users`), `created_at`, `updated_at`, `deleted_at`. CHECKs: `available` vereist `scan_result = 'clean'`, checksum en `scanned_at`; `rejected` vereist een reden. `file_assets_guard` (trigger) bewaakt onveranderlijke velden en de statusmachine. **`file_access_grants`**: `file_id`, `user_id` of `role_id` (precies een), `expires_at`, `granted_by`; samengestelde FK's naar `file_assets`, `users` en `roles`, uniek per bestand en ontvanger.

**RLS en grants (D-128).** Beide tabellen: `ENABLE` en `FORCE ROW LEVEL SECURITY`, policy `tenant_isolation` op `tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid`. `livcoach_app`: `file_assets` SELECT, INSERT, UPDATE; `file_access_grants` SELECT, INSERT, DELETE. `livcoach_worker` en `livcoach_readonly` hebben **geen enkele grant** op beide tabellen. `livcoach_platform` heeft **geen enkele grant op `file_access_grants`** en op `file_assets` alleen het tenantlogo (D-061, D-133): `SELECT` en kolomgebonden `INSERT` (alleen de kolommen voor het registreren) en `UPDATE` (alleen `status`, `deleted_at`, `updated_at`), met policies `platform_logo_select`, `platform_logo_insert` (ook `status = 'pending_upload'`) en `platform_logo_update`, allemaal beperkt tot `purpose = 'tenant_logo'` in USING en WITH CHECK. Geen DELETE. De Control Plane zet een logo dus uitsluitend via de platformdatabase; de API-code gebruikt voor het platformpad nooit `livcoach_app` met een willekeurige tenantcontext. Outbox-events voor het logo (scan aanvragen, object opruimen) schrijft de smalle `SECURITY DEFINER`-functie `emit_logo_file_event(tenant, bestand, type)`, alleen voor die twee eventtypen en alleen voor een bestaand logobestand van die onderneming; `livcoach_platform` heeft zelf niets op `outbox_events`. De databasetests bewijzen dat de platformrol geen ander doel kan zien, aanmaken of wijzigen en geen verlening kan lezen.

**Rechten.** Vier rechten in `permissions` (migratie `..140100`); `create_system_roles` kent ze aan `owner` toe en een backfill doet hetzelfde voor bestaande ondernemingen. Met nu elf rechten.

**Logo.** `tenant_branding.logo_file_id` (nullable) met samengestelde FK `(tenant_id, logo_file_id)` naar `file_assets` en trigger `tenant_branding_logo_guard` (alleen een beschikbaar `tenant_logo` van dezelfde onderneming). Voor de levering vóór aanmelding: de `SECURITY DEFINER`-functies `lookup_tenant_by_slug`, `lookup_tenant_by_login_code` en `lookup_invitation_by_token_hash` geven nu ook `logo_file_id`, en `lookup_tenant_logo(tenant_id, file_id)` geeft de gegevens van uitsluitend het huidige beschikbare logo. De eigenaarrol valt zelf ook onder FORCE RLS; daarom is er een policy `logo_definer_select` voor de functie-eigenaar die alleen logo's van het type `tenant_logo` toont.

**Wachtwoordherstel vanuit de Control Plane (P2.1b, migratie `20261207150000_platform_password_reset`).** `livcoach_platform` heeft nog altijd geen grant op `password_reset_tokens` en `outbox_events`. De `SECURITY DEFINER`-functie `platform_start_password_reset(tenant, gebruiker, token_hash, vervaldatum, event_payload)` (vaste `search_path`, `EXECUTE` alleen voor `livcoach_platform`) controleert dat de onderneming `active` is, het account `active` is en in die onderneming staat, en de vervaldatum tussen nu en zeven dagen ligt; ze laat openstaande tokens van dat account vervallen, voegt de token-hash toe en schrijft het event `identity.password_reset.requested`. Niets anders. De eigenaarrol (onder FORCE RLS) krijgt daarvoor smalle policies: `users` SELECT alleen actief; `password_reset_tokens` SELECT, INSERT alleen niet-gebruikt en UPDATE alleen naar gebruikt; `outbox_events` INSERT alleen dit ene eventtype. Aandachtspunt: de bestemming van de mail zit in het versleutelde geheim dat de API maakt; de database kan dat niet controleren (zelfde vertrouwen als bij `provision_owner_invitation`).

## 16. Zoals gebouwd (P2.2): klantendossiers

Migraties `20261207160000_crm`, `20261207160100_crm_files_invitations`, `20261207160200_crm_permissions`; elk met `down.sql`. De pakketten (`coaching_packages`, `client_packages`) en afspraken staan in §17 (P2.3).

**Tabellen (alle Tenant, UUIDv7, samengestelde FK's `(tenant_id, x_id)`, CHECK in plaats van enums).** `clients` (`user_id` nullable, uniek per onderneming; `email_normalized` uniek per onderneming; `status` prospect, active, paused, ended; `archived_at`; `intake_open_for_client`), `client_profiles` (1-op-1), `client_goals`, `client_preferences` (sleutel/waarde), `client_notes`, `intake_forms` en `intake_form_versions` (draft of published) en `intake_questions`, `client_intakes` (draft, submitted, completed) en `intake_answers`, `client_documents`, `client_consents`, `client_status_history`.

**RLS.** Op alle dertien tabellen `ENABLE` en `FORCE ROW LEVEL SECURITY` met `tenant_isolation` (alleen `livcoach_app`), in dezelfde migratie als de tabel. De platformrol, `livcoach_worker` en `livcoach_readonly` hebben **geen enkele grant en geen policy** op een CRM-tabel (D-016, D-061); `database/tests/db/crm.test.ts` bewaakt dat, en `platform-boundary.int.test.ts` dat geen platformcontroller van een CRM-provider afhangt.

**Grants `livcoach_app`.** `SELECT, INSERT, UPDATE` op dossiertabellen; geen `DELETE` (archiveren, ontwikkelregel 7), behalve op `intake_questions` (concepten bewerken) en `client_preferences`. `client_status_history` en `client_consents`: `SELECT, INSERT`; op `client_consents` alleen `UPDATE (withdrawn_at, withdrawn_by)`.

**Triggers (bedrijfsregels in de database).** `clients_status_history` (AFTER INSERT/UPDATE OF status): schrijft elke statuswijziging met `changed_by` uit `app.actor_id` (transactielokaal, door de service gezet) en `clock_timestamp()` zodat gelijktijdige wijzigingen een sluitende keten geven; de applicatie kan het dus niet vergeten. `crm_append_only` (statusgeschiedenis; verwijderen alleen door de tabeleigenaar), `client_consents_guard` (alleen eenmalig intrekken), `clients_guard` (`user_id` eenmalig te zetten, daarna onveranderlijk), `intake_form_versions_guard` en `intake_questions_guard` (gepubliceerde versie onveranderlijk), `client_intakes_guard` (start op een gepubliceerde versie; draft, submitted, completed), `intake_answers_guard` (alleen schrijven zolang de intake een draft is; antwoord bewaart vraagtekst en type), `client_documents_guard` (bestand met purpose `client_document`, `owner_module` `crm`, `owner_ref` = klant).

**Bestanden.** `file_assets.purpose` kent `client_document` (migratie `..160100`); de policies van de platformrol op `file_assets` blijven beperkt tot `tenant_logo`.

**Wissen.** `crm_erase_client(uuid)` (SECURITY DEFINER, tenant uit `app.tenant_id`, aparte `erase_definer`-policies voor de eigenaar) verwijdert alle gegevens van één klant en is het enige verwijderpad op de dossiertabellen. Fysiek wissen is onomkeerbaar en mag alleen via het verwijderproces van Privacy (`data_deletion_jobs`, D-124) in een worker: `EXECUTE` heeft daarom **alleen `livcoach_worker`**, niet `livcoach_app` (geen API-pad). De worker zet `app.tenant_id` met `set_config` in zijn eigen transactie (`WorkerDatabase.eraseCrmClient` in `@livcoach/database`); zonder context faalt de functie. In dezelfde transactie wordt elk gekoppeld `client_document`-bestand (in elke status) op `deleted` gezet en krijgt het een outbox-event `files.file.deleted` en een auditregel; de bestaande opruimjob verwijdert daarna het object uit de opslag, dus geen weesobjecten. De functie schrijft ook `crm.client.erased` (zonder persoonsgegevens) en geeft aantallen plus `file_ids` terug. Daarvoor bestaan `erase_definer_select` en `erase_definer_update` (alleen `client_document`, alleen de huidige tenant) op `file_assets` en `erase_definer_insert` op `audit_logs` voor de eigenaar.

**Down-migraties.** `..160100` down verwijdert klantdocumenten en hun `file_assets`-rijen (destructief; alleen voor lokaal en testen). Migratietest: up, down, up.

## 17. Zoals gebouwd (P2.3): pakketten en afspraken

Migraties `20261208080000_packages_scheduling` en `20261208080100_packages_scheduling_permissions`; elk met `down.sql`. De gegenereerde Prisma-migratie is ongewijzigd op één punt na: de bestaande, al in P2.2 met ruwe SQL aangepaste foreign key van `tenant_invitations` (`SET NULL (client_id)`) is bewust niet opnieuw aangemaakt (bekend verschil tussen `schema.prisma` en de migraties; `prisma migrate diff` toont alleen dat).

**Eigenaar.** `coaching_packages` en `client_packages` zijn van CRM (module key `crm`, D-117); `appointments` is van Scheduling (module key `scheduling`). Scheduling raakt `clients` niet aan: CRM biedt `ClientDirectory`, Identity biedt `IdentityService.isActiveStaff` (de trainer van een afspraak is actief personeel, nooit een klantaccount).

**Tabellen (alle Tenant, UUIDv7, samengestelde FK's, CHECK in plaats van enums).**
- `coaching_packages`: `name`, `description`, `price_cents` (bigint, 0 tot 1.000.000.000), `currency` (3 hoofdletters, standaard EUR), `duration_days` (leeg of 1 tot 3650), `status` (active, archived; samen met `archived_at` consistent).
- `client_packages`: `client_id`, `package_id`, momentopname (`package_name`, `package_description`, `price_cents`, `currency`, `duration_days`), `starts_on`, `ends_on` (niet voor `starts_on`), `status` (active, ended, cancelled; `ended_at` gevuld precies als niet active).
- `appointments`: `client_id`, `trainer_user_id` (samengestelde FK naar `users`), `starts_at`, `ends_at` (na begin, hoogstens 24 uur), `status` (planned, completed, cancelled, met `cancelled_at` en `completed_at` consistent), `title`, `location`, `is_online`, `notes` (intern, nooit voor de klant).

**Prijshistorie.** De trigger `client_packages_guard` leest bij INSERT het pakket (`FOR SHARE`, dus een gelijktijdig archiveren wacht), weigert een gearchiveerd pakket en overschrijft de momentopname met de waarden van het pakket, ook als de applicatie iets anders meestuurt. Daarna zijn die kolommen, klant, pakket en aanmaakgegevens onveranderlijk; ook de kolomgrants van `livcoach_app` laten ze niet toe. Een koppeling sluit eenmalig af (active naar ended of cancelled) en is daarna onveranderlijk.

**Overlap (D-135).** Uitsluitingsconstraint `appointments_client_no_overlap` (GiST, extensie `btree_gist`, `trusted` dus aan te maken door de database-eigenaar) op `(tenant_id, client_id, tstzrange(starts_at, ends_at))`, alleen voor niet-geannuleerde afspraken; halfopen, dus aansluiten mag. Een trainer mag overlappende afspraken hebben (duo- en groepstraining). De constraint `appointments_trainer_no_overlap` uit migratie `20261208080000_packages_scheduling` is verwijderd door `20261210090000_appointments_trainer_overlap`. De `down.sql` daarvan zet de trainerregel terug en weigert (23P01, niets gewijzigd) zolang er overlappende, niet-geannuleerde afspraken van één trainer bestaan; die moeten eerst handmatig worden verzet of geannuleerd. Gelijktijdige aanvragen kunnen de regel niet omzeilen (SQLSTATE 23P01, door de API vertaald naar 409 `appointment_overlap`).

**Triggers.** `coaching_packages_guard`, `client_packages_guard`, `appointments_guard`: een nieuwe afspraak is altijd `planned`; klant en aanmaakgegevens zijn onveranderlijk; planned gaat eenmalig naar completed of cancelled en daarna verandert alleen `notes`; DELETE alleen voor de eigenaarsrol (via de wisfuncties).

**RLS en grants.** Alle drie: `ENABLE` en `FORCE ROW LEVEL SECURITY`, `tenant_isolation` voor `livcoach_app` in dezelfde migratie als de tabel. `livcoach_app`: `coaching_packages` SELECT, INSERT, UPDATE; `client_packages` en `appointments` SELECT, INSERT en alleen kolomgrants voor UPDATE (periode en status, respectievelijk trainer, tijden, status, titel, locatie, notitie en tijdstempels); nergens DELETE (archiveren, annuleren, regel 7). `livcoach_platform`, `livcoach_worker` en `livcoach_readonly` hebben **geen enkele grant en geen policy** op deze tabellen (D-016, D-061, D-111); `database/tests/db/scheduling.test.ts` bewaakt dat, en `platform-boundary.int.test.ts` dat geen platformcontroller van een CRM- of Scheduling-provider afhangt.

**Wissen (D-124).** `crm_erase_client` is vervangen (zelfde handtekening en rechten) en wist nu ook `client_packages`. Nieuw: `scheduling_erase_client(uuid)`, zelfde patroon (SECURITY DEFINER als eigenaar, tenant uit `app.tenant_id`, faalt zonder context, `erase_definer`-policies voor de eigenaar op `client_packages` en `appointments`, auditpolicy `erase_definer_insert_scheduling`, `EXECUTE` alleen `livcoach_worker`). **Volgorde:** eerst `scheduling_erase_client`, daarna `crm_erase_client`; afspraken verwijzen naar het dossier (RESTRICT), dus de omgekeerde volgorde faalt dicht. In `@livcoach/database`: `WorkerDatabase.eraseSchedulingClient`. De export loopt via `ClientDataPort` (CRM, nu met `packages`) en `ClientAppointmentsPort` (Scheduling).

**Bekende schuld.** De aanmaaktrigger van `client_packages` hangt af van `coaching_packages`; beide zijn van CRM, dus binnen één module. De rol van de trainer (personeel, niet klant) wordt in de applicatie gecontroleerd, niet in de database.

## 18. Zoals gebouwd (P2.5): privacy

**Tabellen** (migratie `20261208140000_privacy`, `down.sql` aanwezig): `data_export_jobs` (status queued, generating, ready, failed, expired; `file_id`, `expires_at`, `error_code`), `data_deletion_jobs` (status scheduled, purging, failed, cancelled, completed; `execute_after`, `attempts`, `file_ids`, `result`) en `data_erasure_ledger` (geen persoonsgegevens). Alle drie met `tenant_id`, `ENABLE` en `FORCE ROW LEVEL SECURITY` en `tenant_isolation` voor `livcoach_app`. `client_id` van beide jobtabellen is een FK met `ON DELETE SET NULL (client_id)`, zodat de job het wissen overleeft. Gedeeltelijke unieke indexen: één actieve export (queued, generating) en één actieve verwijdering (scheduled, purging, failed) per klant. `file_assets` kent de purposes `privacy_export` en `privacy`.

**Grants.** `livcoach_app`: SELECT en INSERT, UPDATE alleen op statuskolommen (export: status, file_id, tijden, error_code; verwijdering: status en annuleerkolommen); op het ledger alleen SELECT. `livcoach_platform`: niets.

**Functies** (`SECURITY DEFINER`, `search_path = pg_catalog, pg_temp`, `REVOKE ... FROM PUBLIC`, alleen `livcoach_worker`): `privacy_claim_deletion_job`, `privacy_execute_deletion_job`, `privacy_fail_deletion_job`, `privacy_finalize_deletion_jobs`, `privacy_expire_exports`, `privacy_pseudonymize_client_audit` en de hulpfunctie `privacy_scrub_json`. `livcoach_app` kan geen van deze uitvoeren (getest). De trigger `audit_append_only` is vervangen: wijzigen van `target_id` en `metadata` mag alleen met de sessievlag `app.audit_pseudonymize` door de eigenaarsrol.

**Rechten** (`20261208140100_privacy_permissions`): `privacy.export.request` en `privacy.deletion.request`, backfill via `create_system_roles` voor bestaande ondernemingen.

## 19. Ontwerp (P3.1): oefeningendatabase

Status: gebouwd in P3.1 (migraties `20261210120000_exercises` en `20261210120100_exercises_permissions`). De keuzes D-139 tot en met D-142 zijn op 2026-12-10 vastgesteld door de opdrachtgever, net als D-065, D-137 en D-138.

**Migraties (later, niet nu te schrijven; centraal en serieel, elk met `down.sql` en migratietest).** `<tijdstempel>_exercises` (de vijf tabellen, triggers, RLS, grants, uitbreiding van `file_assets_purpose_check` en de owner-moduleconstraint met `exercise_media`/`training`) en daarna apart `<tijdstempel>_exercises_permissions` (twee rechten en `create_system_roles` plus backfill, zoals `..080100` en `..140100` bij eerdere fases). Rollback van de tabellenmigratie: `down.sql` verwijdert de vijf tabellen in omgekeerde volgorde en herstelt de purposecheck, en faalt dicht zolang er `file_assets` met purpose `exercise_media` bestaan (de bestanden moeten eerst via Files zijn opgeruimd); na ingebruikname in productie geldt alleen vooruit repareren. Rollback van de rechtenmigratie verwijdert de rechten uit `role_permissions` en `permissions` en zet `create_system_roles` terug.

**Eigenaar.** De module Training (module key `training`, bestaat al in `module_entitlements`) is eigenaar van alle vijf tabellen. Andere modules raken ze niet aan; verwijzen vanuit P3.2 gaat via een samengestelde sleutel op `(tenant_id, id)` en via een publieke leesinterface van Training. Media gaan via de Files-module (`FileService`, in dezelfde transactie, zoals CRM voor klantdocumenten).

### 19.1 Tabellen

Alle vijf zijn soort **Gemengd** (D-065, D-137): `tenant_id` is optioneel, leeg betekent platformbreed. P3 maakt uitsluitend rijen met een `tenant_id`; er is geen platformbasisset en geen beheer ervan (D-137). UUIDv7 door de applicatie, `created_at` en `updated_at` (`timestamptz`), CHECK in plaats van enums, `UNIQUE (tenant_id, id)` op elke tabel (D-063).

**`exercises`**

| Kolom | Type | Regels |
|---|---|---|
| `id` | uuid | PK |
| `tenant_id` | uuid, nullable | FK naar `tenants`; leeg = platformrij |
| `name` | text | 1 tot 120 tekens na `btrim` |
| `name_normalized` | text | kleine letters van de naam met `btrim` en meervoudige witruimte tot één spatie; door de trigger gezet, niet door de applicatie. Locale-onafhankelijk: `lower(… COLLATE "und-x-icu")` en expliciete ASCII-witruimte, zodat É en Ü ook bij een database met C-ctype (CloudNativePG-standaard) worden verlaagd; de PostgreSQL-image moet ICU bevatten |
| `instructions` | text, nullable | hoogstens 10.000 tekens; platte tekst, geen opmaak of HTML |
| `status` | text | `active` of `archived` (standaard `active`) |
| `archived_at` | timestamptz, nullable | gevuld precies als `status = 'archived'` (CHECK) |
| `created_by` | uuid, nullable | trainer of eigenaar die de oefening aanmaakte; samengestelde FK `(tenant_id, created_by)` naar `users`; verplicht als `tenant_id` gevuld is (CHECK `tenant_id IS NULL OR created_by IS NOT NULL`) |
| `created_at`, `updated_at` | timestamptz | |

Constraints en indexen: `UNIQUE (tenant_id, id)`; unieke naam onder de actieve oefeningen (D-142): partiële unieke index `(tenant_id, name_normalized) WHERE status = 'active' AND tenant_id IS NOT NULL` en een tweede `(name_normalized) WHERE status = 'active' AND tenant_id IS NULL` voor platformrijen (een gewone unieke index ziet twee lege `tenant_id`'s als verschillend); lijstindex `(tenant_id, status, name_normalized, id)` voor de gepagineerde lijst. Zoeken is `name_normalized LIKE '%…%'` binnen de eigen onderneming, zonder extensie (de bibliotheek per onderneming is klein; een trigram-index komt pas als metingen dat vragen).

**`exercise_muscle_groups`**: `id`, `tenant_id` (nullable), `exercise_id`, `muscle_group` (text, CHECK op het formaat `^[a-z][a-z0-9_]{0,39}$`; de toegestane waarden staan in `@livcoach/domain`, D-139), `role` (`primary` of `secondary`, standaard `primary`), tijdstempels. `UNIQUE (exercise_id, muscle_group)`; index `(tenant_id, muscle_group, exercise_id)` voor het filter.

**`exercise_equipment`**: `id`, `tenant_id` (nullable), `exercise_id`, `equipment` (text, zelfde formatcheck, waarden uit `@livcoach/domain`), tijdstempels. `UNIQUE (exercise_id, equipment)`; index `(tenant_id, equipment, exercise_id)`. Geen rijen betekent: geen materiaal nodig.

**`exercise_alternatives`** (D-138, D-141): `id`, `tenant_id` (nullable), `exercise_id` (de voorgeschreven oefening), `alternative_exercise_id` (het toegestane alternatief), `position` (integer 0 tot 9, volgorde voor de klantkeuze), `note` (text, nullable, hoogstens 200 tekens, bijvoorbeeld "bij schouderklachten"), `created_by`, tijdstempels. `CHECK (exercise_id <> alternative_exercise_id)` (geen zelfverwijzing); `UNIQUE (exercise_id, alternative_exercise_id)`; index `(tenant_id, alternative_exercise_id)` (omgekeerd opzoeken, bijvoorbeeld bij archiveren).

**`exercise_media`** (D-140): `id`, `tenant_id`, `exercise_id`, `file_id`, `kind` (`image` of `video`), `position` (integer ≥ 0, volgorde; geen unieke index, de tiebreak is `id`), `caption` (text, nullable, hoogstens 200 tekens), `created_by`, tijdstempels. `UNIQUE (file_id)` (een bestand hoort bij één mediaregel); samengestelde FK `(tenant_id, file_id)` naar `file_assets (tenant_id, id)` met RESTRICT; index `(tenant_id, exercise_id, position, id)`.

### 19.2 Verwijzingen binnen de bibliotheek

De conventie "samengestelde FK `(tenant_id, x_id)`" werkt niet vanzelf voor een gemengde tabel: met `MATCH SIMPLE` wordt een samengestelde FK niet gecontroleerd zodra `tenant_id` leeg is. Daarom twee lagen:

1. Elke kindtabel heeft een gewone FK `exercise_id` naar `exercises (id)` met `ON DELETE RESTRICT` (de oefening bestaat altijd) én, voor rijen met een onderneming, de samengestelde FK `(tenant_id, exercise_id)` naar `exercises (tenant_id, id)` (RESTRICT). `exercise_alternatives` heeft beide ook voor `alternative_exercise_id`.
2. Een trigger per kindtabel (`exercise_muscle_groups_guard`, `exercise_equipment_guard`, `exercise_alternatives_guard`, `exercise_media_guard`; BEFORE INSERT OR UPDATE OR DELETE, SECURITY INVOKER) dwingt af dat `tenant_id` van de rij gelijk is aan dat van de oefening (`IS NOT DISTINCT FROM`, dus ook platform bij platform), dat de oefening `active` is (een gearchiveerde oefening is alleen-lezen, D-142; de trigger neemt `FOR NO KEY UPDATE` op de oefeningrij voor media en alternatieven en `FOR SHARE` voor spiergroepen en materiaal, zodat gelijktijdig archiveren wacht; bewust `NO KEY UPDATE` en niet `FOR UPDATE`: het serialiseert schrijvers net zo goed, maar botst niet met de `KEY SHARE` die de foreign-keycontroles op de oefeningrij nemen. Het alternatief zelf krijgt `FOR KEY SHARE`, zodat twee oefeningen die elkaar tegelijk als alternatief vervangen elkaar niet in een deadlock zetten), en dat `exercise_id`, `alternative_exercise_id`, `file_id` en `kind` na het aanmaken onveranderlijk zijn.

Specifiek voor alternatieven (**binnen één onderneming**): zowel `exercise_id` als `alternative_exercise_id` hebben exact dezelfde `tenant_id` als de rij. Een alternatief van een andere onderneming is dus onmogelijk, en een platformalternatief voor een eigen oefening ook: de onderneming gebruikt een eigen kopie (D-065). Het alternatief is bij het aanmaken `active`; hoogstens 10 alternatieven per oefening (de `FOR NO KEY UPDATE` op de oefeningrij maakt de telling gelijktijdigheidsveilig). Alleen directe alternatieven tellen, geen transitieve (D-141). Een alternatief dat later wordt gearchiveerd blijft als rij staan (de relatie is configuratie, geen historie); het wordt niet meer aangeboden voor nieuwe registraties.

Specifiek voor media (`exercise_media_guard`, naar het voorbeeld van `client_documents_guard`): het bestand hoort bij dezelfde onderneming, heeft purpose `exercise_media`, `owner_module` `training`, `owner_ref` = de oefening, en `kind` past bij het type (`image/*` bij `image`, `video/mp4` bij `video`); hoogstens 10 media per oefening. Omdat `file_assets` alleen tenantbestanden kent, kan er in P3.1 geen media bij een platformrij bestaan (de trigger weigert een bestand zonder passende onderneming); platformmedia vragen later een Files-uitbreiding.

`exercises_guard` (BEFORE INSERT OR UPDATE OR DELETE): zet `name_normalized`; `tenant_id`, `created_by` en `created_at` zijn onveranderlijk; `archived_at` volgt de status; DELETE alleen voor de eigenaarsrol (geen enkel API-pad, regel 7).

### 19.3 Historie

Geen fysieke verwijdering van oefeningen: `livcoach_app` heeft geen `DELETE`-grant en er is geen delete-policy op `exercises`; archiveren via `status` en `archived_at`. Vanaf P3.2 verwijzen `workout_exercises` en vanaf P3.3 `workout_set_logs` met een samengestelde FK `(tenant_id, exercise_id)` naar `exercises (tenant_id, id)` met RESTRICT, zodat een oefening met historie nooit kan verdwijnen. Een schema- of loggegeven kan dus alleen naar een oefening van de eigen onderneming verwijzen; een platformoefening (later) moet eerst als eigen kopie worden overgenomen (D-065), zodat de historie niet afhangt van een rij die de onderneming niet beheert. Naamwijzigingen zijn toegestaan; de historie bewaart een naamsnapshot (`workout_set_logs.exercise_name` volgens §6; P3.2 legt hetzelfde vast in de schemaregels). De gegevens in de kindtabellen (spiergroepen, materiaal, alternatieven, media) zijn configuratie van de oefening, geen trainings- of voedingshistorie: `livcoach_app` mag ze vervangen (DELETE en INSERT); een verwijderd mediabestand gaat via Files (`files.file.deleted`, in dezelfde transactie).

### 19.4 RLS en grants

Alle vijf: `ENABLE` en `FORCE ROW LEVEL SECURITY`, in dezelfde migratie als de tabel (regel 4). Omdat de tabellen gemengd zijn, is `tenant_isolation` (één policy voor alle werkwoorden) hier niet genoeg; er zijn aparte policies per werkwoord, naar het patroon van `audit_logs` en `outbox_events`, alleen `TO livcoach_app`, met `ctx = nullif(current_setting('app.tenant_id', true), '')::uuid`:

| Policy | Werkwoord | Regel |
|---|---|---|
| `tenant_select` | SELECT | `ctx IS NOT NULL AND (tenant_id IS NULL OR tenant_id = ctx)` (platformrijen zijn leesbaar voor elke onderneming, maar nooit zonder tenantcontext; faalt dicht) |
| `tenant_insert` | INSERT | `WITH CHECK (tenant_id = ctx)` (een platformrij is niet aan te maken) |
| `tenant_update` | UPDATE | `USING (tenant_id = ctx) WITH CHECK (tenant_id = ctx)` (een platformrij is niet te wijzigen, ook niet via archiveren) |
| `tenant_delete` | DELETE | `USING (tenant_id = ctx)`; **niet** op `exercises` |

**Grants (expliciet per tabel per rol in de migratie; geen `DEFAULT PRIVILEGES`).**

| Tabel | `livcoach_app` | `livcoach_platform` | `livcoach_worker` | `livcoach_readonly` |
|---|---|---|---|---|
| `exercises` | `SELECT, INSERT`; `UPDATE (name, name_normalized, instructions, status, archived_at, updated_at)`; geen `DELETE` | geen | geen | geen |
| `exercise_muscle_groups` | `SELECT, INSERT, DELETE`; `UPDATE (role, updated_at)` | geen | geen | geen |
| `exercise_equipment` | `SELECT, INSERT, DELETE` | geen | geen | geen |
| `exercise_alternatives` | `SELECT, INSERT, DELETE`; `UPDATE (position, note, updated_at)` | geen | geen | geen |
| `exercise_media` | `SELECT, INSERT, DELETE`; `UPDATE (caption, position, updated_at)` | geen | geen | geen |

Waarom de platformrol niets krijgt: P3 heeft geen platformbibliotheek en geen beheer (D-137), dus er valt niets te beheren; geen grant is de veiligste staat (D-061). Voor een latere basisset is **geen schemawijziging** nodig (D-137): een volgende migratie voegt dan voor `livcoach_platform` toe: `SELECT, INSERT, UPDATE` op de vier tekstuele tabellen met een aparte policy `platform_manage` die uitsluitend rijen met `tenant_id IS NULL` toelaat (USING en WITH CHECK), geen grants op `exercise_media` zolang Files geen platformbestanden kent, en een eigen databasetest. De bibliotheek is geen dossiergegeven, dus de grens van D-016 wordt niet geraakt. `livcoach_worker` raakt de oefeningtabellen nooit aan: het opruimen van een mediabestand gaat via `files.file.deleted` op `file_assets`. `livcoach_readonly` heeft geen rechten, net als op alle bedrijfstabellen (D-111).

**Tests (`database/tests/db/training.test.ts`, als `livcoach_app` tegen een echte PostgreSQL).**

1. Onderneming A ziet geen rij van B in alle vijf de tabellen; zonder tenantcontext nul rijen.
2. INSERT met `tenant_id` van B of met een lege `tenant_id` wordt geweigerd.
3. Een met de eigenaarsrol aangemaakte platformrij is voor A leesbaar maar niet te wijzigen, te archiveren of te verwijderen; kindrijen bij een platformrij zijn door `livcoach_app` niet aan te maken (bewijst D-065 zonder platformrijen te leveren).
4. Een kindrij met een andere `tenant_id` dan de oefening, een alternatief van een andere onderneming, een zelfverwijzing, een elfde alternatief en een elfde mediabestand worden geweigerd.
5. Gelijktijdig alternatieven toevoegen kan de grens van 10 niet omzeilen.
6. Een gearchiveerde oefening weigert wijzigingen aan kindrijen; terugzetten werkt.
7. De actieve naam is uniek per onderneming, hoofdletterongevoelig, en niet over ondernemingen heen; een gearchiveerde naam komt vrij.
8. Geen `DELETE` voor `livcoach_app` op `exercises`; `livcoach_platform`, `livcoach_worker` en `livcoach_readonly` hebben geen enkele grant op de vijf tabellen.
9. Een mediabestand met een ander purpose, een andere oefening of een ander `kind` wordt geweigerd.
10. `catalog.test.ts` blijft groen (RLS, FORCE, policy en `UNIQUE (tenant_id, id)` op alle vijf).
11. Migratietest: up, down en opnieuw up.

### 19.5 Media via Files

Nieuw bestandsdoel `exercise_media` in `FILE_PURPOSES` en `FILE_PURPOSE_POLICIES` van `@livcoach/domain` (eigenaarmodule `training`, `owner_ref` = oefening): afbeeldingen `image/png`, `image/jpeg`, `image/webp` tot 10 MiB; video `video/mp4` tot 100 MiB (D-140). Verder dezelfde keten als bij klantdocumenten (SECURITY_PRIVACY.md §4): registratie in `pending_upload`, ondertekende upload, de worker bepaalt het type uit de eerste bytes (voor MP4 de `ftyp`-box; dat is een uitbreiding van de detectie), scant met ClamAV, en pas na `clean` is het bestand `available`. Het bestand is **niet** bereikbaar via de algemene Files-endpoints (die zijn beperkt tot purpose `document`) en heeft geen `file_access_grants`; ophalen loopt via de Training-route `POST /training/exercises/:exerciseId/media/:mediaId/download-url` met recht `training.exercises.read`, een ondertekende URL van minuten en een auditregel. Een klant krijgt in P3.1 geen toegang; in P3.3 volgt een klantroute die alleen media van oefeningen in het eigen toegewezen schema levert. De oefeningbibliotheek van een onderneming bevat geen klantgegevens; mediabestanden mogen dus geen klantopnamen zijn (zie [SECURITY_PRIVACY.md](SECURITY_PRIVACY.md) §15).

## 20. Ontwerp (P3.2): trainingsschema's en templates

Status: ontwerp, nog niet gebouwd. De keuzes D-143 tot en met D-148 zijn vastgesteld door de opdrachtgever op 2026-12-11; waar dit ontwerp ervan afhangt, staat het nummer erbij. Vastgesteld en hier gevolgd: D-014 (schema en uitvoering zijn gescheiden structuren), D-016 en D-061 (platformrol zonder dossiergrants), D-063 en D-064 (samengestelde sleutels, UUIDv7), D-065 en D-137 (oefeningen binnen de eigen onderneming), D-142 (naamsnapshot in de schemaregels) en ontwikkelregel 7 (geen verlies van historie).

**Migraties (later, niet nu te schrijven; centraal en serieel, elk met `down.sql` en migratietest; pas na de migraties van P3.1).** `<tijdstempel>_workout_plans` (de zes tabellen, triggers, RLS en grants) en daarna apart `<tijdstempel>_workout_plans_permissions` (twee rechten, `create_system_roles` plus backfill, zoals `..080100`, `..140100` en de rechtenmigratie van P3.1). Rollback van de tabellenmigratie: `down.sql` verwijdert de zes tabellen in omgekeerde volgorde (sets, oefeningen, dagen, versies, schema's, templates) zonder `CASCADE`, zodat het dichtfaalt zodra een tabel van P3.3 (`assigned_workout_plans`, registraties) ernaar verwijst; na ingebruikname in productie geldt alleen vooruit repareren, omdat gepubliceerde schema's historie zijn. Rollback van de rechtenmigratie verwijdert de rechten uit `role_permissions` en `permissions` en zet `create_system_roles` terug.

**Eigenaar.** De module Training (module key `training`) is eigenaar van alle zes tabellen. Andere modules raken ze niet aan; P3.3 verwijst via samengestelde sleutels en leest via een publieke interface van Training. Er is geen koppeling met Files, CRM of Scheduling.

### 20.1 Overzicht en afwijkingen van het overzicht in §6

Alle zes zijn soort **Tenant** (geen gemengde tabellen: schema's en templates zijn werk van een onderneming, een platformsjabloon bestaat niet, D-137), UUIDv7 door de applicatie, `created_at` en `updated_at` (`timestamptz`), CHECK in plaats van enums, `UNIQUE (tenant_id, id)` op elke tabel (D-063). Het overzicht in §6 is het uitgangspunt; dit ontwerp wijkt daarvan op deze punten af (de afwijkingen staan bij het betrokken voorstel):

| Afwijking van §6 / de bron | Voorstel |
|---|---|
| `workout_plans` heeft geen `client_id`; de klant komt in de toewijzing | D-144 |
| `workout_plan_versions` hoort bij een schema **of** een template (`plan_id` of `template_id`); ook templates hebben versies | D-143 |
| `workout_exercises` en `workout_sets` bewaren ook `plan_version_id` (afgeleid, afgedwongen met een samengestelde FK) | zie 20.2 |
| `workout_exercises` bewaart `exercise_name` (naamsnapshot) | D-142 (vastgesteld) |
| `workout_sets.target_reps` wordt `target_reps_min` en `target_reps_max`; erbij `target_duration_seconds`, `target_rpe`; `target_weight` heet `target_weight_kg` | D-145 |

### 20.2 Tabellen

**`workout_templates`** en **`workout_plans`** hebben dezelfde kolommen; een template is een kopregel zonder klantverband (D-143).

| Kolom | Type | Regels |
|---|---|---|
| `id` | uuid | PK |
| `tenant_id` | uuid | verplicht; FK naar `tenants` |
| `name` | text | 1 tot 120 tekens na `btrim` |
| `name_normalized` | text | zoals bij `exercises`, door de trigger gezet; alleen voor sorteren en zoeken, **niet uniek** (D-148) |
| `description` | text, nullable | hoogstens 2000 tekens, platte tekst |
| `status` | text | `active` of `archived` (standaard `active`) |
| `archived_at` | timestamptz, nullable | gevuld precies als `status = 'archived'` (CHECK) |
| `current_version_id` | uuid, nullable | de nieuwste **gepubliceerde** versie; leeg zolang er niets is gepubliceerd. Samengestelde FK `(tenant_id, id, current_version_id)` naar `workout_plan_versions (tenant_id, plan_id, id)` (bij templates `(tenant_id, template_id, id)`), zodat de verwijzing alleen naar een versie van dit schema of deze template kan wijzen (`MATCH SIMPLE`: leeg wordt niet gecontroleerd, gewenst) |
| `created_by` | uuid | trainer of eigenaar; samengestelde FK `(tenant_id, created_by)` naar `users` |
| `created_at`, `updated_at` | timestamptz | |

Index: lijstindex `(tenant_id, status, name_normalized, id)` op beide.

**`workout_plan_versions`**: één rij per versie van een schema of template (naam uit de bron behouden).

| Kolom | Type | Regels |
|---|---|---|
| `id` | uuid | PK |
| `tenant_id` | uuid | verplicht |
| `plan_id` | uuid, nullable | samengestelde FK `(tenant_id, plan_id)` naar `workout_plans`, RESTRICT |
| `template_id` | uuid, nullable | samengestelde FK `(tenant_id, template_id)` naar `workout_templates`, RESTRICT; `CHECK (num_nonnulls(plan_id, template_id) = 1)` |
| `status` | text | `draft` of `published` (standaard `draft`; D-146) |
| `version_no` | integer, nullable | ≥ 1; **toegekend bij publicatie**, door de trigger; `CHECK ((status = 'published') = (version_no IS NOT NULL))` |
| `revision` | integer | ≥ 1, standaard 1; teller voor optimistische controle bij bewerken en publiceren (D-146); de applicatie verhoogt hem bij elke inhoudswijziging van het concept, de trigger eist dat hij per `UPDATE` met precies 1 stijgt |
| `change_note` | text, nullable | hoogstens 500 tekens: wat is er in deze versie gewijzigd (voor TR-04) |
| `copied_from_version_id` | uuid, nullable | herkomst bij een kopie (D-143); samengestelde FK `(tenant_id, copied_from_version_id)` naar `workout_plan_versions (tenant_id, id)`, RESTRICT; alleen informatief, geen levende koppeling |
| `created_by` | uuid | samengestelde FK naar `users` |
| `published_by`, `published_at` | uuid, timestamptz, nullable | gevuld precies bij `published` (CHECK); door de trigger gezet uit `app.actor_id` en `clock_timestamp()`, niet door de applicatie |
| `created_at`, `updated_at` | timestamptz | |

Constraints en indexen: `UNIQUE (tenant_id, id)`; `UNIQUE (tenant_id, plan_id, id)` en `UNIQUE (tenant_id, template_id, id)` (doel van de FK's hierboven en van P3.3); `UNIQUE (tenant_id, plan_id, version_no)` en `UNIQUE (tenant_id, template_id, version_no)` (een gewone unieke index laat meerdere lege waarden toe, dus concepten botsen niet); **één concept per schema of template**: partiële unieke indexen `(tenant_id, plan_id) WHERE status = 'draft' AND plan_id IS NOT NULL` en `(tenant_id, template_id) WHERE status = 'draft' AND template_id IS NOT NULL`; lijstindex `(tenant_id, plan_id, status, version_no DESC)` en dezelfde voor `template_id`.

**`workout_days`**: `id`, `tenant_id`, `plan_version_id`, `position` (integer 0 tot 13), `name` (text, 1 tot 80 tekens), `notes` (text, nullable, hoogstens 1000 tekens, platte tekst), tijdstempels. Samengestelde FK `(tenant_id, plan_version_id)` naar `workout_plan_versions`, `ON DELETE CASCADE` (de inhoud hoort bij de versie; verwijderen kan alleen bij een concept, zie 20.4). `UNIQUE (tenant_id, plan_version_id, position)`; `UNIQUE (tenant_id, plan_version_id, id)` (doel van de FK hieronder en van P3.3).

**`workout_exercises`**: `id`, `tenant_id`, `plan_version_id`, `workout_day_id`, `exercise_id`, `exercise_name` (text, 1 tot 120; naamsnapshot, 20.5), `position` (integer 0 tot 29), `notes` (text, nullable, hoogstens 1000 tekens), tijdstempels. Samengestelde FK `(tenant_id, plan_version_id, workout_day_id)` naar `workout_days (tenant_id, plan_version_id, id)`, CASCADE (zo kan een oefeningregel nooit bij een dag van een andere versie horen); samengestelde FK `(tenant_id, exercise_id)` naar `exercises (tenant_id, id)`, **RESTRICT** (§19.3). `UNIQUE (tenant_id, workout_day_id, position)`; `UNIQUE (tenant_id, plan_version_id, id)`; index `(tenant_id, exercise_id)` ("waar wordt deze oefening gebruikt"). Dezelfde oefening mag meerdere keren op een dag staan (bijvoorbeeld warming-up en hoofdset).

**`workout_sets`**: `id`, `tenant_id`, `plan_version_id`, `workout_exercise_id`, `position` (integer 0 tot 19), het voorschrift (D-145) en tijdstempels. Samengestelde FK `(tenant_id, plan_version_id, workout_exercise_id)` naar `workout_exercises (tenant_id, plan_version_id, id)`, CASCADE. `UNIQUE (tenant_id, workout_exercise_id, position)`.

| Voorschriftkolom | Type | Regels |
|---|---|---|
| `target_reps_min`, `target_reps_max` | integer, nullable | 1 tot 100; beide gevuld of beide leeg; `max ≥ min`; een vast aantal is `min = max` |
| `target_duration_seconds` | integer, nullable | 1 tot 7200; voor tijdgebonden oefeningen |
| `target_weight_kg` | numeric(6,2), nullable | 0 tot en met 999,99; alleen kilogrammen; leeg = eigen gewicht of vrij te kiezen |
| `target_rpe` | numeric(3,1), nullable | 1 tot en met 10 in stappen van 0,5 (CHECK) |
| `rest_seconds` | integer, nullable | 0 tot en met 3600; de rust na deze set |

`CHECK (num_nonnulls(target_reps_min, target_duration_seconds) = 1)`: een set schrijft herhalingen **of** tijd voor, nooit allebei en nooit geen van beide. Gewicht en RPE zijn bij beide soorten toegestaan.

**Grenzen per versie** (D-145): hoogstens 14 dagen, 30 oefeningregels per dag en 20 sets per oefeningregel. De triggers tellen onder een slot op de versierij (20.4), zodat gelijktijdige schrijvers de grens niet omzeilen; de API geeft dezelfde grenzen vooraf als `422 validation_failed`.

### 20.3 Levenscyclus, nummering en gelijktijdigheid

Naar het voorbeeld van de intakeformulieren (D-134): **concept → gepubliceerd → onveranderlijk** (D-146).

1. Een nieuw schema of template krijgt in dezelfde transactie een leeg concept. Een kopie (20.6) begint ook als concept.
2. Het concept is vrij te wijzigen (dagen, oefeningen, sets, `change_note`) en weg te gooien (verwijderen van de versierij, de inhoud verdwijnt mee).
3. **Publiceren** is één `UPDATE` die `status` van `draft` naar `published` zet. De trigger `workout_plan_versions_guard` doet daarbij, in deze volgorde: (a) slot nemen op de kopregel (`FOR UPDATE` op het schema of de template; dat serialiseert publiceren, archiveren en het aanmaken van een concept); (b) weigeren als de kopregel gearchiveerd is; (c) controleren dat de versie volledig is (minstens één dag, elke dag minstens één oefening, elke oefening minstens één set; anders weigeren); (d) controleren dat elke oefening nog `active` is (`FOR SHARE` op de oefeningrijen; anders weigeren, D-147); (e) elke oefeningregel "aanraken", zodat de naamsnapshot de naam **op het moment van publiceren** bevat (20.5); (f) `version_no` = hoogste bestaande nummer van deze kopregel plus 1 (onder het slot van (a); aaneengesloten, nooit hergebruikt), `published_at` en `published_by` zetten; (g) na afloop, in een AFTER-trigger, `current_version_id` van de kopregel naar deze versie zetten (en `updated_at`).
4. Wijzigen van iets dat gepubliceerd is = een nieuw concept aanmaken als kopie van de huidige gepubliceerde versie (`copied_from_version_id` wijst naar de bron). Eerdere versies blijven staan en zijn raadpleegbaar (TR-04).

**Gelijktijdigheid.** (1) Twee gelijktijdige publicaties van verschillende concepten kunnen er niet zijn (één concept per kopregel); twee gelijktijdige publicaties van **hetzelfde** concept: de tweede wacht op het slot van de eerste, ziet dan `published` en wijzigt niets (de API beantwoordt dat idempotent met 200 en de bestaande versie). (2) Het versienummer komt uit het slot op de kopregel; twee schema's hebben aparte sloten, dus publiceren van verschillende schema's blokkeert elkaar niet. (3) Twee gelijktijdige aanvragen voor een concept: de partiële unieke index geeft `23505`, door de API vertaald naar 409 `draft_exists`. (4) Elke wijziging van de inhoud van een concept neemt `FOR UPDATE` op de versierij (de kindtriggers, 20.4); publiceren en bewerken van hetzelfde concept serialiseren dus, en geen kindrij kan tijdens of na publicatie nog binnenkomen. (5) Twee trainers die hetzelfde concept bewerken: de revisieteller (D-146) maakt van het tweede opslaan een 409 `revision_conflict` in plaats van een stilzwijgende overschrijving. (6) Volgorde van sloten overal gelijk: kopregel, dan versie, dan oefening (`exercises`, `FOR SHARE`); een lus is daardoor uitgesloten. (7) Archiveren van een oefening gaat via `UPDATE` op de oefeningrij en wacht dus op een publicatie die de rij met `FOR SHARE` vasthoudt; daarna ziet de publicatie de oefening nog als actief en blijft consistent met het moment van publiceren.

### 20.4 Onveranderlijkheid en triggers

Bedrijfsregels staan in de database (zoals bij CRM, §16), als `SECURITY INVOKER` triggers, in dezelfde migratie als de tabel.

- `workout_templates_guard` en `workout_plans_guard` (BEFORE INSERT OR UPDATE OR DELETE): zetten `name_normalized`; `tenant_id`, `created_by` en `created_at` zijn onveranderlijk; `archived_at` volgt de status; `current_version_id` mag alleen veranderen naar een **gepubliceerde** versie van dezelfde kopregel met een hoger `version_no` dan de huidige (monotoon); DELETE alleen voor de eigenaarsrol (opruimen in tests en `down.sql`; geen API-pad, regel 7). Een gearchiveerde kopregel accepteert geen nieuw concept en geen publicatie, wel terugzetten.
- `workout_plan_versions_guard` (BEFORE INSERT OR UPDATE OR DELETE): INSERT alleen als `draft` zonder `version_no` en zonder publicatiegegevens, met `revision = 1`, met een actieve kopregel (die met `FOR SHARE` wordt vastgehouden, zodat gelijktijdig archiveren wacht) en, bij `copied_from_version_id`, een **gepubliceerde** bron. UPDATE: een gepubliceerde versie is **volledig onveranderlijk** (geen kolom, ook `updated_at` niet; voor welke rol ook, de tabeleigenaar inbegrepen); een concept mag alleen `change_note`, `revision` (+1 per update) en de publicatie (3 in 20.3) wijzigen; `plan_id`, `template_id`, `copied_from_version_id`, `created_by` en `created_at` zijn altijd onveranderlijk. DELETE: een gepubliceerde versie is nooit te verwijderen door `livcoach_app`; een concept wel; de tabeleigenaar kan alles verwijderen (zelfde afweging als hierboven; de FK's van P3.3 maken een gebruikte versie in de praktijk onverwijderbaar).
- `workout_days_guard`, `workout_exercises_guard`, `workout_sets_guard` (BEFORE INSERT OR UPDATE OR DELETE): nemen `FOR UPDATE` op de versierij en weigeren **elke** wijziging, toevoeging of verwijdering zodra die versie `published` is (voor INSERT, UPDATE en DELETE; de tabeleigenaar valt hier ook onder, behalve bij DELETE zoals hierboven). Daarnaast: `tenant_id`, `plan_version_id`, de ouderverwijzing (`workout_day_id`, `workout_exercise_id`) en `created_at` zijn onveranderlijk; de aantallen uit 20.2 worden geteld; een oefeningregel zet `exercise_name` (20.5).
- **Geen `TRUNCATE`** op de zes tabellen: een statement-trigger weigert het, ook voor de tabeleigenaar (zoals bij `audit_logs`). `DROP` blijft voorbehouden aan migraties.
- Foutmeldingen dragen een vaste code in de melding (bijvoorbeeld `workout_version_published`, `workout_version_incomplete`, `workout_exercise_archived`, `workout_limit_exceeded`) die de API naar de foutcodes van [SAAS_ARCHITECTURE.md](SAAS_ARCHITECTURE.md) vertaalt; zo leidt niets tot een 500.

### 20.5 Verwijzing naar oefeningen en naamsnapshot (D-142)

`workout_exercises.exercise_id` verwijst met de samengestelde FK `(tenant_id, exercise_id)` naar `exercises (tenant_id, id)`, RESTRICT: een oefening met schemaregels is nooit fysiek te verwijderen (ze wordt in P3.1 al niet verwijderd; dit is de reden achter §19.3). Omdat `tenant_id` van de regel altijd gevuld is, wijst de FK nooit naar een platformrij (`tenant_id` leeg): een platformoefening (later, D-065, D-137) moet eerst als eigen kopie worden overgenomen, zodat de historie niet afhangt van een rij die de onderneming niet beheert. Een oefening van een andere onderneming is onmogelijk.

**Naamsnapshot.** `exercise_name` wordt **uitsluitend door `workout_exercises_guard`** gezet: bij elke INSERT en bij elke UPDATE leest de trigger de naam van de oefening (`FOR SHARE`) en overschrijft wat de applicatie meestuurt (een client kan de snapshot dus niet vervalsen). Bij publiceren raakt de versietrigger alle regels aan (stap (e) in 20.3), zodat een gepubliceerde regel de naam bevat zoals die was op het moment van publiceren, en daarna nooit meer verandert (20.4). Een latere naamswijziging van de oefening raakt dus geen gepubliceerde versie; een nieuw concept (kopie) leest de naam opnieuw. De naam van de oefening zoals die nu is, ziet de API als `currentName`.

**Gearchiveerde oefening (D-147).** De database eist `active` op één plek: bij **publiceren** (stap (d)); de API weigert bovendien het nieuw toevoegen van een gearchiveerde oefening aan een concept (409 `exercise_archived`). Bestaande regels in een concept of kopie mogen blijven staan en zijn in de API gemarkeerd. Zo blijft een kopie met één verouderde oefening bewerkbaar, en bevat een gepubliceerde versie alleen oefeningen die op dat moment actief waren. Een oefening die archiveren moet, wordt niet geblokkeerd door schemaregels: archiveren is omkeerbaar en raakt gepubliceerde versies niet.

### 20.6 Kopiëren

Kopiëren gebeurt in de applicatie in **één transactie** en is een echte kopie met nieuwe id's (D-143, bron: "er blijft geen levende koppeling"):

- *Template naar schema* (`copy-to-plan`): maakt een nieuw schema met een concept dat de inhoud van de **huidige gepubliceerde versie** van de template bevat; `copied_from_version_id` bewaart die versie. Geen gepubliceerde versie: 409 `no_published_version`.
- *Schema naar template* ("opslaan als template", TR-01): idem in omgekeerde richting, vanuit een gepubliceerde versie van het schema (standaard de huidige, of een gekozen).
- *Nieuw concept uit de huidige versie* (wijzigen, 20.3): idem binnen dezelfde kopregel.

De kopie neemt dagen, oefeningen, sets en notities over, niet de naamsnapshot (die wordt door de trigger opnieuw gezet). Wijzigen van de bron na het kopiëren verandert de kopie niet, en andersom. Een bron die gepubliceerd is, kan niet meer veranderen, dus de kopie is reproduceerbaar. Er is geen recursie en geen "synchroniseren met template".

### 20.7 Historie en archiveren

Geen fysieke verwijdering via de applicatie: `livcoach_app` heeft geen `DELETE`-grant op `workout_templates` en `workout_plans`; archiveren via `status` en `archived_at`, terugzetten kan (D-148). Gepubliceerde versies en hun inhoud zijn onveranderlijk en blijven bewaard zolang de onderneming bestaat (regel 7); alleen concepten zijn weg te gooien, omdat een concept nog geen historie is. Een gearchiveerd schema of template is alleen-lezen (ook het concept) en komt niet in standaardlijsten; het niet meer toewijzen van een gearchiveerd schema (P3.3) laat bestaande toewijzingen ongemoeid. D-014 en de verplichte acceptatietest "wijzigingen aan toekomstige schema's wijzigen geen historische trainingen" zijn in P3.2 aantoonbaar op de manier waarop historie ontstaat: een nieuwe publicatie voegt rijen toe en wijzigt geen bestaande versie (test 6 in 20.9); in P3.3 verwijst een toewijzing en een registratie naar die onveranderlijke versie.

### 20.8 RLS en grants

Alle zes: `ENABLE` en `FORCE ROW LEVEL SECURITY` in dezelfde migratie als de tabel (regel 4), policy `tenant_isolation` (`FOR ALL TO livcoach_app`, `tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid` in USING en WITH CHECK). Geen gemengde tabellen, dus geen aparte policies per werkwoord. De platformrol, `livcoach_worker` en `livcoach_readonly` hebben **geen enkele grant en geen policy** (D-016, D-061, D-111). Expliciet per tabel per rol in de migratie; geen `DEFAULT PRIVILEGES`.

| Tabel | `livcoach_app` | `livcoach_platform` | `livcoach_worker` | `livcoach_readonly` |
|---|---|---|---|---|
| `workout_templates` | `SELECT, INSERT`; `UPDATE (name, name_normalized, description, status, archived_at, current_version_id, updated_at)`; geen `DELETE` | geen | geen | geen |
| `workout_plans` | idem | geen | geen | geen |
| `workout_plan_versions` | `SELECT, INSERT, DELETE` (alleen concepten, door de trigger); `UPDATE (status, revision, change_note, updated_at)` | geen | geen | geen |
| `workout_days` | `SELECT, INSERT, DELETE`; `UPDATE (position, name, notes, updated_at)` | geen | geen | geen |
| `workout_exercises` | `SELECT, INSERT, DELETE`; `UPDATE (exercise_id, position, notes, updated_at)` | geen | geen | geen |
| `workout_sets` | `SELECT, INSERT, DELETE`; `UPDATE (position, target_reps_min, target_reps_max, target_duration_seconds, target_weight_kg, target_rpe, rest_seconds, updated_at)` | geen | geen | geen |

`version_no`, `published_at`, `published_by` en `exercise_name` staan bewust niet in de `UPDATE`-grants: ze worden door triggers gezet. (Bij `INSERT` mag de applicatie een kolom wel noemen; de trigger overschrijft `exercise_name` en weigert een gevulde `version_no`.) De trigger die `current_version_id` bijwerkt draait als `SECURITY INVOKER` en gebruikt daarom de kolomgrant op de kopregel. De platformrol krijgt niets omdat de Control Plane geen schema's beheert (D-061); `livcoach_worker` heeft geen taak met deze tabellen in P3.2 (er zijn geen domeinevents en geen bestanden). De tenantisolatieset (XM-01 tot en met XM-04) en `catalog.test.ts` worden met de zes tabellen uitgebreid.

### 20.9 Aansluiting op P3.3

P3.3 (niet uitgewerkt) bouwt hierop zonder de tabellen van P3.2 te wijzigen:

- `assigned_workout_plans` verwijst met een samengestelde FK `(tenant_id, plan_id, plan_version_id)` naar `workout_plan_versions (tenant_id, plan_id, id)`; omdat `plan_id` daar verplicht is, kan een versie van een template niet worden toegewezen. Een trigger in P3.3 eist `status = 'published'` en een actief schema. Een concept heeft geen `version_no` en is daardoor nooit "de" versie van een toewijzing.
- Registraties (`workout_sessions`, `workout_set_logs`) verwijzen naar dezelfde onveranderlijke versie en kunnen met `UNIQUE (tenant_id, plan_version_id, id)` op dagen en oefeningregels afdwingen dat een dag of oefening bij die versie hoort. Het voorschrift van een registratie is daarmee altijd te herleiden tot de rijen waarop het was gebaseerd (TR-03).
- Lezen door P3.3 en door de klantroutes loopt via een publieke interface van Training (zoals `ClientDirectory` bij CRM), niet via de tabellen. De naam van het schema op de toewijzing legt P3.3 zelf vast als momentopname (zoals `client_packages`).
- Of een toewijzing na een nieuwe publicatie automatisch of handmatig naar de nieuwe versie gaat, is een vraag voor het ontwerp van P3.3; in P3.2 verandert een nieuwe publicatie niets aan bestaande toewijzingen (ze bestaan nog niet).
- Persoonsgegevens: zie [SECURITY_PRIVACY.md](SECURITY_PRIVACY.md) §16; export en wissen per klant horen bij P3.3 (D-124).

**Tests (`database/tests/db/workout-plans.test.ts`, als `livcoach_app` tegen een echte PostgreSQL).**

1. Onderneming A ziet geen rij van B in alle zes tabellen; zonder tenantcontext nul rijen; INSERT met `tenant_id` van B of een lege `tenant_id` wordt geweigerd.
2. Een oefeningregel met een oefening van een andere onderneming, met een platformrij (aangemaakt met de eigenaarsrol) of met een niet-bestaande oefening wordt geweigerd; een dag, oefeningregel of set met een `plan_version_id` van een andere versie wordt geweigerd (samengestelde FK's).
3. Een gepubliceerde versie weigert elke `UPDATE` en elke INSERT, UPDATE en DELETE op haar dagen, oefeningregels en sets, ook voor de tabeleigenaar (UPDATE/INSERT); `livcoach_app` kan een gepubliceerde versie niet verwijderen; `TRUNCATE` is geweigerd.
4. Publiceren: kent `version_no` 1, 2, 3 toe (aaneengesloten, ook na het weggooien van een concept), zet `published_at` en `published_by`, zet `current_version_id`; een tweede concept naast een bestaand concept wordt geweigerd; `current_version_id` kan niet naar een concept, een andere kopregel of een lagere versie wijzen.
5. Publiceren weigert een lege versie, een dag zonder oefeningen, een oefening zonder sets, een gearchiveerde oefening en een gearchiveerde kopregel; de naamsnapshot staat op de naam van het moment van publiceren; hernoemen van de oefening daarna wijzigt de gepubliceerde regel niet, een nieuw concept (kopie) krijgt de nieuwe naam.
6. **Historie (verplichte acceptatietest):** een inhoudshash (alle dagen, regels en sets, in volgorde) van versie 1 is vóór en na het publiceren van versie 2 en 3 en na het archiveren van het schema gelijk; een oefening met schemaregels is niet te verwijderen (RESTRICT) en na archiveren staat de regel nog in versie 1.
7. Voorschrift: een set met herhalingen én tijd, met geen van beide, met `max < min`, met RPE 10,3, met een negatief gewicht of rust buiten het bereik wordt geweigerd; grenzen van 14 dagen, 30 oefeningen en 20 sets; de grenzen zijn ook gelijktijdig niet te omzeilen.
8. Gelijktijdig (twee verbindingen): twee keer hetzelfde concept publiceren geeft één versie; gelijktijdig een concept aanmaken geeft één concept (23505); gelijktijdig publiceren en een regel toevoegen laat de regel nooit in de gepubliceerde versie komen; gelijktijdig publiceren en de oefening archiveren is consistent; het versienummer blijft aaneengesloten over opeenvolgende rondes van "concept maken, gelijktijdig publiceren"; publiceren van twee verschillende schema's blokkeert elkaar niet.
9. Geen `DELETE` voor `livcoach_app` op `workout_templates` en `workout_plans`; `livcoach_platform`, `livcoach_worker` en `livcoach_readonly` hebben geen enkele grant op de zes tabellen; een `UPDATE` op `version_no`, `published_at` of `exercise_name` wordt geweigerd (grant).
10. Kopiëren (via de service, in de integratietest): de kopie heeft nieuwe id's en identieke inhoud, `copied_from_version_id` wijst naar een gepubliceerde bron; een concept als bron wordt geweigerd; wijzigen van de bron raakt de kopie niet en omgekeerd.
11. `catalog.test.ts` blijft groen (RLS, FORCE, policy en `UNIQUE (tenant_id, id)` op alle zes).
12. Migratietest: up, down en opnieuw up; `down.sql` faalt dicht als er (in de P3.3-migratietest) verwijzingen zijn.
