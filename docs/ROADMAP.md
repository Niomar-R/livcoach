# Roadmap LivCoach

Dit document zet de ontwikkelroadmap van LivCoach (werknaam) om in fases P0 tot en met P9, met per fase het doel, de concrete ontwikkeltaken als afvinkbare lijst, de afhankelijkheden, de oplevering, het criterium "gereed wanneer" en de verplichte acceptatietests uit hoofdstuk 7.1 van het productfundament. Het bevat ook de besloten volgorde van facturatie en communicatie (D-075), het overzicht van open beslissingen met de uiterste fase van vaststelling, en de uitgestelde en uitgesloten functionaliteit. Het document bevat bewust geen tijdsinschattingen of datums. Beslissingen worden vastgelegd in [DECISIONS.md](DECISIONS.md); ontwerpdetails staan in de andere documenten in `docs/`.

Conventie: de fases, opleveringen en "gereed wanneer"-criteria komen uit het fundament (hoofdstuk 7 en 7.1) en zijn vastgesteld. De uitsplitsing in taken is afgeleid van het fundament en het goedgekeurde P0-plan; waar een taak of toewijzing een **voorstel** is, staat dat vermeld. Taken zijn niet afgevinkt: niets in deze roadmap is uitgevoerd tenzij een fase dat aangeeft.

## 1. Spelregels voor alle fases

De tien ontwikkelregels uit hoofdstuk 9.1 van het fundament gelden voor elke fase en elke taak. In het bijzonder:

- Geen wijzigingen aan de architectuur zonder documentatie (regel 1). Geen code voor modules die niet in de goedgekeurde roadmap staan (regel 2).
- Geen productieacties of commits zonder opdracht (regel 3).
- Geen tenantgebonden tabellen zonder tenantisolatie (regel 4): elke nieuwe tenanttabel krijgt in dezelfde migratie een `tenant_id`, RLS en tenantisolatietests.
- Geen businesslogica of financiële berekeningen uitsluitend in de frontend (regel 5 en 6).
- Geen verlies van historische trainings- of voedingsgegevens (regel 7).
- Geen externe integratie zonder adapter en foutafhandeling (regel 8). Geen migratie zonder migratietest en rollbackstrategie (regel 9). Elke module is zelfstandig testbaar (regel 10).

Een fase is pas gereed als aan het criterium "gereed wanneer" is voldaan, de verplichte acceptatietests slagen, de CI groen is en de documentatie overeenkomt met de gebouwde situatie. De tenantisolatietests zijn een blijvende regressiebasis: vanaf P1 draaien ze bij elke fase mee en worden ze uitgebreid voor elke nieuwe tenantgebonden tabel en elk nieuw endpoint.

## 2. Overzicht en afhankelijkheden

| Fase | Naam | Concrete oplevering | Gereed wanneer | Hangt af van |
|---|---|---|---|---|
| P0 | Projectfundament | Repository, documentatie, CI/CD | Basis reproduceerbaar | Niets |
| P1 | SaaS en identity | SaaS Control Plane | Twee tenants volledig geïsoleerd | P0 |
| P2 | Klantenbeheer | CRM | Complete klantregistratie | P1 |
| P3 | Trainingsmodule | Training | Volledige training kan worden geregistreerd | P1, P2 |
| P4 | Voedingsmodule | Voeding | Trainer kan goedgekeurde voedingsschema's bouwen | P1, P2; besluit over voedingsbron |
| P5 | Voortgang | Voortgang | Historische resultaten inzichtelijk | P2 (en P3 voor trainingsresultaten) |
| P6 | Mobiele app | Mobiel | Klant kan zelfstandig programma volgen | P1 t/m P5 |
| P7 | Facturatie | Finance | Facturen correct aanmaken en beheren | P1, P2 (D-075, zie 4) |
| P8 | Communicatie | Communicatie | Betrouwbare berichten en meldingen | P1, P2, P6 |
| P9 | Integraties en productie | Integraties | Synchronisatie en productieherstel bewezen | P1 t/m P8 |

De afhankelijkheden zijn technisch afgeleid uit de modulestructuur (zie [SAAS_ARCHITECTURE.md](SAAS_ARCHITECTURE.md)): alle domeinmodules hangen af van Identity, Tenants, Access Control, Subscriptions en Files, en van CRM voor de klantverwijzing (`client_id`). Finance heeft daarbovenop geen afhankelijkheid van Training, Nutrition, Progress of Communication; dat is de reden voor de volgorde in paragraaf 4. Het fundament plaatst Communicatie op P7 en Facturatie op P8; D-075 wisselt die twee om. De fases worden na elkaar uitgevoerd.

Algemene doorlopende voorwaarden (voorstel):

- Elke fase eindigt met bijgewerkte documentatie en een bijgewerkt register in [DECISIONS.md](DECISIONS.md).
- Een besluit dat een fase blokkeert, moet vóór de start van die fase zijn genomen (zie paragraaf 5).

## 3. Fases

### P0 – Projectfundament

**Doel.** De basis vastleggen voordat implementatie start: productdocumentatie, technische keuzes, repository, ontwikkelomgeving en CI. Er wordt geen applicatiefunctionaliteit gebouwd.

**Taken.** Het P0-plan splitst in drie delen.

*Deel A – Documentatie (`docs/`):*

- [x] `DECISIONS.md`: alle beslissingen uit hoofdstuk 1 en 3, open punten uit hoofdstuk 10 met fase en eigenaar.
- [x] `PRODUCT_VISION.md`: doel, doelgroepen, SaaS-model, uitgangspunten, wat bewust niet.
- [x] `FUNCTIONAL_DESIGN.md`: modules, workflows, schermen, acceptatiecriteria per module.
- [x] [SAAS_ARCHITECTURE.md](SAAS_ARCHITECTURE.md): drie apps, backend, modulaire monoliet, events, API-conventies.
- [x] `DATABASE_DESIGN.md`: alle tabellen uit hoofdstuk 4, relaties, constraints, tenantisolatie en RLS-aanpak.
- [x] `IDENTITY_ACCESS.md`: tenant-scoped accounts, tenantkeuze bij login, sessies, RBAC, module-entitlements, platformbeheerders.
- [x] [NUTRITION_ENGINE.md](NUTRITION_ENGINE.md): drie datalagen, berekening, tolerantieformule, goedkeuring, versiebeheer.
- [x] `FINANCE_ARCHITECTURE.md`: eigen facturatie, onveranderlijkheid, nummering, creditnota's, Moneybird-adapter.
- [x] `INFRASTRUCTURE.md`: Talos, namespaces, netwerkbeveiliging, backups, RPO en RTO, GitOps en ontwerp van de deploymentrepository.
- [x] `SECURITY_PRIVACY.md`: AVG, auditspoor, bestanden, export en verwijdering.
- [x] `MOBILE_APP.md`: gedeelde native apps (D-080), tabs, tenantkeuze, branding.
- [x] `DESIGN_SYSTEM.md`: platformmerk en tenantbranding via tokens.
- [x] `ROADMAP.md` (dit document).
- [x] `CLAUDE.md` in de repository-root met de tien ontwikkelregels, de lijst kritieke onderdelen en verwijzingen naar de documenten.
- [x] Open ontwerpgaten uit het plan expliciet opgelost of als open beslissing geregistreerd (tenantkeuze, platformbeheerders, RLS met Prisma, globale tabellen, gezondheidsgegevens, factuurnummering, volgorde, object storage).

*Deel B – Monorepo-skelet:*

- [x] Structuur volgens hoofdstuk 5.5: `apps/{admin,web,api,ios,android}` (D-080; eerder `apps/mobile`), `packages/{shared-types,api-client,domain,design-system}`, `services/workers`, `infrastructure/{docker,kubernetes,helm,monitoring}`, `database/{migrations,seeds}`, `docs`, `tests`.
- [x] Tooling: pnpm workspaces en Turborepo, actuele Node LTS (`.nvmrc`, `engines`), TypeScript strict met gedeelde `tsconfig.base.json`, ESLint flat config, Prettier, Vitest, `.editorconfig`, `.gitignore`, `.env.example`.
- [x] `apps/api`: NestJS-bootstrap met alleen `GET /health`, OpenAPI-setup, globale validatie en foutformaat; geen domeinmodules.
- [x] `apps/web` en `apps/admin`: kale Next.js-applicatie met één lege pagina.
- [x] `services/workers`: BullMQ-bootstrap zonder jobs.
- [x] `apps/ios` en `apps/android`: alleen een README-placeholder per map (D-080); de eerdere `apps/mobile` met `package.json` vervalt. De native projecten volgen in P6.
- [x] `packages/*`: lege pakketten met build- en testscript.
- [x] `database/`: Prisma-configuratie zonder modellen; README met migratieregels (regel 9).
- [x] `infrastructure/docker`: `docker-compose.yml` voor lokaal gebruik (PostgreSQL, Redis, S3-compatible opslag) en Dockerfiles voor api, web, admin en workers.
- [x] `infrastructure/{kubernetes,helm,monitoring}`: alleen README met verwijzing naar `INFRASTRUCTURE.md`.

*Deel C – CI:*

- [x] `.github/workflows/ci.yml`: install met cache, lint, typecheck, test en build op pull request en op push naar `main`. Geen image-publicatie en geen deploystap in P0; GitHub-hosted runners.

**Afhankelijkheden.** Geen. P0 gaat vooraf aan alle andere fases ("eerst uitvoeren").

**Oplevering.** Repository, documentatie, CI/CD-basis; geen applicatiefunctionaliteit.

**Gereed wanneer.** Basis reproduceerbaar. Concreet volgens het P0-plan:

- [x] `pnpm install`, `pnpm lint`, `pnpm typecheck`, `pnpm test` en `pnpm build` slagen vanaf een schone checkout.
- [x] `docker compose up` start PostgreSQL, Redis en opslag; `apps/api` start en `GET /health` geeft 200.
- [ ] De CI-workflow is lokaal op syntaxis gecontroleerd (gedaan); de eerste echte run volgt na een push door de gebruiker.
- [x] Dekking: elke tabel uit hoofdstuk 4 staat in `DATABASE_DESIGN.md`, elke beslissing uit hoofdstuk 1 en elk open punt uit hoofdstuk 10 in [DECISIONS.md](DECISIONS.md), elke acceptatietest uit 7.1 in dit document.
- [x] Interne links tussen de documenten kloppen.

**Acceptatietests (7.1).** Geen verplichte functionele tests. Wel de reproduceerbaarheidscontrole hierboven.

**Buiten P0.** Tenants, authenticatie, Prisma-modellen, schermen, migraties met tabellen, deploymentmanifesten, commits en pushes.

### P1 – SaaS en identity

**Doel.** Het platform dat meerdere ondernemingen volledig geïsoleerd bedient: tenants, afzonderlijke accounts, rollen, rechten, modules en abonnementen, met de SaaS Control Plane als eerste opgeleverde applicatie.

**Taken (voorstel op basis van fundament 3.2, 4.1 en het P0-plan).**

- [x] Besluit object storage vastgesteld: SeaweedFS (D-105), lokaal in `docker-compose` beschikbaar.
- [x] Databasefundament: Prisma, niet-eigenaar applicatierol, `SET LOCAL`-tenantcontext per transactie, RLS-policies als ruwe SQL-migraties, werking met connection pooling in transaction mode (zie `DATABASE_DESIGN.md`). *Stand P1.1:* rollen, Prisma Migrate met `down.sql`, `withTenant`, RLS en de module Tenants (`tenants`, `tenant_settings`, `tenant_branding`) zijn gebouwd en getest op echte PostgreSQL; nog open: werking achter een echte pooler in transaction mode aantonen. *P1.4:* werking achter PgBouncer in transaction mode aangetoond (isolatie-, context-, API- en workertests direct én via de pooler in CI; `pooler.test.ts`); vereiste instellingen en regels in [INFRASTRUCTURE.md](INFRASTRUCTURE.md) §6.1.
- [x] Tabellen uit 4.1: `tenants`, `users`, `roles`, `permissions`, `user_roles`, `subscriptions`, `subscription_plans`, `module_entitlements`, `tenant_settings`, `tenant_branding`; met uniciteit op `tenant_id` en genormaliseerd e-mailadres. *Stand P1.2:* `users`, `roles`, `user_roles` (uniciteit op `tenant_id` + genormaliseerd e-mailadres), `tenant_invitations`, `outbox_events` gebouwd; `permissions`, `role_permissions`, `subscriptions`, `subscription_plans` en `module_entitlements` volgen (P1.3 en verder). *P1.3:* `permissions`, `role_permissions`, `subscription_plans`, `subscriptions` en `module_entitlements` zijn gebouwd; alle tabellen uit 4.1 bestaan.
- [x] Platformbeheerders met eigen tabel en eigen sessies, zonder leesrecht op klantdossiers. *P1.2:* `platform_admins` en `platform_admin_sessions`, login met verplichte TOTP, kortere levensduren, aanmaken via CLI; de rol `livcoach_platform` heeft alleen de beheertabellen (getest).
- [x] Authenticatie: wachtwoordhash, inloggen, sessies (`user_sessions`), wachtwoordherstel (`password_reset_tokens`), uitnodigingen, rate limiting op authenticatie. *P1.2:* bearer-tokens; de cookie- en CSRF-modus voor web volgt in P1.4; de mail loopt via outbox en SMTP-adapter; een HTTP-endpoint om uit te nodigen volgt met RBAC (P1.3).
- [x] Tenantkeuze bij login: mechanisme (voorstel: uitnodigingslink als hoofdroute, ondernemingscode als terugval) uitgewerkt en vastgelegd. *P1.2:* `tenant-lookup` (slug of code), uitnodigingslink met opzoeken vóór login; de app-kant volgt in P6.
- [x] RBAC met tenantpolicies, server-side autorisatie per endpoint, module-entitlement-guard per endpoint (zie [SAAS_ARCHITECTURE.md](SAAS_ARCHITECTURE.md)). *P1.3:* declaratieve guards (module, recht), fail closed, routetest.
- [x] Module Audit (D-124) met `audit_logs` en `security_events` voor beheeracties. *Stand P1.2:* tabellen (append-only) en interface gebouwd; alle gebeurtenissen van Identity worden vastgelegd; beheeracties in de Control Plane en rollenwijzigingen volgen. *P1.3 en P1.4:* beheeracties in de Control Plane, rollenwijzigingen, kleurwijzigingen en `csrf_rejected` worden vastgelegd; de Control Plane toont audit- en beveiligingslog.
- [x] Gedeelde backendbasis: tenanttransactie-wrapper, request-context, foutformaat, paginering, Idempotency-Key-mechanisme, outbox en worker-bootstrap. *Stand P1.2:* wrapper (P1.1), request-context (guard + `@CurrentAuth`), foutformaat met `code`, outbox met relay en mailworker gebouwd; paginering en Idempotency-Key volgen. *P1.3:* paginering en Idempotency-Key gebouwd.
- [x] Control Plane (`apps/admin`): dashboard (basis), ondernemingen aanmaken, activeren, blokkeren, accounts, abonnementen, modules, audit. Monitoring en facturatie aan SaaS-klanten volgen later (zie P7 en P9). *P1.4:* dashboard (aantallen per status), ondernemingen (lijst, aanmaken, detail met status, abonnement, modules, huisstijl, accounts), abonnementsplannen, audit- en beveiligingslog, inloggen met TOTP via cookies en CSRF ([IDENTITY_ACCESS.md](IDENTITY_ACCESS.md) §14); Playwright-rooktest in CI. Niet geautomatiseerd: toegankelijkheid met een schermlezer, visuele controle op andere browsers dan Chromium.
- [ ] Eerste tenant: Coaching by Gerr als eerste implementatie van het generieke platform, zonder maatwerk. *P1.4:* bewust nog niet aangemaakt (alleen in een echte omgeving, op verzoek van de opdrachtgever). De procedure staat hieronder; lokaal kan `pnpm --filter @livcoach/api dev:seed` een voorbeeldonderneming met placeholderwaarden aanmaken (alleen dev, geen huisstijl van Gerr).
- [x] Tenantbranding: primaire kleur instellen in de Control Plane en afgeleide tokens via de API leveren (D-116, D-119, D-126). Logo volgt in P2. *P1.4:* `GET /tenant/branding`, `PUT /platform/tenants/:id/branding`, afleiding in `packages/design-system` ([DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) §10).
- [x] Tenantisolatietests en catalogustest (RLS aanwezig op elke tenanttabel) in CI. *Stand P1.2:* catalogustest (ook voor tabellen zonder `tenant_id`), isolatie-, audit-, outbox-, API- en workertests en de migratietest voor alle migraties draaien in CI (job `database`, met Redis); uitbreiden voor elke nieuwe tenanttabel en elk endpoint. *P1.4:* de suite draait ook achter PgBouncer.

**Afhankelijkheden.** P0. Het logo is uitgesteld naar P2, samen met Files (D-116); P1 heeft geen bestandsopslag nodig.

**Oplevering.** SaaS Control Plane: ondernemingsbeheer, accounts, rollen, modules, abonnementen; werkende afzonderlijke accounts per onderneming.

**Gereed wanneer.** Twee tenants volledig geïsoleerd. *Stand na P1.4:* aangetoond voor alle bestaande tenanttabellen, voor de API (gemanipuleerde identifiers, rechten, entitlements, cookies) en achter een pooler in transaction mode, op twee ondernemingen in één database. Volledig, in de zin van de acceptatietests hieronder, is het pas met klanten en bestanden in P2; daarom is deze fase technisch afgerond maar het onderdeel "klanten en bestanden" nog niet.

**Procedure: eerste onderneming (Coaching by Gerr) aanmaken.** Nooit met het dev-seedscript. (1) Zorg dat er een platformbeheerder is: `PLATFORM_ADMIN_PASSWORD=... pnpm --filter @livcoach/api platform-admin:create <e-mailadres>` (het TOTP-geheim wordt één keer getoond). (2) Log in op de Control Plane. (3) Maak onder Abonnementsplannen het plan aan dat de opdrachtgever kiest (prijzen zijn nog niet vastgesteld, D-108). (4) Ondernemingen, Onderneming aanmaken: naam, slug (voorstel `gerr`), ondernemingscode, primaire kleur zoals de opdrachtgever die aanlevert (de Control Plane toont het voorbeeld en weigert een kleur met te weinig contrast), plan en het e-mailadres van de eigenaar. (5) De eigenaar ontvangt de uitnodiging en stelt een wachtwoord in. Geen maatwerk: alles loopt via dezelfde generieke instellingen.

**Verplichte acceptatietests (7.1) – Tenantisolatie.**

- [ ] Gebruiker A kan geen klant van B opvragen. (Klantgegevens ontstaan in P2; in P1 getest op de beschikbare tenantgebonden tabellen en met een testtabel of -endpoint; volledig op klanten in P2.)
- [ ] Gebruiker A kan geen bestanden van B openen. (Zodra Files bestaat; zie afhankelijkheid hierboven.)
- [ ] API-aanroepen met gemanipuleerde identifiers geven geen toegang. *P1.2:* getest voor `tenantId` in body en query, een sessie-id van een andere onderneming en een gemanipuleerd token; volledig op klanten in P2.
- [x] Database-RLS voorkomt ongeautoriseerde toegang.

De volledige set is bindend vanaf het moment dat de betreffende resource bestaat. Dat de klant- en bestandstests deels pas in P2 volledig kunnen draaien, is een gevolg van de fasevolgorde in het fundament en een uitgangspunt van deze roadmap (zie Open punten).

### P2 – Klantenbeheer

**Doel.** Klantdossiers als centraal anker waar training, voeding, voortgang, communicatie en facturatie naar verwijzen.

**Taken (voorstel).**

- [x] *P2.2 (pakketten volgen in P2.3):* Tabellen uit 4.2: `clients`, `client_profiles`, `client_goals`, `client_intakes`, `intake_answers`, `client_notes`, `client_documents`, `client_preferences`, `client_consents`, `client_status_history`.
- [x] *P2.2:* Intakeformulieren en antwoorden; doelstellingen; coachnotities (alleen voor de trainer zichtbaar).
- [x] Files-module: `file_assets`, `file_access_grants`; privé object storage, ondertekende URL's, autorisatiecontrole per bestand. *P2.1:* virusscan met ClamAV (D-132), typecontrole op magic bytes, nooit fail-open; zie [SECURITY_PRIVACY.md](SECURITY_PRIVACY.md) §4.1. Nog niet: opruimjob voor onvoltooide uploads en vastgelopen scans, versiebeheer en SSE op de opslag (productie).
- [x] Logo-upload voor tenantbranding, op de Files-module (D-116). *P2.1:* Control Plane, PNG/JPEG/WebP (geen SVG, D-133), levering via de API voor en na aanmelding ([DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) §11).
- [x] *P2.2:* Klantaccount koppelen aan het klantdossier (uitnodiging van de klant door de trainer; klanten sluiten niet zelfstandig een pakket af en boeken niet zelfstandig).
- [x] *P2.3:* Pakketten (D-117): tabellen `coaching_packages` en `client_packages`; de trainer definieert pakketten (naam, prijs, looptijd, omschrijving) en koppelt ze aan klanten, met een momentopname van de prijs (D-135). De klant sluit nooit zelf een pakket af en ziet de eigen pakketten alleen-lezen. Factureren op basis van een pakket volgt in P7.
- [x] *P2.3:* Planning en afspraken (D-114): tabel `appointments` (module Scheduling); alleen de trainer maakt en wijzigt afspraken, de klant ziet ze alleen-lezen. Geen openbare boekingsagenda. Herinneringen via push (`appointment_reminders`) volgen met communicatie in P8.
- [x] *P2.2:* Toestemmingen (`client_consents`) en statusgeschiedenis.
- [x] Trainer Web (`apps/web`): Dashboard (basis), Klanten (met pakketten), Planning en afspraken, Instellingen (basis); navigatie per onderneming uit activeringen en rechten.
- [x] *P2.5:* Export en verwijdering van klantgegevens (D-136): ZIP-export, geplande verwijdering met bedenktijd, auditpseudonimisering en lijst van uitgevoerde verwijderingen; Trainer Web-tab Privacy.
- [ ] AVG-basis voor gezondheidsgegevens: grondslag, verwerkersovereenkomst, DPIA, bewaartermijnen (zie `SECURITY_PRIVACY.md`). *Open:* grondslag, verwerkersovereenkomst, DPIA en bewaartermijnen (D-112). *P2.2 en P2.3:* alleen het contract en de wisfuncties zijn er (D-124; export van pakketten en afspraken, `scheduling_erase_client` vóór `crm_erase_client`); **P2.5:** export- en verwijderjobs zijn gebouwd (D-136); bewaartermijnen (D-112), DPIA en verwerkersovereenkomst blijven open. Export en verwijdering van klantgegevens (`data_export_jobs`, `data_deletion_jobs`; voorstel: basisversie in P2, uitbreiding in latere fases).
- [x] Tenantisolatietests uitgebreid met klanten en bestanden. *P2.1:* bestanden gedaan (een bestand van een andere onderneming geeft 404 en het databasetest laat zien dat RLS ook bij rechtstreekse queries geldt, zie `apps/api/test/int/files.int.test.ts` en `database/tests/db/files.test.ts`); *P2.2:* klanten en klantdocumenten gedaan (404 bij een andere onderneming, gemanipuleerde identifiers, RLS rechtstreeks, platform zonder grants; zie `apps/api/test/int/crm.int.test.ts` en `database/tests/db/crm.test.ts`). *P2.3:* pakketten, koppelingen en afspraken gedaan (404 bij een andere onderneming, gemanipuleerde identifiers, RLS rechtstreeks, platform zonder grants; zie `apps/api/test/int/scheduling.int.test.ts` en `database/tests/db/scheduling.test.ts`).

**Afhankelijkheden.** P1.

**Oplevering.** CRM: klantbeheer, intake, dossiers, bestanden, pakketten, planning en afspraken.

**Gereed wanneer.** Complete klantregistratie.

**Verplichte acceptatietests (7.1).** De volledige tenantisolatieset, nu op klanten en bestanden: gebruiker A kan geen klant van B opvragen; gebruiker A kan geen bestanden van B openen; gemanipuleerde identifiers geven geen toegang; RLS voorkomt ongeautoriseerde toegang.

### P3 – Trainingsmodule

**Doel.** Oefeningen, schema's, templates, toewijzingen en trainingsregistraties, waarbij een schema en een uitgevoerde training aparte gegevensstructuren zijn.

**Taken (voorstel).**

- [ ] Tabellen uit 4.3: `exercises`, `exercise_media`, `exercise_muscle_groups`, `exercise_equipment`, `exercise_alternatives`, `workout_templates`, `workout_plans`, `workout_plan_versions`, `workout_days`, `workout_exercises`, `workout_sets`, `assigned_workout_plans`, `workout_sessions`, `workout_set_logs`.
- [ ] Oefeningendatabase met media (via Files).
  - *P3.1 (ontwerp klaar, [DATABASE_DESIGN.md](DATABASE_DESIGN.md) §19):* vijf gemengde tabellen met eigen oefeningen per onderneming (D-065, D-137; geen platformbasisset), migraties `<tijdstempel>_exercises` en `<tijdstempel>_exercises_permissions`, rechten `training.exercises.read|write`, endpoints onder `/api/v1/training`, media via Files met doel `exercise_media`, Trainer Web "Oefeningen". Bevestiging nodig vóór de bouw: D-139 tot en met D-142.
  - *Acceptatie P3.1:* TR-09 tot en met TR-17 ([FUNCTIONAL_DESIGN.md](FUNCTIONAL_DESIGN.md) §4.3 en §12); databasetest `exercises.test.ts`; tenantisolatieset (XM-01 tot en met XM-04) uitgebreid met de vijf tabellen; migratietest up/down/up.
  - *Privacy P3.1:* geen persoonsgegevens van klanten; geen aanpassing van export of wissen (D-124, [SECURITY_PRIVACY.md](SECURITY_PRIVACY.md) §15).
- [ ] Schema's opbouwen met dagen, oefeningen en sets; templates; versiebeheer van schema's.
  - *P3.2 (ontwerp klaar, [DATABASE_DESIGN.md](DATABASE_DESIGN.md) §20):* zes tenanttabellen (`workout_templates`, `workout_plans`, `workout_plan_versions`, `workout_days`, `workout_exercises`, `workout_sets`), concept, gepubliceerd en onveranderlijk (trigger), versienummer bij publicatie, naamsnapshot (D-142), kopiëren template naar schema en omgekeerd, migraties `<tijdstempel>_workout_plans` en `<tijdstempel>_workout_plans_permissions`, rechten `training.plans.read|write`, endpoints onder `/api/v1/training/plans` en `/templates`. Geen frontend (P3.4), geen toewijzing of registratie (P3.3). D-143 tot en met D-148 zijn vastgesteld door de opdrachtgever op 2026-12-11.
  - *Acceptatie P3.2:* TR-18 tot en met TR-29 ([FUNCTIONAL_DESIGN.md](FUNCTIONAL_DESIGN.md) §4.3 en §13); databasetest `workout-plans.test.ts` (RLS en grants, onveranderlijkheid, gelijktijdig publiceren, inhoudshash van oudere versies); tenantisolatieset (XM-01 tot en met XM-04) uitgebreid met de zes tabellen; migratietest up/down/up. De verplichte acceptatietest "wijzigingen aan toekomstige schema's wijzigen geen historische trainingen" krijgt hier zijn schema-helft (TR-24) en wordt in P3.3 met toewijzing en registratie afgemaakt.
  - *Privacy P3.2:* geen persoonsgegevens van klanten zolang D-144 wordt gevolgd; geen aanpassing van export of wissen in P3.2; wel een aandachtspunt voor P3.3 (D-124, [SECURITY_PRIVACY.md](SECURITY_PRIVACY.md) §16).
- [ ] Toewijzing aan klanten en toewijzingen zonder terugwerkende kracht op historie.
- [ ] Trainingsregistratie: sessies en werkelijk uitgevoerde sets, los van het schema.
- [ ] Idempotente inzending van registraties (door de client gegenereerde identifier plus Idempotency-Key) en synchronisatie-ondersteuning in de API.
- [ ] Trainer Web: Trainingen.
- [ ] Tenantisolatietests voor nieuwe tabellen.

**Afhankelijkheden.** P1, P2.

**Oplevering.** Training: oefeningen, schema's, templates, toewijzingen en registratie.

**Gereed wanneer.** Volledige training kan worden geregistreerd.

**Verplichte acceptatietests (7.1) – Training.**

- [ ] Wijzigingen aan toekomstige schema's wijzigen geen historische trainingen.
- [ ] Registraties blijven behouden bij synchronisatie.
- [ ] Dubbele inzendingen veroorzaken geen dubbele trainingsregistraties.

Opmerking: "synchronisatie" krijgt in P3 een testbare vorm op API-niveau; de offline-synchronisatie in de app volgt in P6, waar dezelfde tests opnieuw worden uitgevoerd via de app.

### P4 – Voedingsmodule

**Doel.** Voedingsdatabase, recepten, maaltijdalternatieven en voedingsschema's op basis van de hybride opzet met drie lagen. Het ontwerp staat in [NUTRITION_ENGINE.md](NUTRITION_ENGINE.md).

**Taken (voorstel).**

- [ ] **Voorwaarde:** concrete voedingsbron vastgesteld en licentie geverifieerd (zie paragraaf 5).
- [ ] Tabellen uit 4.4 in de drie lagen; platformbrede tabellen (laag 1 en 2) zonder `tenant_id`, met afzonderlijke schrijfrechten; tenantgebonden laag 3 met RLS.
- [ ] Onveranderlijke waardeversies met bron, datum en versie; planversies; vaste verwijzingen bij toewijzing.
- [ ] Rekenmodule: per 100 gram, hoeveelheden en porties, recept als som, afronding alleen bij weergave, decimale precisie.
- [ ] Maaltijdalternatieven: Δ-berekening per stof, toleranties instelbaar, B = 0 afgehandeld, goedkeuring door de trainer, herbeoordeling bij wijziging van een ingrediënt.
- [ ] Voedingsvoorkeuren en goedkeuringsstroom (`nutrition_preferences`, `nutrition_preference_approvals`).
- [ ] Meerdere voedingsschema's per klant; toewijzingen (`nutrition_plan_assignments`).
- [ ] Voedingsdagboek en waterregistratie (`food_diary_entries`, `water_intake_entries`).
- [ ] Adapter voor de gekozen externe bron met foutafhandeling, importjobs (`food_import_jobs`), quarantaine van ongeldige records.
- [ ] Eerste vulling van laag 1 (welke producten en recepten, door wie): zie Open punten.
- [ ] Trainer Web: Voeding.
- [ ] Unit-tests voor alle rekenregels; tenantisolatietests.

**Afhankelijkheden.** P1, P2; besluit over de voedingsbron; Files voor eventuele afbeeldingen. Afhankelijk van de afbakening met P9 (zie Open punten).

**Oplevering.** Voeding: voedingsdatabase, recepten, alternatieven, schema's.

**Gereed wanneer.** Trainer kan goedgekeurde voedingsschema's bouwen.

**Verplichte acceptatietests (7.1) – Voeding.** Uitgewerkt in [NUTRITION_ENGINE.md](NUTRITION_ENGINE.md), paragraaf 9.

- [ ] Berekeningen kloppen op basis van ingrediënten en porties.
- [ ] Maaltijdalternatieven voldoen aan ingestelde toleranties.
- [ ] Ongeautoriseerde voedingswijzigingen worden geblokkeerd.
- [ ] Externe voedingsupdates veranderen geen reeds toegewezen historische schema's.

### P5 – Voortgang

**Doel.** Metingen, foto's, doelen en rapportages, zodat historische resultaten inzichtelijk zijn.

**Taken (voorstel).**

- [ ] Tabellen uit 4.5: `measurements`, `measurement_types`, `body_measurements`, `progress_photos`, `progress_goals`, `goal_milestones`, `progress_notes`, `progress_visibility`.
- [ ] Voortgangsfoto's via Files (privé, ondertekende URL's).
- [ ] Per klant bepalen wat zichtbaar is (`progress_visibility`), server-side afgedwongen.
- [ ] Rapportages (Reporting-module, leesmodellen over Training, Nutrition, Progress): historische resultaten en trends.
- [ ] Trainer Web: Voortgang.
- [ ] Gezondheidsgegevens (art. 9 AVG): bewaartermijnen, toegang en audit toegepast op metingen en foto's.
- [ ] Tenantisolatietests, inclusief foto's.

**Afhankelijkheden.** P1, P2; voor trainingsresultaten in rapportages ook P3, voor voeding ook P4 (voorstel: rapportages starten met wat beschikbaar is).

**Oplevering.** Voortgang: metingen, foto's, doelen, rapportages.

**Gereed wanneer.** Historische resultaten inzichtelijk.

**Verplichte acceptatietests (7.1).** Geen fasespecifieke test; de tenantisolatieset geldt voor de nieuwe tabellen en bestanden (voortgangsfoto's).

### P6 – Mobiele app

**Doel.** Eén gedeelde native iOS-app (Swift) en één gedeelde native Android-app (Kotlin) met authenticatie en kernfunctionaliteit, gebruikmakend van dezelfde API (D-080).

**Taken (voorstel).**

- [ ] Besluiten voor P6 vastgelegd in [DECISIONS.md](DECISIONS.md): UI-frameworks, generatortools voor API-clients en design tokens, minimale OS-versies en de opzet van CI voor native builds (zie [MOBILE_APP.md](MOBILE_APP.md) hoofdstuk 9).
- [ ] Scaffold van de twee native projecten in `apps/ios` en `apps/android` (D-080).
- [ ] API-clients voor Swift en Kotlin gegenereerd uit de OpenAPI-specificatie; geen gebruik van `packages/api-client` of `packages/shared-types`.
- [ ] Design tokens uit `packages/design-system` gegenereerd naar Swift en Kotlin.
- [ ] Publicatieaccounts voor iOS en Android geregeld (open voor P6).
- [ ] Tenantkeuze bij login in de app (uitnodigingslink, ondernemingscode als terugval) en vastzetten van de tenant op het apparaat.
- [ ] Hoofdonderdelen Home, Training, Voeding en Voortgang in beide apps, met gelijke functionele scope en acceptatiecriteria; de tab Berichten alleen zodra de communicatiemodule bestaat en aan staat (D-118). Afspraken (alleen-lezen, D-114), documenten, profiel en facturen als aanvullende schermen.
- [ ] Training volgen en registreren, inclusief offline en synchronisatie met idempotente inzending.
- [ ] Voeding: schema bekijken, goedgekeurde alternatieven kiezen, dagboek, water, voorkeuren indienen.
- [ ] Voortgang: metingen, foto's, zichtbare resultaten.
- [ ] Tenantbranding (logo, kleuren) uit `tenant_branding` toegepast via de gegenereerde tokens van het design system.
- [ ] Tab Berichten verborgen zolang de communicatiemodule niet bestaat of is uitgeschakeld, geen lege staat (D-118).
- [ ] Offline opslag en veilige tokenopslag per platform (Keychain, Android Keystore).
- [ ] Store-publicatie in de Apple App Store en Google Play (publicatieaccounts: D-107).
- [ ] Ondersteuning voor oudere appversies en verplichte updates (open punt).
- [ ] Tests van beide apps tegen de API; herhaling van de trainings-synchronisatietests via de apps.

**Afhankelijkheden.** P1 tot en met P5.

**Oplevering.** Gedeelde native apps voor iOS en Android met authenticatie en kernfunctionaliteit.

**Gereed wanneer.** Klant kan zelfstandig programma volgen.

**Verplichte acceptatietests (7.1).** Geen fasespecifieke test. De tenantisolatietests worden herhaald via de API zoals de apps die gebruiken, en de test "Registraties blijven behouden bij synchronisatie" en "Dubbele inzendingen veroorzaken geen dubbele trainingsregistraties" worden herhaald met echte offline-synchronisatie.

### P7 – Facturatie

**Doel.** Eigen facturatiemodule, PDF's, betalingen en financiële administratie; de factuur is eigendom van de eigen financiële module en Moneybird synchroniseert later.

**Taken (voorstel).**

- [ ] Tabellen uit 4.7: `customer_billing_profiles`, `invoices`, `invoice_lines`, `invoice_sequences`, `invoice_documents`, `credit_notes`, `payments`, `payment_allocations`, `payment_methods`, `financial_settings` (de tabellen `accounting_integrations` en `external_invoice_mappings` volgen in P9).
- [ ] Factuurnummering: doorlopend en uniek per tenant, toegekend bij definitieve uitgifte onder lock.
- [ ] Onveranderlijkheid na definitieve uitgifte, ook op databaseniveau; correcties via creditnota's en nieuwe facturen.
- [ ] PDF-generatie als achtergrondtaak, opslag via Files.
- [ ] Factureren op basis van een pakket (`client_packages`, D-117); terugkerende facturen zijn open punt D-125.
- [ ] Betalingen registreren, toewijzen aan facturen; idempotente verwerking van betaalmeldingen.
- [ ] Nederlandse btw- en factuurvalidatie (besluit D-103 vereist, zie paragraaf 5); berekeningen server-side (regel 6).
- [ ] Betaalprovider (open besluit D-102) of uitsluitend handmatige betalingsregistratie in de eerste versie.
- [ ] Trainer Web: Facturatie; Klantenapps: facturen als aanvullend scherm, alleen zichtbaar als de trainer dat instelt (D-121).
- [ ] SaaS-facturatie aan ondernemingen in de Control Plane: scope en plaatsing open (zie Open punten).
- [ ] Tenantisolatietests; financiële tests voor nummering, onveranderlijkheid, betalingen en creditnota's.

**Afhankelijkheden.** P1, P2. Technisch geen afhankelijkheid van P3 tot en met P6 (D-075, zie 4); alleen het scherm Facturen in de apps vraagt dat de apps bestaan (P6). Besluiten over btw/factuurvalidatie en betaalprovider.

**Oplevering.** Finance: eigen facturen, PDF's, betalingen, administratie.

**Gereed wanneer.** Facturen correct aanmaken en beheren.

**Verplichte acceptatietests (7.1) – Facturatie.**

- [ ] Factuurnummers zijn uniek.
- [ ] Uitgegeven facturen zijn onveranderlijk.
- [ ] Dubbele betaalmeldingen veroorzaken geen dubbele verwerking.
- [ ] Creditnota's zijn correct gekoppeld aan oorspronkelijke facturen.

### P8 – Communicatie

**Doel.** Chat, berichten, bestanden en notificaties die betrouwbaar zijn.

**Taken (voorstel).**

- [ ] Tabellen uit 4.6: `conversations`, `conversation_participants`, `messages`, `message_attachments`, `notification_preferences`, `notification_templates`, `notification_deliveries`.
- [ ] WebSocket-gateway met autorisatie bij de handshake, tenant- en gespreksgebonden kanalen, herstel na verbindingsverlies (zie [SAAS_ARCHITECTURE.md](SAAS_ARCHITECTURE.md)).
- [ ] Bijlagen via Files.
- [ ] Notifications-module: voorkeuren, sjablonen, bezorging via kanalen (e-mail, push) via adapters met foutafhandeling; pushdiensten (iOS en Android).
- [ ] Afspraakherinneringen via push (`appointment_reminders`) voor de afspraken uit P2 (D-114).
- [ ] Trainer Web: Berichten. Klantenapps: tab Berichten wordt zichtbaar zodra de module bestaat en aan staat (D-118).
- [ ] Tenantisolatietests voor gesprekken en bijlagen.

**Afhankelijkheden.** P1, P2, P6 (voor de mobiele kant en pushmeldingen).

**Oplevering.** Communicatie: chat, berichten, bestanden, notificaties.

**Gereed wanneer.** Betrouwbare berichten en meldingen.

**Verplichte acceptatietests (7.1).** Geen fasespecifieke test; de tenantisolatieset en de regels voor idempotentie gelden voor berichten en notificaties.

### P9 – Integraties en productie

**Doel.** Moneybird, externe databronnen, monitoring, hersteltests en productievalidatie; het platform aantoonbaar productieklaar.

**Taken (voorstel).**

- [ ] Moneybird-adapter (`accounting_integrations`, `external_invoice_mappings`), idempotente synchronisatie, foutafhandeling en herhaling.
- [ ] Uitgebreidere externe databronnen waar de afbakening met P4 dat voorziet (zie Open punten).
- [ ] Monitoring (Prometheus, Grafana, Loki, OpenTelemetry) en alarmering, inclusief dead-letter-queues en mislukte backups.
- [ ] Productie-infrastructuur volgens `INFRASTRUCTURE.md`: afdwingbare netwerkpolicies (Cilium, D-077), eigen productiecluster op Talos (D-077), off-site backup met PITR en continue WAL-archivering, database-HA (open voor productie).
- [ ] Hersteltests: restore van database en bestanden; meting tegen de streefwaarden RPO 15 minuten en RTO 4 uur (streefwaarden, geen garanties).
- [ ] Herdeployment zonder gegevensverlies; migraties gecontroleerd en backward-compatible waar nodig.
- [ ] Productievalidatie: beveiligings- en privacycontrole (AVG, audit), load- en foutscenario's.
- [ ] Opstellen van het deploymentproces met expliciete productiegoedkeuring (regel 3).

**Afhankelijkheden.** P1 tot en met P8; besluit over database-HA; definitief domein (D-101); eigen productiecluster (D-077).

**Oplevering.** Integraties en productieherstel bewezen.

**Gereed wanneer.** Synchronisatie en productieherstel bewezen.

**Verplichte acceptatietests (7.1) – Infrastructuur.**

- [ ] Backups kunnen daadwerkelijk worden teruggezet.
- [ ] Database is niet publiek bereikbaar.
- [ ] Netwerkpolicies worden aantoonbaar afgedwongen.
- [ ] Applicatie kan opnieuw worden uitgerold zonder verlies van gegevens.

Opmerking (voorstel): de infrastructuurtests horen formeel bij P9, maar de beperkingen van de bestaande omgeving uit het fundament (één gedeelde node, nog niet afdwingbare netwerkpolicies, geen off-site backup) kunnen niet pas op het eind worden ontdekt. Voor productie is besloten tot een eigen Talos-cluster (D-077). Het voorstel is om een niet-productieomgeving met afdwingbare policies en een eerste restoretest eerder beschikbaar te maken. Dit is een voorstel en wordt niet als vastgesteld beschouwd.

## 4. Besloten (D-075): volgorde van facturatie en communicatie

De bron plaatst Communicatie op P7 en Facturatie op P8. De opdrachtgever heeft besloten dat **facturatie vóór communicatie** komt: P7 is Facturatie, P8 is Communicatie, P9 blijft Integraties en productie (D-075). Dit wijkt af van de bron.

Motivering in het kort: de bron noemt de eigen facturatiemodule MVP-verplicht en chat en pushmeldingen "na kern-MVP"; Finance hangt technisch alleen af van P1 en P2, terwijl Communicatie voor pushmeldingen afhangt van P6; en facturatie is een kritiek onderdeel dat eerder validatie vraagt. Gevolg: de besluiten over btw en factuurvalidatie (D-103) en de betaalprovider (D-102) zijn nodig vóór P7.

## 5. Open beslissingen uit hoofdstuk 10

Het register van beslissingen staat in [DECISIONS.md](DECISIONS.md). Onderstaande tabel geeft de uiterste fase waarin elk punt is vastgesteld, volgens het fundament waar daar een fase voor staat, anders als voorstel.

| Onderwerp | Status in het fundament | Uiterlijk vast te stellen in/vóór | Toelichting |
|---|---|---|---|
| Definitieve productnaam | Open | Voorstel: vóór P6 (winkelvermelding, apps) | Werknaam LivCoach en `@livcoach/*` zijn voorlopig. Geen fase in het fundament. |
| Domeinnaam | Open | Voorstel: vóór P6 (uitnodigingslinks, apps) en uiterlijk vóór P9 | Nodig voor TLS, e-mailverzending en universal links. Geen fase in het fundament. |
| Betaalprovider (D-102) | Open | Vóór P7 (start van P7) | Bepaalt of betaalmeldingen automatisch binnenkomen. |
| Nederlandse btw- en factuurvalidatie (D-103) | Voor facturatie vaststellen | Vóór P7 | Het fundament zegt "voor P8"; facturatie is door D-075 P7 geworden. |
| Concrete voedingsdatabron | Voor P4 vaststellen | Vóór P4 | Inclusief schriftelijke licentiecontrole (zie [NUTRITION_ENGINE.md](NUTRITION_ENGINE.md)). |
| Concrete object-storage-oplossing (D-105) | Voor P0/P1 vaststellen | Vóór P1 | Kandidaten worden eerst geverifieerd, daarna volgt een keuze; zie [DECISIONS.md](DECISIONS.md). |
| Database HA-opstelling | Voor productie vaststellen | Vóór P9 | Productievoorwaarde. |
| iOS/Android publicatieaccounts (D-107) | Voor P6 regelen | Vóór P6 | Aanvraag van de accounts is een lange doorlooptijd; voorstel is om dat vroeg te starten (geen tijdsinschatting). |
| Abonnementsprijzen | Voor commerciële lancering | Vóór de commerciële lancering (na P9) | Geen blokkade voor ontwikkeling; P1 gebruikt plannen zonder vastgestelde prijzen. |

Aanvullende open beslissingen uit het P0-plan en de ontwerpdocumenten (voorstel voor de fase, register in [DECISIONS.md](DECISIONS.md)):

| Onderwerp | Uiterlijk vast te stellen in/vóór |
|---|---|
| Tenantkeuze bij login (uitnodigingslink, ondernemingscode) | P0 (ontwerp), vóór P1 |
| Platformbeheerders: tabel en sessies | P0 (ontwerp), vóór P1 |
| RLS met Prisma (databaserol, `SET LOCAL`, pooling) | P0 (ontwerp), vóór P1 |
| Opzet van de native apps: UI-frameworks, generatortools voor API-clients en design tokens, minimale OS-versies, CI voor native builds (D-080) | Vóór P6 |
| Terugkerende facturen (D-125) | Vóór P7 |
| Afbakening externe voedingsbronnen (P4 of P9) | Vóór P4 |
| Standaardtoleranties en afkeurregels voor maaltijdalternatieven | Vóór P4 |
| Gezondheidsgegevens: grondslag, verwerkersovereenkomst, DPIA, bewaartermijnen | Vóór P2 (eerste verwerking van gezondheidsgegevens) |
| Scope van SaaS-facturatie in de Control Plane | Vóór P7 |
| Beleid voor oudere appversies | Vóór P6 |
| Logo-opslag in P1 (minimale Files of uitstel) | Vóór P1 |

## 6. Uitgestelde en uitgesloten functionaliteit

Uit hoofdstuk 8 van het fundament. Een uitgestelde functie krijgt pas een eigen fase of plaats in de roadmap na een besluit in [DECISIONS.md](DECISIONS.md); een uitgesloten functie wordt niet gebouwd en niet in de architectuur voorbereid (regel 2).

| Functionaliteit | Status | Opmerking |
|---|---|---|
| Productscanner/barcodescanner | Uitgesteld: voedingsuitbreiding | De licentie van de voedingsbron moet barcodegegevens toestaan (zie [NUTRITION_ENGINE.md](NUTRITION_ENGINE.md)) |
| Gezondere productalternatieven | Uitgesteld: voedingsuitbreiding | |
| Uitgebreide externe productdatabase | Uitgesteld: voedingsuitbreiding | Afbakening met P4 en P9 is een open punt |
| Sporthorloges | Uitgesteld: integraties | |
| Groepsprogramma's | Uitgesteld: business-uitbreiding | |
| Challenges | Uitgesteld: business-uitbreiding | |
| Meerdere trainers | Uitgesteld: business-uitbreiding | Rollen en rechten (RBAC) en het datamodel mogen dit later niet onmogelijk maken; de eerste klant werkt alleen |
| Zelfstandig afspraken boeken | Niet gepland | Er komt wel een interne planning voor de trainer (P2, D-114), geen openbare boekingsagenda voor klanten |
| AI-functionaliteit | Uitgesloten | |
| Websitebuilder | Uitgesloten | Een eigen website is niet nodig |
| Aparte branded apps | Uitgesloten | Eén gedeelde app per platform met tenantbranding |

Uit hoofdstuk 6 komt daarbij: chat en pushmeldingen en de Moneybird-integratie zijn "na kern-MVP". In deze roadmap staan ze in respectievelijk P8 en P9 (zie paragraaf 4).

## Open punten

1. **Wat kern-MVP is (D-123):** de bron gebruikt "kern-MVP" zonder te definiëren welke fases erin vallen. Voorstel: P0 tot en met P6 plus facturatie. Te bevestigen.
2. **Tenantisolatietests per fase:** de test "Gebruiker A kan geen bestanden van B openen" vereist Files (P2), terwijl P1 gereed is bij "twee tenants volledig geïsoleerd". Voorstel: P1 test op de dan beschikbare tenanttabellen en eist de volledige set in P2; te bevestigen.
3. **Logo en bestandsopslag in P1:** `tenant_branding.logo` vereist bestandsopslag, die pas in P2 is gepland.
4. **Externe voedingsbron in P4 versus P9 (D-122):** zie [NUTRITION_ENGINE.md](NUTRITION_ENGINE.md), Open punten.
5. **SaaS-facturatie aan ondernemingen:** de Control Plane noemt facturatie van SaaS-klanten; geen fase noemt dit. Voorstel: P7, onder voorbehoud van het hergebruik van de Finance-module.
6. **Export en verwijdering van gegevens** (`data_export_jobs`, `data_deletion_jobs`): basisversie gebouwd in P2.5 (D-136), uitbreiding per fase (facturen, voeding, training) en volledig getest uiterlijk in P9; was voorstel P2 met uitbreiding per fase en uiterlijk volledig getest in P9.
7. **Infrastructuurtests pas in P9:** zie de opmerking bij P9; een eerdere niet-productieomgeving is een voorstel.
8. **Geen tijdsinschattingen:** dit document bevat er geen en verzint ze niet. Planning in tijd volgt uit een besluit van de opdrachtgever, buiten dit document.

> Stand P1.3: autorisatieketen, entitlements, tenant- en platform-endpoints, Idempotency-Key en paginering gebouwd en getest (zie IDENTITY_ACCESS.md §13). Control Plane-UI, cookie/CSRF-modus en branding-API volgen later.
