# SaaS-architectuur LivCoach

Dit document beschrijft de applicatiearchitectuur van LivCoach (werknaam): de drie applicaties, de gedeelde backend als modulaire monoliet, de regels voor modulegrenzen, interne events en achtergrondtaken, de API-conventies, de tenantcontext in de applicatielaag, realtime communicatie, bestandsopslag, observability en de teststrategie. Het document is de bron van waarheid voor de structuur van de code vanaf P1. Het beschrijft geen implementatie. De databasekant van tenantisolatie (RLS, databaserol, `SET LOCAL`) staat in [DATABASE_DESIGN.md](DATABASE_DESIGN.md); accounts, rollen en rechten staan in [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md); vastgestelde beslissingen en open punten staan in [DECISIONS.md](DECISIONS.md).

Conventie in dit document: wat uit het productfundament (`docs/bron/PRODUCTFUNDAMENT.md`) of het goedgekeurde P0-plan komt, is vastgesteld. Alles wat als **voorstel** is aangeduid, is een ontwerpvoorstel dat nog moet worden vastgelegd in [DECISIONS.md](DECISIONS.md). Code, tabelnamen, API-paden en modulenamen zijn in het Engels, de toelichting in het Nederlands.

## 1. Overzicht

### 1.1 Drie applicaties en één backend

De Klantenapp bestaat uit twee native apps: een iOS-app in Swift en een Android-app in Kotlin (D-080). Ze vormen samen één product met één functionele scope.

| Onderdeel | Map | Technologie | Doelgroep | Verantwoordelijkheid |
|---|---|---|---|---|
| SaaS Control Plane | `apps/admin` | Next.js + React | Platformbeheerders | Ondernemingen, abonnementen, modules, platforminstellingen, monitoring, audit |
| Trainer Web | `apps/web` | Next.js + React | Trainers en medewerkers van een onderneming | Dashboard, klanten, trainingen, voeding, voortgang, berichten, planning, facturatie, instellingen |
| Klantenapp iOS | `apps/ios` | Swift (native) | Klanten van een onderneming | Home, Training, Voeding, Voortgang, Berichten (alleen als de communicatiemodule bestaat en aan staat, D-118); aanvullend afspraken, documenten, profiel en facturen |
| Klantenapp Android | `apps/android` | Kotlin (native) | Klanten van een onderneming | Zelfde functionele scope en acceptatiecriteria als de iOS-app |
| Backend | `apps/api` | NestJS + TypeScript | Alle drie de applicaties | API, bedrijfslogica, identity, autorisatie, integraties |
| Workers | `services/workers` | NestJS-context + BullMQ | Intern | Achtergrondtaken, outbox-relay, imports, PDF-generatie, notificaties |

Vaste uitgangspunten uit het fundament:

- De drie applicaties gebruiken dezelfde REST API. Er komt geen afzonderlijke businesslogica in de native apps of in de Next.js-applicaties (ontwikkelregel 5). Financiële berekeningen gebeuren nooit uitsluitend in de frontend (regel 6).
- Er is één gedeelde iOS-app en één gedeelde Android-app voor alle ondernemingen (D-005, D-080). Tenantkeuze bij login staat uitgewerkt in [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md).
- De navigatie in Trainer Web en de beschikbare API's worden per onderneming bepaald door geactiveerde modules en gebruikersrechten. Het uitschakelen van een module verbergt dus niet alleen een menu-item, maar blokkeert ook de bijbehorende endpoints en gegevens (zie paragraaf 4.8).
- De SaaS-beheerder beheert ondernemingen zonder automatisch toegang tot de inhoud van persoonlijke klantdossiers.

### 1.2 Repository-indeling

De indeling volgt hoofdstuk 5.5 van het fundament. De root-map is `livcoach/`; de package-scope is `@livcoach/*`; tooling is pnpm workspaces met Turborepo.

```
livcoach/
├── apps/
│   ├── admin/          Control Plane (Next.js)
│   ├── web/            Trainer Web (Next.js)
│   ├── ios/            Klantenapp iOS (Swift)
│   ├── android/        Klantenapp Android (Kotlin)
│   └── api/            NestJS-backend
├── packages/
│   ├── shared-types/   Gedeelde types en Zod-schema's
│   ├── api-client/     Getypeerde API-client
│   ├── domain/         Pure domeinlogica zonder I/O
│   └── design-system/  Platformmerk en tenant-brandingtokens
├── services/
│   └── workers/        BullMQ-workers
├── infrastructure/
│   ├── docker/
│   ├── kubernetes/
│   ├── helm/
│   └── monitoring/
├── database/
│   ├── migrations/
│   └── seeds/
├── docs/
└── tests/
```

De Kubernetes-configuratie voor ArgoCD komt in een afzonderlijke deploymentrepository (ontwerp in [INFRASTRUCTURE.md](INFRASTRUCTURE.md)); die valt buiten deze repository en buiten P0.

Voorstellen voor de rol van de pakketten (niet in het fundament uitgewerkt):

- `packages/shared-types`: request- en response-types en Zod-schema's die de backend en de TypeScript-applicaties (`apps/web`, `apps/admin`) gebruiken. De OpenAPI-specificatie van `apps/api` blijft de contractbron.
- `packages/api-client`: wordt gegenereerd uit de OpenAPI-specificatie, zodat de TypeScript-applicaties dezelfde getypeerde client gebruiken. Dit pakket en `packages/shared-types` zijn alleen voor de TypeScript-applicaties en worden niet in de native apps gebruikt.
- Voor de native apps is de OpenAPI-specificatie het contract: API-clients voor Swift en Kotlin worden daaruit gegenereerd (D-080). De keuze van generatortools is een open punt voor P6 (zie [MOBILE_APP.md](MOBILE_APP.md) hoofdstuk 9).
- `packages/domain`: pure functies zonder database of netwerk, bijvoorbeeld de voedingsberekeningen uit [NUTRITION_ENGINE.md](NUTRITION_ENGINE.md). De backend en workers gebruiken deze logica. De frontends tonen door de server berekende waarden en berekenen zelf niets dat bindend is.
- `packages/design-system`: tokens (bron) en webcomponenten volgens [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md). De tokens worden gegenereerd naar CSS/TypeScript voor web en naar Swift en Kotlin voor de apps (D-080).

## 2. Modulaire monoliet

### 2.1 Principes

De backend is één NestJS-applicatie met één deployment en één centrale PostgreSQL-database. De domeinen zijn gescheiden in modules. Elke module heeft eigen services, repositories, validatie, rechten en tests. Er zijn geen microservices in de eerste versie. Interne events en achtergrondworkers vangen zware of vertraagde taken op.

De directorystructuur per module (voorstel):

```
apps/api/src/modules/<module>/
├── <module>.module.ts
├── api/            Controllers, DTO's, OpenAPI-decorators
├── application/    Services, use cases, event handlers
├── domain/         Entiteiten, waardeobjecten, domeinregels
├── infrastructure/ Repositories, adapters (Prisma, externe diensten)
├── public/         Publieke interface en events (de enige import-ingang voor andere modules)
└── tests/
```

### 2.2 Regels voor modulegrenzen

1. Een module mag een andere module alleen aanroepen via diens publieke interface (`public/`) of via interne events. Imports uit `application/`, `domain/` of `infrastructure/` van een andere module zijn niet toegestaan.
2. Een module leest en schrijft uitsluitend zijn eigen tabellen. Een andere module benadert die tabellen nooit rechtstreeks, ook niet voor een leesquery of een join. Er worden geen Prisma-modellen van een andere module geïmporteerd.
3. Verwijzingen tussen modules zijn identifiers (bijvoorbeeld een `client_id` in een trainingstoewijzing). Gegevens van de andere module worden opgehaald via diens publieke interface.
4. Afhankelijkheden vormen een gerichte graaf zonder cycli. Waar twee modules elkaar nodig hebben, loopt één richting via een event.
5. Een afhankelijkheid van een domeinmodule op een infrastructuurdienst (e-mail, push, externe voedingsbron, Moneybird) loopt via een poort (interface) die de consumerende module definieert. De implementatie leeft in de module Integrations. Daarmee blijft ontwikkelregel 8 (geen externe integratie zonder adapter en foutafhandeling) afdwingbaar op één plek.
6. Tenantisolatie is geen verantwoordelijkheid van de module zelf: elke databasetoegang verloopt via de gedeelde tenanttransactie (paragraaf 5) en RLS (zie [DATABASE_DESIGN.md](DATABASE_DESIGN.md)). Een module die een tenantgebonden tabel toevoegt, volgt ontwikkelregel 4.
7. Elke module moet zelfstandig testbaar zijn (regel 10): met een testmodule waarin afhankelijkheden door fakes of de publieke interfaces worden ingevuld.

Afdwingen (voorstel): een lintregel of dependency-analyse in CI (bijvoorbeeld `eslint-plugin-boundaries` of `dependency-cruiser`) die verboden imports en cycli laat falen; een test die controleert dat Prisma-modellen alleen binnen de eigen module worden gebruikt.

### 2.3 De modules

De vijftien modules komen uit hoofdstuk 3.2 van het fundament; Audit en Privacy zijn toegevoegd met D-124. De toewijzing van tabellen aan modules is een voorstel op hoofdlijn, afgeleid van hoofdstuk 4; de definitieve tabelontwerpen, relaties en constraints staan in [DATABASE_DESIGN.md](DATABASE_DESIGN.md). De kolom "Mag afhangen van" geeft de toegestane afhankelijkheden via publieke interfaces; events zijn daarin niet opgenomen (paragraaf 3).

| Module | Verantwoordelijkheid | Eigen tabellen (hoofdlijn) | Mag afhangen van |
|---|---|---|---|
| Identity | Accounts per onderneming, authenticatie, sessies, wachtwoordherstel, uitnodigingen; platformbeheerders met eigen sessies (details in [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md)) | `users`, `user_sessions`, `password_reset_tokens`, tabel voor platformbeheerders (naam in IDENTITY_ACCESS.md) | Tenants |
| Tenants | Ondernemingen, status (aanmaken, activeren, blokkeren), instellingen, branding | `tenants`, `tenant_settings`, `tenant_branding` | geen |
| Subscriptions | Abonnementsplannen, abonnementen, limieten, module-entitlements | `subscription_plans`, `subscriptions`, `module_entitlements` | Tenants |
| Access Control | RBAC, tenantpolicies, rechtencontrole | `roles`, `permissions`, `user_roles` | Identity, Subscriptions, Audit |
| Audit | Vastleggen van handelingen en beveiligingsgebeurtenissen; alleen toevoegen. Elke module schrijft via de interface van Audit (D-124) | `audit_logs`, `security_events` | geen |
| Privacy | Inzage- en verwijderverzoeken (AVG). Orkestreert: vraagt elke module via een vaste export- en wisinterface om haar deel (D-124) | `data_export_jobs`, `data_deletion_jobs` | Files, en de export- en wisinterface van elke module met persoonsgegevens |
| CRM | Klantdossiers, intake, doelen, notities, documenten, voorkeuren, toestemmingen, statusgeschiedenis | `clients`, `client_profiles`, `client_goals`, `client_intakes`, `intake_answers`, `client_notes`, `client_documents`, `client_preferences`, `client_consents`, `client_status_history`, `coaching_packages`, `client_packages` (D-117) | Files |
| Training | Oefeningendatabase, templates, schema's, versies, toewijzingen, uitgevoerde trainingen | De tabellen uit 4.3 van het fundament (`exercises` tot en met `workout_set_logs`) | CRM, Files |
| Nutrition | Drie datalagen, recepten, maaltijden, alternatieven, voedingsschema's, voorkeuren, dagboek, water | De tabellen uit 4.4 (zie [NUTRITION_ENGINE.md](NUTRITION_ENGINE.md)) | CRM, Files |
| Progress | Metingen, lichaamsmetingen, voortgangsfoto's, doelen, tussendoelen, notities, zichtbaarheid voor de klant | De tabellen uit 4.5 | CRM, Files |
| Communication | Gesprekken, deelnemers, berichten, bijlagen, realtime | `conversations`, `conversation_participants`, `messages`, `message_attachments` | CRM, Files |
| Scheduling | Interne planning van de trainer, afspraken, herinneringen (geen openbare boekingsagenda in de MVP) | `appointments`, `appointment_reminders` (P8) | CRM (alleen via `ClientDirectory`), Identity (`isActiveStaff`) |
| Finance | Eigen facturatie, nummering, creditnota's, betalingen, financiële instellingen | `customer_billing_profiles`, `invoices`, `invoice_lines`, `invoice_sequences`, `invoice_documents`, `credit_notes`, `payments`, `payment_allocations`, `payment_methods`, `financial_settings` | CRM, Files |
| Integrations | Adapterframework en implementaties voor externe diensten (Moneybird, voedingsbronnen, e-mail, push); per-tenant configuratie | `accounting_integrations`, `external_invoice_mappings` (voorstel; eigenaar kan ook Finance zijn) | Tenants, poorten van Nutrition, Finance en Notifications |
| Notifications | Meldingsvoorkeuren, sjablonen, bezorging via kanalen | `notification_preferences`, `notification_templates`, `notification_deliveries` | Identity, CRM; kanalen via poorten |
| Reporting | Rapportages en afgeleide leesmodellen over meerdere domeinen; geen schrijfrechten op andere modules | Geen eigen brontabellen (voorstel: alleen leesmodellen of views) | Publieke leesinterfaces van CRM, Training, Nutrition, Progress, Finance |
| Files | Bestandsmetadata, toegangsverlening, ondertekende URL's, koppeling met object storage | `file_assets`, `file_access_grants` | Access Control |

Aanvullende opmerkingen:

- Een module hangt niet af van Reporting. Niets hangt af van Notifications of Integrations anders dan via een poort of event.
- Elke module met persoonsgegevens biedt een export- en wisinterface aan Privacy. Privacy leest of wist nooit rechtstreeks in andermans tabellen.
- `food_import_jobs` is eigendom van Nutrition. De import zelf draait als BullMQ-job die via de poort van Nutrition de adapter uit Integrations aanroept.
- Vermijden van cycli: `Tenants` heeft geen afhankelijkheden. De verwijzing van `tenant_branding` naar een logobestand is een `file_asset`-identifier; Files meldt een geslaagde upload via een event, zodat Tenants niet van Files hoeft af te hangen.
- Tenantgebonden en platformbrede tabellen worden per tabel gemarkeerd in [DATABASE_DESIGN.md](DATABASE_DESIGN.md). Onder meer `permissions`, `subscription_plans` en voedingslaag 1 en 2 hebben geen `tenant_id`.

### 2.4 Gelaagdheid (voorstel)

Voor het begrip van de afhankelijkheden gelden drie lagen. Een module hangt alleen af van modules in dezelfde of een lagere laag.

1. Fundament: Tenants, Identity, Subscriptions, Access Control, Files.
2. Domein: CRM, Training, Nutrition, Progress, Communication, Scheduling, Finance.
3. Ondersteunend: Notifications, Integrations, Reporting. Integrations en Notifications bedienen domeinmodules via poorten (omgekeerde afhankelijkheid, regel 5 in paragraaf 2.2).

## 3. Interne events en achtergrondtaken

### 3.1 Synchroon of via de queue

| Situatie | Mechanisme | Reden |
|---|---|---|
| Leesactie bij een andere module (bijvoorbeeld "bestaat deze klant in deze tenant?") | Synchrone aanroep van de publieke interface | Direct antwoord nodig, geen neveneffect |
| Invariant die in dezelfde databasetransactie moet kloppen | Synchrone aanroep binnen de transactie | Consistentie, anders ontstaan tussentoestanden |
| Neveneffect dat niet bij de gebruiker hoeft te wachten (melding sturen, audit-aanvulling, afgeleide gegevens bijwerken) | Intern event via outbox, verwerkt door een BullMQ-worker | Ontkoppeling en betrouwbaarheid |
| Trage of onbetrouwbare externe aanroep (Moneybird, e-mail, push, voedingsbron) | BullMQ-job met retry en backoff | Mag de request niet blokkeren of laten falen |
| Zware verwerking (PDF's genereren, imports, data-export en -verwijdering, rapportages) | BullMQ-job | Rekentijd en isolatie van de API |
| Geplande taken (herinneringen, opschoning, periodieke synchronisatie) | Herhaalde BullMQ-job | Geen aparte scheduler nodig |

Regel: een request slaagt of faalt op basis van de eigen module. Een mislukte neveneffect-job mag nooit een reeds bevestigde request ongedaan maken; de job wordt herhaald of belandt in een dead-letter-queue met alarm.

### 3.2 Eventmodel (voorstel)

Een event heeft een vaste envelop: `id` (UUID), `type` (`<module>.<entiteit>.<actie>`, bijvoorbeeld `finance.invoice.issued`), `version`, `tenantId`, `occurredAt`, `actor` en een `payload` met bij voorkeur alleen identifiers en de benodigde minimale gegevens. Gezondheidsgegevens en andere gevoelige inhoud staan niet in events of logs; de consument haalt ze zo nodig op via de publieke interface.

Voorbeelden van events die uit het fundament volgen:

- `client.status.changed`, `workout.session.completed`
- `nutrition.food_item.version_published`, `nutrition.meal_option.needs_review` (zie [NUTRITION_ENGINE.md](NUTRITION_ENGINE.md))
- `finance.invoice.issued`, `finance.payment.registered`, `finance.credit_note.issued`
- `files.file.uploaded`, `tenants.tenant.status_changed`, `subscriptions.entitlement.changed`

### 3.3 Betrouwbaarheid: outbox-patroon (voorstel)

Redis is geen bron van waarheid. Een event dat uitsluitend in Redis wordt gezet nadat de databasetransactie is gecommit, kan verloren gaan; een event dat vóór de commit wordt gepubliceerd, kan naar een transactie verwijzen die uiteindelijk terugrolt. Voorgesteld wordt daarom het transactionele outbox-patroon:

1. De module schrijft de toestandswijziging en een outboxrecord in dezelfde databasetransactie. Het outboxrecord is tenantgebonden en valt onder RLS.
2. Een relay-worker leest onverwerkte outboxrecords (met `FOR UPDATE SKIP LOCKED`), zet er een BullMQ-job voor in en markeert het record als verzonden.
3. Aflevering is at-least-once. Consumenten moeten dubbele aflevering aankunnen (zie 3.4).
4. Verwerkte of verlopen outboxrecords worden volgens een bewaarbeleid opgeruimd.

**Zoals gebouwd (P1.2).** Tabel `outbox_events` (kolommen en rechten in [DATABASE_DESIGN.md](DATABASE_DESIGN.md) §11). Een module schrijft via `OutboxWriter.add(tx, ...)` in dezelfde tenanttransactie. De relay (`services/workers`, `relayOutbox`) draait als aparte databaserol `livcoach_worker` (D-128) en roept `WorkerDatabase.processOutbox` aan: in één transactie vergrendelt `claim_outbox_events` onverwerkte events van alle ondernemingen met `FOR UPDATE SKIP LOCKED`, zet de handler per event een BullMQ-job met het event-id als `jobId`, en markeert `mark_outbox_events_processed` ze. Faalt de handler of de commit, dan blijven de events onverwerkt en komt er een volgende poging; dezelfde `jobId` voorkomt een dubbele job zolang BullMQ de job bewaart (voltooide jobs 7 dagen). Daarmee levert een dubbele of gelijktijdige relay-run één mail op (getest). Gevoelige gegevens (ontvanger, token) staan versleuteld in `payload.secret` en worden bij verwerken uit de database verwijderd. De consument voor mail is de `mail`-queue met de `MailPort` en een SMTP-adapter. Nog niet gebouwd: een bewaarbeleid voor verwerkte events, een dead-letter-alarm en een herplanning van events na verlies van Redis (de onverwerkte rijen staan er nog, dus herstel is een relay-run).

### 3.4 Idempotente jobs

- Elke job heeft een deterministische `jobId` (bijvoorbeeld afgeleid van event-id plus handler) zodat dubbel inplannen niet leidt tot dubbele uitvoering.
- Een handler is idempotent op het resultaat: dezelfde invoer levert na herhaling dezelfde eindtoestand op, via natuurlijke sleutels, unieke constraints of een verwerkingsregister ("inbox") per handler en event-id.
- Externe aanroepen gebruiken waar mogelijk de idempotentiemogelijkheden van de externe dienst; anders wordt het externe resultaat vastgelegd (bijvoorbeeld `external_invoice_mappings`) voordat de job als geslaagd geldt.
- Retries met exponentiële backoff en een maximum; daarna een dead-letter-queue met alert. Foutafhandeling is verplicht voor elke integratie (regel 8).
- De jobpayload bevat `tenantId` en het event- of entiteit-id. De worker zet de tenantcontext zelf op (paragraaf 5.4). Een job zonder `tenantId` is alleen toegestaan als expliciet platformbreed gemarkeerd (bijvoorbeeld imports in voedingslaag 2).
- Zware of langlopende jobs zijn onderbreekbaar en hervatbaar; een herstart van een worker veroorzaakt geen dubbele of half toegepaste resultaten.

### 3.5 Redis en BullMQ

Redis wordt gebruikt voor BullMQ, rate limiting, cache (bijvoorbeeld entitlements) en realtime-fanout. Omdat BullMQ-jobs in Redis staan, is de persistentie-instelling van Redis een infrastructuurkeuze (zie [INFRASTRUCTURE.md](INFRASTRUCTURE.md)). Door de outbox in PostgreSQL kan een verloren Redis-toestand worden hersteld door onverwerkte outboxrecords opnieuw in te plannen.

## 4. API-conventies

### 4.1 Basis

- Alle routes staan onder `/api/v1/`, zoals in hoofdstuk 3.3 van het fundament: `auth`, `tenants`, `clients`, `intakes`, `exercises`, `workout-plans`, `workouts`, `food`, `recipes`, `nutrition-plans`, `measurements`, `progress`, `messages`, `appointments`, `invoices`, `payments`, `integrations`. Nieuwe resourcegroepen worden bij de bijbehorende fase toegevoegd en in OpenAPI vastgelegd.
- REST met JSON. Resourcenamen in het Engels, meervoud, kebab-case in paden; velden in JSON in `camelCase` (voorstel; de databasekolommen blijven `snake_case`).
- De Control Plane (`apps/admin`) gebruikt dezelfde API; de routes voor platformbeheer staan onder een eigen prefix met eigen autorisatie (voorstel: `/api/v1/platform/...`, uitwerking in [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md)).

### 4.2 OpenAPI en versiebeheer

- De OpenAPI-specificatie wordt uit de NestJS-code gegenereerd en is de contractbron voor `packages/api-client` en voor de gegenereerde Swift- en Kotlin-clients van de native apps. CI controleert dat de specificatie actueel is en breaking changes zichtbaar maakt.
- Versie in het pad (`/api/v1`). Toevoegingen die achterwaarts compatibel zijn (nieuwe optionele velden, nieuwe endpoints) blijven binnen `v1`. Een breaking change krijgt `v2`, met een overgangsperiode waarin beide bestaan. Een gedeprecieerd endpoint krijgt een waarschuwingsheader.
- Omdat de gedeelde native apps in de winkels staan en gebruikers niet direct updaten, moet de API oudere appversies blijven ondersteunen. Het minimale ondersteuningsbeleid is een open punt (zie Open punten). Voorstel: de client meldt zijn appversie in een header, zodat de server een verplichte update kan afdwingen.

### 4.3 Validatie

Alle invoer wordt centraal aan de serverkant gevalideerd (Zod of DTO-validatie, zoals in 3.1 van het fundament) voordat de handler wordt bereikt. Onbekende velden worden geweigerd. Validatie in de frontend is een gebruikersgemak en geen beveiliging. Domeinregels (bijvoorbeeld tolerantiecontrole van een maaltijdalternatief) worden in de domeinlaag afgedwongen, niet alleen in DTO's.

### 4.4 Foutformaat (voorstel)

Alle fouten hebben dezelfde gestructureerde vorm, bijvoorbeeld volgens het patroon van RFC 9457 (problem details):

```json
{
  "type": "https://docs.livcoach.invalid/errors/validation_failed",
  "code": "validation_failed",
  "status": 422,
  "title": "De invoer is ongeldig.",
  "detail": "Eén of meer velden voldoen niet aan de eisen.",
  "requestId": "c3b2...",
  "errors": [{ "field": "quantityGrams", "code": "too_small", "message": "Moet groter zijn dan 0." }]
}
```

`code` is een stabiele, Engelstalige machinecode; `title` en `detail` zijn voor mensen en mogen worden gelokaliseerd. Er lekken geen interne details (stacktraces, SQL, bestaan van objecten in andere tenants). Een object van een andere tenant levert dezelfde `404 not_found` als een niet-bestaand object. Het domein `type` is een placeholder tot de domeinnaam is vastgesteld (zie [DECISIONS.md](DECISIONS.md)).

Statuscodes (voorstel): 400 ongeldige aanvraag, 401 niet geauthenticeerd, 403 geen recht of module uitgeschakeld, 404 niet gevonden (ook bij andere tenant), 409 conflict of idempotency-botsing, 422 validatiefout, 429 rate limit.

### 4.5 Paginering, filtering en sortering (voorstel)

Lijsten gebruiken cursorpaginering (`limit`, `cursor`), met een standaardlimiet en een maximum (bijvoorbeeld 25 en 100; definitieve waarden bij implementatie). Het antwoord bevat `items` en `nextCursor`. Sortering en filtering via expliciet toegestane queryparameters per endpoint. Totalen worden alleen op verzoek geleverd, omdat ze duur zijn.

### 4.6 Tenant-scoping

De tenant wordt altijd afgeleid uit de geauthenticeerde sessie, nooit uit een pad, query of body die de client kan manipuleren. Een `tenantId` in een request wordt genegeerd of geweigerd. Identifiers in paden en body's (bijvoorbeeld een `clientId`) worden altijd binnen de tenantcontext opgezocht; een gemanipuleerde identifier levert `404` (acceptatietest "API-aanroepen met gemanipuleerde identifiers geven geen toegang"). Uitwerking in paragraaf 5.

### 4.7 Rate limiting

Rate limiting werkt op twee niveaus: bij de ingress (grove bescherming per IP, zie [INFRASTRUCTURE.md](INFRASTRUCTURE.md)) en in de applicatie met Redis-tellers per IP, per gebruiker en per tenant. Authenticatie-endpoints (login, wachtwoordherstel, uitnodigingen) krijgen strengere limieten. Bij overschrijding volgt `429` met `Retry-After`. De concrete limieten worden bij P1 vastgesteld en zijn configureerbaar. Rate-limiteroverschrijdingen op authenticatie worden als `security_events` vastgelegd.

### 4.8 Module-entitlement-controle per endpoint

Elk endpoint hoort bij precies één module (`module_key`, uit `module_entitlements`). Een declaratieve decorator (voorstel: `@RequiresModule('nutrition')`) en een globale guard controleren of de module voor de tenant is ingeschakeld, vóór de handler wordt uitgevoerd. Een endpoint zonder module-declaratie is een fout die CI opvangt (test die alle routes doorloopt).

- Uitgeschakelde module: `403` met `code: module_disabled`, en dezelfde blokkade voor websocket-kanalen, workers en events. De gegevens blijven bewaard; uitschakelen is geen verwijderen.
- De trainer moet ongebruikte functionaliteit zelf kunnen uitschakelen (hoofdstuk 2.2 van het fundament). Voorstel: de effectieve toegang is de combinatie van de entitlement die de platformbeheerder toekent en een instelling van de onderneming; de uitwerking staat in [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md).
- Entitlements worden in Redis gecached met invalidatie via het event `subscriptions.entitlement.changed`. De databron blijft leidend.
- Naast moduletoegang volgt autorisatie per endpoint (RBAC en tenantpolicies, zie [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md)).

### 4.9 Idempotency-Key

Voor financiële en synchronisatieacties accepteert de API de header `Idempotency-Key` (UUID). Verplicht voor onder meer: een factuur definitief uitgeven, een creditnota uitgeven, een betaling registreren of toewijzen, het indienen van een uitgevoerde training (`workout_sessions`, `workout_set_logs`) en het indienen van voedingsdagboekregels vanuit een offline-synchronisatie.

Gedrag (voorstel):

- De sleutel geldt binnen de combinatie tenant + gebruiker + endpoint. Dezelfde sleutel met dezelfde inhoud levert het eerder opgeslagen antwoord op, zonder opnieuw uit te voeren.
- Dezelfde sleutel met afwijkende inhoud levert `409` (of `422`, vast te leggen bij implementatie). Een gelijktijdige tweede aanvraag terwijl de eerste loopt, levert `409` met `Retry-After`.
- Het idempotentieregister wordt in dezelfde databasetransactie vastgelegd als het effect, zodat er geen tussentoestand ontstaat.
- Bewaartermijn minimaal zolang een client kan blijven herhalen (voorstel: ten minste 24 uur, voor synchronisatie langer).
- Bij synchronisatieacties komt daar een door de client gegenereerde, stabiele identifier van de registratie bij, zodat een dubbele inzending ook zonder header geen dubbele registratie oplevert (acceptatietest "Dubbele inzendingen veroorzaken geen dubbele trainingsregistraties").
- Voor betalingen komt externe idempotentie bij: een betaalmelding van een provider wordt op de externe referentie ontdubbeld (acceptatietest "Dubbele betaalmeldingen veroorzaken geen dubbele verwerking"; uitwerking in [FINANCE_ARCHITECTURE.md](FINANCE_ARCHITECTURE.md)).

### 4.10 Volgorde van de requestverwerking

1. Ingress: TLS, grove rate limiting.
2. Request-ID en logcontext.
3. Rate limiting in de applicatie.
4. Authenticatie: sessie valideren, actor bepalen.
5. Tenantcontext opzetten uit de sessie (paragraaf 5).
6. Autorisatie: RBAC en tenantpolicies.
7. Module-entitlement.
8. Validatie van invoer.
9. Idempotentiecontrole (waar vereist).
10. Handler binnen een tenanttransactie.
11. Gestructureerd antwoord of foutformaat.

## 5. Tenantcontext door de hele request

Tenantisolatie in LivCoach rust op drie onafhankelijke lagen: tenant-ID op alle ondernemingsgebonden gegevens, RLS in de database en server-side autorisatie. Deze paragraaf beschrijft de applicatielaag; de databasekant staat in [DATABASE_DESIGN.md](DATABASE_DESIGN.md), de sessie- en loginkant in [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md).

### 5.1 Van sessie naar request-context

1. De client authenticeert zich binnen één onderneming; het account is tenantgebonden (combinatie onderneming + e-mailadres is uniek). De sessie legt de `tenant_id` vast en de client kan die niet wisselen.
2. Een globale authenticatieguard valideert de sessie en bepaalt het actortype: tenantgebruiker, platformbeheerder of systeem (worker).
3. Een request-context (in Node via `AsyncLocalStorage`, bijvoorbeeld met `nestjs-cls`) bevat `tenantId`, `userId`, `sessionId`, rollen, `actorType` en `requestId`. Alleen de guard zet de context; handlers lezen hem alleen.
4. Code die buiten een request draait (workers, geplande taken) bouwt dezelfde context uit de jobpayload.

### 5.2 Van request-context naar databasetransactie

Elke databasetoegang van een tenantgebonden gebruiker loopt via één gedeelde tenanttransactie: een wrapper om Prisma die binnen één transactie de tenant zet (in PostgreSQL via `set_config(..., true)`, het equivalent van `SET LOCAL`) en daarna pas de query's van de handler uitvoert. De RLS-policies in de database lezen die waarde. De details (rolnaam, instellingsnaam, policies, gedrag bij connection pooling in transaction mode) staan in [DATABASE_DESIGN.md](DATABASE_DESIGN.md).

Consequenties voor de applicatielaag:

- De applicatie verbindt met een niet-eigenaar databaserol, zodat RLS niet kan worden omzeild.
- Een query buiten de wrapper heeft geen tenantwaarde en levert dankzij standaard-weigeren geen rijen op en geen schrijfrechten. Het is een fout, geen datalek. Een lintregel of runtimecontrole verbiedt het direct gebruiken van de ruwe Prisma-client buiten de wrapper (voorstel).
- Langlopende externe aanroepen (HTTP, S3) horen buiten de transactie te staan om verbindingen niet te blokkeren.
- Tabellen zonder `tenant_id` (voedingslaag 1 en 2, `permissions`, `subscription_plans`) worden zonder tenantwaarde benaderd; schrijftoegang daartoe heeft alleen de platformrol.
- Platformbeheerders hebben een eigen actortype en eigen sessies, en geen leesrecht op klantdossiers (zie [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md)).

### 5.3 Autorisatie in de applicatielaag

RLS is het vangnet, niet de enige controle. Elk endpoint controleert server-side rol, tenantpolicy en module-entitlement (paragraaf 4.8). Objectniveau-regels (een klant ziet alleen eigen gegevens; wat een klant van zijn voortgang mag zien volgt uit `progress_visibility`) horen in de domeinlaag van de betreffende module.

### 5.4 Workers en events

Een job draagt `tenantId` en bouwt dezelfde tenanttransactie op. Een worker leidt de tenant nooit af uit gegevens van een andere tenant. Platformbrede jobs (bijvoorbeeld voedingsimports in laag 2) draaien met de platformcontext en schrijven nooit in tenantgebonden tabellen zonder tenantwaarde.

### 5.5 Logging en tracing

`tenantId`, `userId` en `requestId` komen in elke logregel en elke trace. Er worden geen persoonsgegevens, gezondheidsgegevens, tokens of wachtwoorden gelogd (zie [SECURITY_PRIVACY.md](SECURITY_PRIVACY.md)).

## 6. Realtime (WebSocket)

Chat en pushmeldingen vallen na de kern-MVP (zie [ROADMAP.md](ROADMAP.md)). De architectuur houdt er wel rekening mee:

- Een WebSocket-gateway binnen `apps/api`, geautoriseerd bij de handshake met dezelfde sessie als REST. De tenant en de rechten volgen uit de sessie, niet uit client-input.
- Kanalen zijn tenant- en gespreksgebonden (voorstel: `tenant:{tenantId}:conversation:{conversationId}`); abonneren vereist een autorisatiecontrole op deelname aan het gesprek.
- Meerdere API-replicas delen events via Redis (pub/sub-adapter).
- WebSocket is een kanaal voor signalering en niet de bron van waarheid: berichten worden via REST opgeslagen; na een verbindingsverlies herstelt de client via REST. Dat sluit aan bij de eis van betrouwbare berichten.
- De module-entitlement geldt ook voor het realtime kanaal.

## 7. Bestandsopslag

- S3-compatible, self-hosted object storage. De concrete oplossing is een open punt voor P0/P1 en wordt vastgelegd in [DECISIONS.md](DECISIONS.md); de applicatie spreekt alleen de S3-interface, zodat de keuze vervangbaar blijft.
- Alle gevoelige bestanden zijn privé. De database bevat metadata en verwijzingen (`file_assets`, `file_access_grants`), nooit openbare bestandslocaties.
- Toegang loopt altijd via de API: de applicatie controleert tenant, rol en eigendom (en `file_access_grants` waar van toepassing) en geeft dan een kortlevende ondertekende URL uit. De levensduur is kort (voorstel: seconden tot enkele minuten; definitief in [SECURITY_PRIVACY.md](SECURITY_PRIVACY.md)).
- Objectsleutels bevatten de tenant als prefix (voorstel: `tenants/{tenantId}/...`) en zijn niet raadbaar. De bucket is niet publiek bereikbaar; storage is alleen bereikbaar via geautoriseerde services (netwerkregels in [INFRASTRUCTURE.md](INFRASTRUCTURE.md)).
- Uploads: een door de API uitgegeven ondertekende upload met vastgelegd type en grootte, gevolgd door een bevestiging; een bestand is pas "beschikbaar" na de controle door de worker (zie hieronder, P2.1).
- Versiebeheer en backups van objecten volgen [INFRASTRUCTURE.md](INFRASTRUCTURE.md). Het verwijderen van bestanden bij gegevensverwijdering loopt via `data_deletion_jobs`.
- Elk bestand wordt met ClamAV gescand voordat het beschikbaar komt (D-132).

## 8. Observability

| Onderdeel | Technologie | Toepassing |
|---|---|---|
| Metrics | Prometheus, dashboards in Grafana | Request-rate, fouten en latentie per route; queue-diepte en jobfouten; databaseverbindingen; Redis; entitlement- en idempotentietreffers |
| Logging | Loki | Gestructureerde JSON-logs met `requestId`, `tenantId`, `userId`; geen persoonsgegevens of gezondheidsgegevens |
| Tracing | OpenTelemetry | Doorlopende trace van request naar database en naar workers; `traceparent` meegegeven in jobmetadata en events |
| Health | `/health` (aanwezig vanaf P0), later aparte liveness en readiness | Kubernetes-probes; readiness controleert database en Redis |

Opmerkingen: tenant-ID als metriclabel verhoogt de cardinaliteit; gebruik het spaarzaam (voorstel: alleen in logs en traces, niet in standaard Prometheus-labels). Alerts voor dead-letter-queues, mislukte backups, mislukte restoretests en stijgende foutpercentages worden uitgewerkt bij P9 en in [INFRASTRUCTURE.md](INFRASTRUCTURE.md).

## 9. Teststrategie

Elke module moet zelfstandig testbaar zijn (regel 10). Lagen:

1. **Unit-tests per module** (Vitest): domeinregels, berekeningen (zoals de voedingsengine), policies, mapping. Zonder database of netwerk waar mogelijk; `packages/domain` is volledig puur testbaar.
2. **Integratietests met een echte PostgreSQL** (en Redis waar nodig): geen database-mocks voor repositories en tenantisolatie. De tests draaien met dezelfde niet-eigenaar rol en dezelfde migraties als productie, zodat RLS daadwerkelijk wordt geraakt.
3. **Verplichte tenantisolatietests** (uit hoofdstuk 7.1), bij elke fase geldend voor nieuwe tenantgebonden tabellen en endpoints:
   - gebruiker A kan geen klant van B opvragen;
   - gebruiker A kan geen bestanden van B openen;
   - API-aanroepen met gemanipuleerde identifiers geven geen toegang;
   - database-RLS voorkomt ongeautoriseerde toegang, ook bij rechtstreekse query's met de applicatierol zonder of met een verkeerde tenantwaarde.
   Aanvullend (voorstel): een catalogustest die controleert dat elke tabel met `tenant_id` RLS heeft ingeschakeld en afgedwongen, en dat elke tabel zonder `tenant_id` expliciet als platformbreed is gemarkeerd. Een nieuwe tenanttabel zonder policy laat CI falen (regel 4).
4. **Contracttests** op de OpenAPI-specificatie; test dat elk endpoint een module-declaratie en een autorisatiedeclaratie heeft.
5. **Migratietests** met rollbackstrategie (regel 9), met migraties op een kopie van het vorige schema.
6. **Eventtests**: outbox-relay, dubbele aflevering, herstart tijdens verwerking.
7. **Architectuurtests**: modulegrenzen en cycli (paragraaf 2.2).
8. **End-to-end- en acceptatietests** per fase, volgens [ROADMAP.md](ROADMAP.md).

CI draait lint, typecheck, test en build op elke pull request en op `main`. Een fase is pas gereed als de bijbehorende acceptatietests slagen.

## 10. Wat bewust niet

- **Geen Supabase** of andere externe backenddienst in het productontwerp. Backend en autorisatie worden zelf op PostgreSQL gebouwd.
- **Geen microservices** in de eerste versie: één backenddeployment, één centrale database, gescheiden domeinlogica.
- **Geen AI-functionaliteit**, geen websitebuilder, geen aparte branded apps (hoofdstuk 8 van het fundament).
- Geen businesslogica in de frontends (regel 5 en 6).

### 10.1 Pad naar latere afsplitsing

De modulaire monoliet is zo ingericht dat een module later kan worden afgesplitst zonder herschrijving van het platform:

- Modules communiceren alleen via publieke interfaces en events; die interfaces zijn de latere servicegrens.
- Geen gedeelde tabellen en geen cross-module joins; verwijzingen zijn identifiers.
- Workers draaien al als afzonderlijk deploybare eenheid (`services/workers`).
- Voorstel ter voorbereiding: groepeer de tabellen per module in een eigen PostgreSQL-schema, zodat eigendom zichtbaar is en een latere databasesplitsing eenvoudiger wordt. Dit is niet in het fundament vastgesteld.
- Waarschijnlijke eerste kandidaten (voorstel): Integrations, Notifications en Reporting, vanwege afwijkende belasting en foutgedrag. Afsplitsen gebeurt alleen op grond van gemeten noodzaak en na vastlegging in [DECISIONS.md](DECISIONS.md) (regel 1).

## Open punten

1. Besloten (D-124): `audit_logs` en `security_events` bij Audit.
2. Besloten (D-124): `data_export_jobs` en `data_deletion_jobs` bij Privacy.
3. **Eigenaar van `accounting_integrations` en `external_invoice_mappings`**: Integrations (zoals hier voorgesteld) of Finance.
4. **SaaS-facturatie aan ondernemingen** (Control Plane "Facturatie"): het fundament noemt het onderdeel, maar kent het geen module of tabel toe. Hergebruik van Finance of een afzonderlijk onderdeel in Subscriptions is open.
5. **Naam en kolommen van de outbox- en idempotentietabellen**: `outbox_events` is gebouwd en staat in [DATABASE_DESIGN.md](DATABASE_DESIGN.md) §11 (P1.2). `idempotency_keys` volgt nog.
6. **Foutformaat, paginering, statuscodes en veldnaamconventie** (paragraaf 4): voorstellen, nog niet vastgesteld.
7. **Ondersteuningsbeleid voor oudere appversies** en het mechanisme voor verplichte updates.
8. **Rol van `packages/domain`** en de keuze voor schema's per module in PostgreSQL (paragraaf 1.2 en 10.1).
9. Antivirusscan besloten: ClamAV (D-132). Levensduur van ondertekende URL's vastgesteld in P2.1: upload 300 s, download 60 s ([SECURITY_PRIVACY.md](SECURITY_PRIVACY.md) §4.1).
10. Object storage besloten: SeaweedFS (D-105). Open: Redis-persistentie; zie [DECISIONS.md](DECISIONS.md) en [INFRASTRUCTURE.md](INFRASTRUCTURE.md).
11. **Entitlement per onderneming versus uitschakeling door de trainer**: de combinatie is een voorstel (paragraaf 4.8).

## Zoals gebouwd (P1.3)

Paragrafen 4.8 (entitlement-controle per endpoint) en 4.9 (Idempotency-Key) zijn geïmplementeerd zoals beschreven in [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md) §13. Paginering (4.5): cursor-gebaseerd op uuidv7-id, parameters `limit` (standaard 25, maximaal 100) en `cursor` (base64url); antwoord `{ items, nextCursor }` (optioneel `total` bij `includeTotal=true`). Modules: `access-control`, `subscriptions`, `tenants`.

## Zoals gebouwd (P1.4)

**Control Plane (`apps/admin`).** Next.js App Router, volledig client-side gerenderd; alle gegevens via de API, geen businesslogica en geen berekeningen in de frontend. Pagina's: inloggen (wachtwoord + TOTP), dashboard (aantallen per status), ondernemingen (lijst met zoeken en filter, aanmaken met live huisstijlvoorbeeld en `Idempotency-Key`, detail met status, abonnement, modules, huisstijl en accounts), abonnementsplannen en een audit- en beveiligingslog met filters. Neutrale, toegankelijke UI (toetsenbord, labels, zichtbare focus, `lang="nl"`); het platformmerk bestaat nog niet. Verbinding: browser naar dezelfde oorsprong, een transparante proxy naar de API en tokens in HttpOnly-cookies (D-129, [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md) §14). Beveiligingsheaders via `next.config.ts` (`frame-ancestors 'none'`, `nosniff`, `Referrer-Policy: same-origin`, `no-store`); een volledige CSP met nonce volgt zodra het platformmerk en de scripts vastliggen.

**API-client.** `packages/api-client` bevat de typed `PlatformClient` (cookiemodus, CSRF-header, verversen bij 401 met één vlucht en een Web Lock, foutafhandeling) en `API_OPERATIONS`; een integratietest controleert dat elke operatie in de OpenAPI-specificatie (`/api/v1/docs-json`) staat. De typen zijn handmatig onderhouden; genereren uit de specificatie is een mogelijke verbetering zodra het aantal operaties groeit. De apps (Swift/Kotlin) gebruiken de specificatie zelf (D-080).

**Dev-seed.** `pnpm --filter @livcoach/api dev:seed` maakt lokaal een platformbeheerder, een ontwikkelplan en een voorbeeldonderneming met placeholderwaarden aan en weigert een niet-lokale database.

## Zoals gebouwd (P2.1): Files

**Module `files`** (kernmodule, geen entitlement). Eigenaar van `file_assets` en `file_access_grants`; andere modules verwijzen met een identifier en roepen de service aan, ze raken de tabellen niet aan. De poort `OBJECT_STORAGE` (API) en `StoragePort` en `VirusScannerPort` (workers) houden S3 en ClamAV achter een adapter (regel 8).

**Endpoints** (`/api/v1`): `POST /files/uploads`, `POST /files/:id/complete`, `GET /files/:id` (status), `POST /files/:id/download-url`, `GET|POST /files/:id/grants`, `DELETE /files/:id/grants/:grantId`. Platform: `POST /platform/tenants/:tenantId/logo/uploads`, `POST .../logo/uploads/:fileId/complete`, `GET .../logo/uploads/:fileId`, `PUT /platform/tenants/:tenantId/logo`, `DELETE /platform/tenants/:tenantId/logo`. Publiek: `GET /public/tenants/:tenantId/logo/:fileId`. Rechten: `files.files.upload`, `files.files.read`, `files.files.read_all`, `files.grants.manage` (owner standaard; trainer geen).

**Levenscyclus.** `pending_upload` naar `scanning` naar `available` of `rejected`, en `deleted`. De databasetrigger `file_assets_guard` maakt eigenaar, doel, sleutel, type en grootte onveranderlijk en laat alleen deze overgangen toe.

**Events** (outbox, [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md) §13.2): `files.file.scan_requested` (API naar de worker; relay zet er een BullMQ-job `file-scan` van met `jobId` gelijk aan het event-id), `files.file.available`, `files.file.rejected` en `files.file.deleted` (naar de queue `file-purge`, die het object verwijdert). De worker doet tenantwerk via `AppDatabase.withTenant` met de onderneming uit het event; de relay-rol `livcoach_worker` blijft zonder tabelgrants.

**Logo-koppeling.** Tenants kent Files niet. `tenant_branding.logo_file_id` verwijst met een samengestelde sleutel `(tenant_id, logo_file_id)` naar `file_assets`; een trigger weigert alles behalve een beschikbaar logobestand van dezelfde onderneming. De Control Plane-route (`LogoService`) werkt uitsluitend met de platformdatabase (bestand: smalle policy op `tenant_logo`; koppeling: `BrandingService`) en gebruikt `APP_DATABASE` nooit; `TenantBrandingService` leest de eigen branding in de tenantcontext. Foutmelding `422 invalid_logo`.

## Zoals gebouwd (P2.4): Trainer Web

`apps/web` (Next.js standalone) is één origin per onderneming (`<slug>.<basisdomein>`). Rewrites (D-129) sturen `/api/v1/{auth,tenant,crm,scheduling,privacy,public}` naar `API_INTERNAL_URL` (build-time, ARG in `Dockerfile.web`). Omgevingsvariabelen: `TRAINER_WEB_BASE_DOMAIN` (standaard `localhost`), `API_INTERNAL_URL`, `S3_PUBLIC_BASE` (API). Route handler `/storage/[...path]` stuurt ondertekende upload- en downloadverzoeken door naar de opslag met de publieke host als `X-Forwarded-Host`, zodat de handtekening klopt; in productie routeert de ingress `/storage/` per ondernemingshost naar de opslag. Typed client: `TenantClient` in `@livcoach/api-client` met `TENANT_API_OPERATIONS` (pad/methode-tests en OpenAPI-vergelijking). Nieuw endpoint: `GET /tenant/access`. Playwright-rooktest in `apps/web/e2e` (eigen API, workers, mailsink).

## Zoals gebouwd (P2.5): Privacy

Module `privacy` (`apps/api/src/modules/privacy`): `ExportService` en `ExportRunner` (bouwt de ZIP in het API-proces via de `ClientDataPort`s; claim met compare-and-set), `DeletionService`, eigen ZIP-schrijver en samenvatting-HTML. Bestandsopslag via `FileService` (`putGeneratedObject`, `discardObject`). Verwijderen, afronden en laten verlopen gebeurt in `services/workers` (`runPrivacyTick`) via `WorkerDatabase` (`runNextDeletionJob`, `finalizeDeletionJobs`, `expireExportJobs`). Endpoints onder `/api/v1/privacy/` (exports, deletions, download-url, cancel; POST met Idempotency-Key). Trainer Web: rewrite voor `/api/v1/privacy/*` en tab Privacy in het klantdossier. Tijden zijn instelbaar met `PRIVACY_EXPORT_TTL_SECONDS`, `PRIVACY_DELETION_DELAY_SECONDS` en `PRIVACY_POLL_MS`.

## Ontwerp (P3.1): Training, oefeningendatabase

Status: gebouwd in P3.1. Tabellen en regels: [DATABASE_DESIGN.md](DATABASE_DESIGN.md) §19; rechten: [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md) §19; criteria: [FUNCTIONAL_DESIGN.md](FUNCTIONAL_DESIGN.md) TR-09 e.v.

**Module en grenzen.** Module `training` (`apps/api/src/modules/training`, module key `training`); in P3.1 eigenaar van de vijf oefeningtabellen. Hangt af van Files (`FileService`, alleen via de publieke interface) en Identity (`IdentityService.isActiveStaff` voor `created_by`); raakt `file_assets` niet rechtstreeks aan. De resourcegroep `exercises` uit §4.1 krijgt, net als `crm/` en `scheduling/`, het modulevoorvoegsel: `/api/v1/training/exercises` (zo is elke route aan precies één module gebonden). Alle routes: `@RequiresModule('training')` en een recht uit `training.exercises.read|write`; de onderneming komt uit de sessie. Alleen personeelssessies (trainer, eigenaar); geen klant- en geen platformroute in P3.1.

**Conventies.** Cursorpaginering (§4.5): `limit` (standaard 25, maximaal 100), `cursor` (base64url van `(name_normalized, id)`; een ongeldige cursor is 400 `invalid_cursor`), antwoord `{ items, nextCursor }`, `includeTotal=true` voegt `total` toe. Veldnamen in camelCase, identifiers UUID, tijden ISO 8601 UTC. Foutvorm volgens §4.4 (`code`, `title`, `detail`, per veld `errors`). Een onbekende oefening, of een oefening van een andere onderneming, is 404 `not_found`.

**Idempotentie.** `POST /training/exercises` en `POST .../media` accepteren een optionele `Idempotency-Key` (UUID; §4.9 en [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md) §13.4: zelfde sleutel en inhoud geeft het eerste antwoord zonder tweede effect, zelfde sleutel met andere inhoud 409, bewaartermijn 24 uur). De overige schrijfacties zijn van nature herhaalbaar: `PATCH` en `PUT` met dezelfde inhoud geven hetzelfde resultaat, `archive` en `restore` op een oefening die al in die toestand is geven 200 zonder wijziging en zonder tweede auditregel, `DELETE` van een niet meer bestaande mediaregel is 404. Bij `POST .../media` bewaart de sleutel alleen de mediaregel: de ondertekende upload-URL wordt na de commit gemaakt, ook bij een herhaling (telkens een verse URL, nooit in `idempotency_keys`; SECURITY_PRIVACY.md §6).

**Representaties.**

- *Oefening (lijst en detail)*: `id`, `name`, `instructions` (of `null`), `status` (`active`, `archived`), `archivedAt`, `scope` (`tenant`; `platform` is voorbehouden aan een latere basisset, D-137, en in P3 nooit aanwezig), `muscleGroups` (`[{ muscleGroup, role }]`, `role` `primary` of `secondary`), `equipment` (`[code]`), `mediaCount`, `alternativesCount`, `createdAt`, `updatedAt`. Het detail voegt `media` en `alternatives` toe.
- *Media*: `id`, `kind` (`image`, `video`), `caption`, `position`, `contentType`, `sizeBytes`, `status` (de status van het bestand: `pending_upload`, `scanning`, `available`, `rejected`) en bij `rejected` `rejectionReason` (de scanuitkomst, nooit de virusnaam).
- *Alternatief*: `id`, `alternativeExerciseId`, `name`, `status` (van het alternatief), `position`, `note`.

**Endpoints** (`/api/v1/training`).

| Methode en pad | Recht | Doel |
|---|---|---|
| `GET /classification` | read | De toegestane codes voor `muscleGroup` en `equipment`, de mediagrenzen (typen, maximale grootte, maximum per oefening) en het maximum aantal alternatieven. De native apps hebben hiervoor geen TypeScript-pakket (D-080). |
| `GET /exercises` | read | Lijst. Query: `q` (zoektekst, ten hoogste 100 tekens, op genormaliseerde naam), `muscleGroup` en `equipment` (kommagescheiden, één of meer codes; binnen één parameter geldt "een van", tussen parameters "en"), `status` (`active` standaard, `archived`, `all`), `limit`, `cursor`, `includeTotal`. Vaste sortering: naam oplopend. |
| `POST /exercises` | write | Aanmaken. Body: `name` (verplicht, 1 tot 120), `instructions` (hoogstens 10.000), `muscleGroups` (hoogstens 12, per spiergroep één rol, standaard `primary`), `equipment` (hoogstens 12). 201 met de oefening. `Idempotency-Key` optioneel. |
| `GET /exercises/:exerciseId` | read | Detail met media en alternatieven. Ook gearchiveerde oefeningen zijn leesbaar. |
| `PATCH /exercises/:exerciseId` | write | Wijzigt `name`, `instructions` (`null` wist), `muscleGroups` en `equipment` (aanwezig betekent: vervang de hele set). Een lege body is 422. |
| `POST /exercises/:exerciseId/archive` | write | Archiveert (regel 7: nooit verwijderen). Bestaande schemaversies en registraties blijven ernaar verwijzen. |
| `POST /exercises/:exerciseId/restore` | write | Zet terug naar `active`; 409 `exercise_name_taken` als de naam intussen bezet is. |
| `GET /exercises/:exerciseId/alternatives` | read | De vastgelegde alternatieven in volgorde (D-138, D-141). |
| `PUT /exercises/:exerciseId/alternatives` | write | Vervangt de lijst. Body: `items` (hoogstens 10, volgorde is `position`): `[{ alternativeExerciseId, note? }]`. Elk alternatief moet een actieve oefening van dezelfde onderneming zijn, niet de oefening zelf, en komt niet dubbel voor. |
| `POST /exercises/:exerciseId/media` | write | Registreert een mediabestand en geeft de upload-URL terug. Body: `filename`, `contentType`, `sizeBytes`, `caption?`. 201 met `{ media, upload }` (zelfde uploadvorm als `POST /files/uploads`). `Idempotency-Key` optioneel. |
| `POST /exercises/:exerciseId/media/:mediaId/complete` | write | Meldt de upload als voltooid; de worker scant. 200 met de media. |
| `PATCH /exercises/:exerciseId/media/:mediaId` | write | Wijzigt `caption` en `position`. |
| `DELETE /exercises/:exerciseId/media/:mediaId` | write | Verwijdert de mediaregel en markeert het bestand als verwijderd (Files ruimt het object op). 204. |
| `POST /exercises/:exerciseId/media/:mediaId/download-url` | read | Ondertekende URL van minuten, alleen als het bestand `available` is. Audit; de URL wordt niet gelogd. |

**Fouten.**

| Status | `code` | Wanneer |
|---|---|---|
| 400 | `invalid_cursor` | Cursor onleesbaar of niet van deze lijst. |
| 401 / 403 | (standaard) / `forbidden`, `module_disabled` | Geen sessie; ontbrekend recht of klantaccount; module uitgeschakeld voor de onderneming. |
| 404 | `not_found` | Oefening, mediaregel of bestand bestaat niet, of hoort bij een andere onderneming (niet te onderscheiden). |
| 404 | `not_found` | Ook een schrijfactie (wijzigen, archiveren, terugzetten) op een platformrij (`tenant_id` leeg): voor een onderneming is die alleen-lezen en dus een onbekende oefening. |
| 409 | `exercise_name_taken` | Een actieve oefening met dezelfde genormaliseerde naam bestaat al (aanmaken, hernoemen, terugzetten). |
| 409 | `exercise_archived` | Wijzigen van een gearchiveerde oefening of van haar media, spiergroepen, materiaal of alternatieven; eerst terugzetten. |
| 409 | `file_not_available` | Download-URL voor een bestand dat nog niet `available` is. |
| 409 | `idempotency_conflict` | Zelfde `Idempotency-Key` met andere inhoud, of een gelijktijdige tweede aanvraag (met `Retry-After`). |
| 422 | `validation_failed` | Lengte of type van een veld, lege body, dubbele spiergroep of dubbel materiaal. |
| 422 | `invalid_classification` | Onbekende code voor `muscleGroup` of `equipment`. |
| 422 | `invalid_alternative` | Zelfverwijzing, gearchiveerd of onbekend alternatief (ook als het bij een andere onderneming hoort: hetzelfde antwoord, geen lek), dubbele regel of meer dan 10. |
| 422 | `file_type_not_allowed`, `file_too_large` | Mediabestand buiten de lijst voor het doel `exercise_media` (D-140). |
| 422 | `media_limit_reached` | Meer dan 10 mediaregels bij één oefening. Een regel met een afgewezen of nooit afgeronde upload telt mee tot de trainer hem verwijdert. |
| 429 | `rate_limited` | Algemene limiet (§4.7). |

De databaseconstraints (naam, 10-grens, tenantgelijkheid) zijn het vangnet; de API vertaalt hun SQLSTATE naar bovenstaande codes, zodat gelijktijdige aanvragen niet tot een 500 leiden.

**Events (outbox).** Alleen die van Files voor media (`files.file.scan_requested`, `files.file.available`, `files.file.rejected`, `files.file.deleted`); Training schrijft in P3.1 zelf geen domeinevents.

**OpenAPI.** Alle routes en DTO's staan in de specificatie met voorbeelden; de native apps gebruiken die in P3.3 voor de klantroutes.

## Ontwerp (P3.2): Training, schema's en templates

Status: ontwerp, nog niet gebouwd. De keuzes D-143 tot en met D-148 zijn vastgesteld door de opdrachtgever op 2026-12-11. Tabellen en regels: [DATABASE_DESIGN.md](DATABASE_DESIGN.md) §20; rechten: [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md) §20; criteria: [FUNCTIONAL_DESIGN.md](FUNCTIONAL_DESIGN.md) TR-18 e.v. en §13.

**Module en grenzen.** Dezelfde module `training`; eigenaar van de zes tabellen uit §20. Hangt in P3.2 af van Training zelf (de oefeningen uit P3.1, binnen de module) en van Identity (`IdentityService.isActiveStaff` voor `created_by`); raakt geen Files-, CRM- of Scheduling-tabel aan. Routes: `/api/v1/training/plans` en `/api/v1/training/templates` (de bron noemt `/workout-plans`; het modulevoorvoegsel volgt de keuze bij P3.1). Alle routes: `@RequiresModule('training')` en `training.plans.read|write`; de onderneming komt uit de sessie. Alleen personeelssessies; geen klant- en geen platformroute (de klantroutes komen met P3.3). Businesslogica (publiceren, kopiëren, valideren) staat in de API en de database, nooit in de frontend (regel 5).

**Conventies.** Zoals P3.1: cursorpaginering (§4.5; `limit` standaard 25, maximaal 100, `cursor`, `includeTotal`; antwoord `{ items, nextCursor }`; ongeldige cursor 400 `invalid_cursor`), camelCase, UUID's, ISO 8601 UTC, foutvorm §4.4. Lijsten van schema's en templates sorteren op `(name_normalized, id)` (cursor daarvan); de lijst van versies op `versionNo` aflopend met het concept bovenaan (cursor `(draft eerst, versionNo, id)`). Een onbekend object, of een object van een andere onderneming, is 404 `not_found`. Een `planId` of `templateId` in het pad dat niet bij het genoemde `versionId` hoort, is ook 404.

**Representaties.**

- *Schema of template (lijst)*: `id`, `name`, `description`, `status` (`active`, `archived`), `archivedAt`, `currentVersion` (`{ id, versionNo, publishedAt }` of `null`), `hasDraft`, `createdAt`, `updatedAt`.
- *Schema of template (detail)*: de lijstvelden plus `draftVersion` (`{ id, revision, updatedAt }` of `null`) en `copiedFrom` (de herkomst van de eerste versie: `{ kind: template|plan, id, name, versionNo }` of `null`; de naam is de huidige naam).
- *Versie (samenvatting)*: `id`, `status` (`draft`, `published`), `versionNo` (`null` bij een concept), `revision`, `changeNote`, `publishedAt`, `publishedBy` (`{ id, displayName }`), `createdAt`, `counts` (`{ days, exercises, sets }`).
- *Versie (inhoud)*: de samenvatting plus `days`: `[{ id, position, name, notes, exercises: [{ id, position, exerciseId, exerciseName, currentName, exerciseArchived, notes, sets: [{ id, position, targetRepsMin, targetRepsMax, targetDurationSeconds, targetWeightKg, targetRpe, restSeconds }] }] }]`. `exerciseName` is de snapshot (D-142), `currentName` de naam van de oefening nu, `exerciseArchived` markeert een regel die niet gepubliceerd kan worden (D-147). Gewicht is een getal in kilogrammen, RPE een getal 1 tot 10 in stappen van 0,5.

**Endpoints** (`/api/v1/training`). Alles onder `/plans/:planId` bestaat identiek onder `/templates/:templateId`; de verschillen staan onderaan.

| Methode en pad | Recht | Doel |
|---|---|---|
| `GET /plans` | read | Lijst. Query: `q` (zoektekst, hoogstens 100 tekens, op genormaliseerde naam), `status` (`active` standaard, `archived`, `all`), `limit`, `cursor`, `includeTotal`. Sortering: naam oplopend. |
| `POST /plans` | write | Maakt een schema met een leeg concept. Body: `name` (verplicht, 1 tot 120), `description` (hoogstens 2000). 201 met het detail. `Idempotency-Key` optioneel. |
| `GET /plans/:planId` | read | Detail. Ook gearchiveerde schema's zijn leesbaar. |
| `PATCH /plans/:planId` | write | Wijzigt `name` en `description` (`null` wist). Toegestaan voor een actief schema; een lege body is 422. |
| `POST /plans/:planId/archive` | write | Archiveert (regel 7). Een bestaand concept blijft staan, alleen-lezen. Al gearchiveerd: 200 zonder wijziging en zonder tweede auditregel. |
| `POST /plans/:planId/restore` | write | Zet terug naar `active`. Al actief: 200 zonder wijziging. |
| `GET /plans/:planId/versions` | read | Lijst van versies (samenvattingen), gepagineerd. |
| `POST /plans/:planId/versions` | write | Maakt een nieuw concept als kopie van de huidige gepubliceerde versie (of leeg als er nog geen is; `copied_from_version_id` wijst naar de bron). 201 met de versie. 409 `draft_exists` als er al een concept is (de `detail` noemt het `versionId`); 409 `plan_archived`. `Idempotency-Key` optioneel. |
| `GET /plans/:planId/versions/:versionId` | read | Versie met inhoud. Ook een concept en gearchiveerde schema's. |
| `PUT /plans/:planId/versions/:versionId/content` | write | **Vervangt de hele inhoud van een concept** (D-146). Body: `expectedRevision` (verplicht), `changeNote` (hoogstens 500, optioneel) en `days` (hoogstens 14; de volgorde in de lijst is de volgorde; per dag `name` 1 tot 80, `notes`, `exercises` (hoogstens 30, `exerciseId`, `notes`, `sets` (hoogstens 20, de velden uit de representatie))). Id's van dagen, oefeningen en sets worden door de server gemaakt; clientid's in de body worden genegeerd. Een lege `days`-lijst is toegestaan (concept in opbouw). 200 met de versie en de nieuwe `revision`. Alles of niets in één transactie. |
| `POST /plans/:planId/versions/:versionId/publish` | write | Publiceert het concept. Body: `expectedRevision` (verplicht) en `changeNote` (optioneel, overschrijft). 200 met de gepubliceerde versie (nieuw `versionNo`, `currentVersion` van het schema). Is de versie al gepubliceerd: 200 met die versie, zonder wijziging en zonder tweede auditregel. |
| `DELETE /plans/:planId/versions/:versionId` | write | Gooit een concept weg. 204. Een gepubliceerde versie: 409 `version_published`. |
| `POST /plans/:planId/save-as-template` | write | Kopieert een gepubliceerde versie (body `versionId`, standaard de huidige) naar een **nieuwe template** met een concept. Body: `name` (standaard de schemanaam), `description` (optioneel). 201 met de template. 409 `no_published_version` als het schema niets gepubliceerd heeft. `Idempotency-Key` optioneel. |

Verschillen voor templates: `/templates/:templateId/...` in plaats van `/plans/:planId/...`; in plaats van `save-as-template` bestaat `POST /templates/:templateId/copy-to-plan` (body `name` (standaard de templatenaam), `description` (optioneel), `versionId` (standaard de huidige gepubliceerde versie); maakt een **nieuw schema** met een concept dat de inhoud kopieert; 201 met het schema; 409 `no_published_version`; `Idempotency-Key` optioneel). `GET /classification` (P3.1) wordt aangevuld met de planlimieten (`maxDays`, `maxExercisesPerDay`, `maxSetsPerExercise`, de lengtegrenzen, bereiken van gewicht, RPE en rust) voor de native apps (D-080).

**Idempotentie.** Optionele `Idempotency-Key` (UUID; §4.9 en [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md) §13.4: zelfde sleutel en inhoud geeft het eerste antwoord zonder tweede effect, andere inhoud 409, bewaartermijn 24 uur) op de aanmaakacties die anders een tweede object geven: `POST /plans`, `POST /templates`, `POST .../versions`, `save-as-template` en `copy-to-plan`. De overige schrijfacties zijn van nature herhaalbaar: `PATCH` met dezelfde inhoud geeft hetzelfde resultaat; `PUT .../content` met een achterhaalde revisie geeft 409 `revision_conflict`, tenzij de inhoud al gelijk is aan de huidige (dan 200 zonder verhoging van de revisie, zodat een herhaalde aanvraag na een netwerkfout niet faalt); `archive`, `restore` en `publish` op iets dat al in die toestand is geven 200 zonder wijziging, `DELETE` van een niet meer bestaand concept is 404.

**Entitlement en recht.** `@RequiresModule('training')` (403 `module_disabled`) en per route `training.plans.read` of `.write`; `PUT .../content`, `publish`, `DELETE` en alle `POST` vragen `write`, alle `GET` vragen `read`.

**Fouten.**

| Status | `code` | Wanneer |
|---|---|---|
| 400 | `invalid_cursor` | Cursor onleesbaar of niet van deze lijst. |
| 401 / 403 | (standaard) / `forbidden`, `module_disabled` | Geen sessie; ontbrekend recht of klantaccount; module uitgeschakeld. |
| 404 | `not_found` | Schema, template of versie bestaat niet of hoort bij een andere onderneming (niet te onderscheiden). |
| 409 | `draft_exists` | Er is al een concept voor dit schema of deze template (gelijktijdig aanmaken inbegrepen, SQLSTATE 23505). |
| 409 | `version_published` | Wijzigen, vervangen of weggooien van een gepubliceerde versie; maak een nieuw concept. |
| 409 | `revision_conflict` | `expectedRevision` is niet de huidige: het concept is intussen gewijzigd; lees opnieuw. |
| 409 | `plan_archived` | Wijzigen, een concept maken of publiceren bij een gearchiveerd schema of gearchiveerde template (geldt voor beide); eerst terugzetten. |
| 409 | `no_published_version` | Kopiëren uit een schema of template zonder gepubliceerde versie (of van een niet gepubliceerde `versionId`). |
| 409 | `exercise_archived` | Een gearchiveerde oefening toevoegen aan een concept, of publiceren terwijl er gearchiveerde oefeningen in staan; `errors` noemt per regel de positie (`days[i].exercises[j]`) en het `exerciseId`. |
| 409 | `idempotency_conflict` | Zelfde `Idempotency-Key` met andere inhoud, of een gelijktijdige tweede aanvraag (met `Retry-After`). |
| 422 | `validation_failed` | Lengte, type of bereik van een veld; een set met herhalingen en tijd tegelijk of met geen van beide; `max < min`; meer dan 14 dagen, 30 oefeningen of 20 sets; lege body. |
| 422 | `invalid_exercise` | Onbekende oefening, of een oefening van een andere onderneming (hetzelfde antwoord, geen lek). |
| 422 | `version_incomplete` | Publiceren van een lege versie, een dag zonder oefeningen of een oefening zonder sets; `errors` noemt de plaats. |
| 429 | `rate_limited` | Algemene limiet (§4.7). |

De databaseconstraints en triggers (onveranderlijkheid, één concept, grenzen, tenantgelijkheid, actieve oefening bij publicatie) zijn het vangnet; de API vertaalt hun foutcodes naar bovenstaande, zodat gelijktijdige aanvragen niet tot een 500 leiden. `publish` en `PUT .../content` nemen hetzelfde slot op de versie (zie DATABASE_DESIGN §20.3), dus een gelijktijdige publicatie en bewerking geven een van beide uitkomsten, nooit een half gepubliceerde versie.

**Events (outbox).** Geen: Training schrijft in P3.2 geen domeinevents en gebruikt Files niet. P3.3 beslist of een publicatie of toewijzing een event krijgt.

**Aansluiting op P3.3.** De toewijzing verwijst naar een `versionId` van een **schema** dat `published` is (nooit naar een template of concept); daarvoor biedt Training intern een leesinterface (bijvoorbeeld `PlanVersionReader.getPublishedVersion(versionId)`) die een gepubliceerde, volledige versie met snapshots teruggeeft. Er is geen route in P3.2 die iets aan een klant toont.

**OpenAPI.** Alle routes en DTO's staan in de specificatie met voorbeelden en foutcodes.
