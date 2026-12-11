# Beslissingenregister

Dit document is het register van alle architectuur- en productbeslissingen voor LivCoach. Het is de enige plek waar de status van een beslissing wordt bijgehouden. Andere documenten verwijzen hierheen in plaats van een beslissing te herhalen of te wijzigen.

Bron van de vastgestelde beslissingen: [bron/PRODUCTFUNDAMENT.md](bron/PRODUCTFUNDAMENT.md).

## Werkwijze

- Elke beslissing heeft een vast nummer (`D-nnn`) dat niet wordt hergebruikt.
- Status is een van: **Vastgesteld** (besloten door de opdrachtgever), **Voorstel** (uitgewerkt in de documentatie, nog te bevestigen), **Open** (nog geen keuze), **Vervangen** (met verwijzing naar de opvolger).
- Een vastgestelde beslissing wordt niet stilzwijgend aangepast. Wijzigen betekent: een nieuwe regel toevoegen, de oude op Vervangen zetten en de betrokken documenten bijwerken (ontwikkelregel 1).
- Een voorstel mag pas in code worden uitgevoerd nadat het is bevestigd. De kolom "Uiterlijk" geeft de fase waarvoor de bevestiging nodig is.

## 1. Vastgesteld: product

| Nr | Onderwerp | Beslissing |
|---|---|---|
| D-001 | Product | Zelfstandig SaaS-product voor personal trainers, online coaches en coachingbedrijven. Coaching by Gerr is de eerste klant, niet het ontwerpuitgangspunt. |
| D-002 | SaaS-model | Multi-tenant: één platform, meerdere ondernemingen. |
| D-003 | Accounts | Afzonderlijke accounts per onderneming. Een e-mailadres mag bij meerdere ondernemingen voorkomen; de combinatie onderneming + genormaliseerd e-mailadres is uniek. Geen centrale klantidentiteit, geen automatische koppeling, geen wisselen van onderneming. |
| D-004 | Branding | Eén centraal platformmerk. Ondernemingen hebben eigen logo, kleuren en afbeeldingen. |
| D-005 | Mobiele apps | Eén gedeelde iOS- en Android-app. Geen aparte branded apps. |
| D-006 | AI | Geen AI-functionaliteit. |
| D-007 | Websitebuilder | Wordt niet ontwikkeld. |
| D-008 | Klantacties | Klanten sluiten niet zelfstandig een pakket af en plannen niet zelfstandig afspraken. Geen openbare boekingsagenda. |
| D-009 | Goedkeuring voeding | Voedingsvoorkeuren van klanten en maaltijdalternatieven worden pas actief na goedkeuring door de trainer. Alternatieven blijven binnen ingestelde toleranties. |
| D-010 | Uitschakelbare modules | Een onderneming kan modules uitschakelen. Uitschakelen blokkeert ook de bijbehorende API's en gegevens, niet alleen het menu. |
| D-011 | Zichtbaarheid voortgang | De trainer bepaalt per klant welke voortgangsinformatie de klant ziet. |
| D-012 | Facturatie | Volledig eigen facturatiemodule. De factuur is eigendom van de eigen module; externe boekhouding (Moneybird) is een optionele synchronisatie. |
| D-013 | Onveranderlijke facturen | Een uitgegeven factuur wijzigt niet meer. Correcties lopen via creditnota's en nieuwe facturen. |
| D-014 | Schema versus uitvoering | Een trainingsschema en een uitgevoerde training zijn gescheiden gegevensstructuren. Schema's aanpassen wijzigt geen historie. |
| D-015 | Versies van voedingswaarden | Voedingswaarden worden opgeslagen met bron, datum en versie. Externe updates wijzigen geen toegewezen historische schema's. |
| D-016 | Platformbeheer en dossiers | De SaaS-beheerder beheert een onderneming zonder automatisch toegang tot de inhoud van klantdossiers. |
| D-017 | MVP-scope | Zoals vastgelegd in hoofdstuk 6 van de bron. Chat, pushmeldingen en Moneybird volgen na de kern-MVP. |
| D-018 | Uitgesteld en uitgesloten | Zoals vastgelegd in hoofdstuk 8 van de bron. |

## 2. Vastgesteld: techniek

| Nr | Onderwerp | Beslissing |
|---|---|---|
| D-020 | Backend | Modulaire monoliet in NestJS + TypeScript. Geen microservices in de eerste versie. |
| D-021 | Database | PostgreSQL, gedeeld schema, `tenant_id` op alle ondernemingsgebonden gegevens. |
| D-022 | Tenantisolatie | Drie lagen: `tenant_id`, Row Level Security en server-side autorisatie. |
| D-023 | ORM | Prisma. |
| D-024 | API | Centrale REST API onder `/api/v1` met OpenAPI, centrale validatie, autorisatie per endpoint, tenant-scoping, rate limiting, gestructureerde fouten en idempotency voor financiële en synchronisatieacties. |
| D-025 | Webfrontend | Next.js + React. |
| D-026 | Mobiel | ~~React Native, één codebase.~~ **Vervangen door D-080** (volledig native). Geen businesslogica in de app blijft gelden. |
| D-027 | Authenticatie | Eigen tenant-scoped identity. Geen externe identiteitsdienst, geen Supabase. |
| D-028 | Autorisatie | RBAC + tenant policies. |
| D-029 | Cache en taken | Redis en BullMQ. |
| D-030 | Bestanden | S3-compatible self-hosted opslag, privé. De database bevat metadata en verwijzingen, geen openbare locaties. |
| D-031 | Realtime | WebSocket. |
| D-032 | Validatie | Zod en DTO-validatie in de backend. |
| D-033 | Observability | Prometheus + Grafana, Loki, OpenTelemetry. |
| D-034 | Hosting | Eigen Kubernetes-infrastructuur op Talos. |
| D-035 | Deployment | GitOps via ArgoCD. GitHub Actions test, bouwt en publiceert images. Productie-updates vereisen expliciete goedkeuring. |
| D-036 | Deploymentrepository | Kubernetes-configuratie staat in een afzonderlijke repository. |
| D-037 | Backups | Off-site backups met PITR en periodieke hersteltests zijn een harde productievoorwaarde. Ontwerpdoelen: RPO 15 minuten, RTO 4 uur. |
| D-038 | Voedingsdatabase | Hybride, drie lagen: eigen centrale database, externe bronnen, ondernemingseigen gegevens. |
| D-039 | Ontwikkelregels | De tien regels uit hoofdstuk 9.1 van de bron gelden voor alle ontwikkeling. Ze staan in [`CLAUDE.md`](../CLAUDE.md). |


## 3. Vastgesteld tijdens P0

Bevestigd door de opdrachtgever op 7 december 2026. Waar een voorstel ongewijzigd is aangenomen, staat de uitwerking in het genoemde document.

### 3.1 Projectopzet

| Nr | Onderwerp | Beslissing |
|---|---|---|
| D-050 | Werknaam | **LivCoach**, voorlopig. Package-scope `@livcoach/*`, namespaces `livcoach-*` in plaats van `personal-training-*`. De definitieve productnaam blijft open (D-100). |
| D-051 | Taal | Documentatie in het Nederlands. Code, tabelnamen, API en modulenamen in het Engels. |
| D-052 | Reikwijdte P0 | Documentatie, monorepo-skelet en CI. Geen applicatiefunctionaliteit. |
| D-053 | Monorepo-tooling | pnpm workspaces + Turborepo. |
| D-054 | Deploymentrepository in P0 | Alleen ontwerpen in [INFRASTRUCTURE.md](INFRASTRUCTURE.md). Niet aanmaken, geen wijzigingen in bestaande deploymentrepo's of clusters. |

### 3.2 Identiteit en toegang

| Nr | Onderwerp | Beslissing | Uitgewerkt in |
|---|---|---|---|
| D-060 | Tenantkeuze bij login | Uitnodigingslink legt de onderneming vast op het apparaat; een aparte ondernemingscode (`tenants.login_code`) is de terugval. Geen opzoekfunctie per e-mailadres. | [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md) §3 |
| D-061 | Platformbeheerders | Eigen tabel en eigen sessies, gescheiden van `users`. Aparte databaserol zonder rechten op dossiertabellen. | [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md) §8 |
| D-066 | Sessies | Kortlevend toegangstoken plus roterend verversingstoken, server-side intrekbaar via `user_sessions`. | [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md) §5 |
| D-067 | Wachtwoordopslag | Argon2id. | [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md) §4 |
| D-068 | Klantaccounts | Alleen via uitnodiging door de trainer. Geen zelfregistratie. | [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md) §6 |
| D-069 | Tweestapsverificatie | Verplicht voor platformbeheerders; beschikbaar voor eigenaren en trainers. | [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md) §4 |
| D-081 | Adres van Trainer Web | Een subdomein per onderneming, bijvoorbeeld `gerr.<platformdomein>`. Vraagt wildcard-DNS en een wildcard-certificaat. De domeinnaam zelf blijft open (D-101). | [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md) §3 |
| D-111 | Ondersteuningstoegang | **Nooit.** Een platformbeheerder krijgt ook niet tijdelijk toegang tot een klantdossier. Ondersteuning op inhoud loopt via de onderneming. | [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md) §8 |

### 3.3 Database

| Nr | Onderwerp | Beslissing | Uitgewerkt in |
|---|---|---|---|
| D-062 | RLS-mechanisme | Applicatie verbindt met een niet-eigenaar rol zonder `BYPASSRLS`; tenant per transactie via `set_config('app.tenant_id', …, true)`; policies als ruwe SQL in migraties; `FORCE ROW LEVEL SECURITY`. | [DATABASE_DESIGN.md](DATABASE_DESIGN.md) §3 |
| D-063 | Samengestelde sleutels | Tenanttabellen krijgen `UNIQUE (tenant_id, id)`; verwijzingen tussen tenanttabellen gebruiken `(tenant_id, …_id)` zodat een rij nooit naar een andere onderneming kan wijzen. | [DATABASE_DESIGN.md](DATABASE_DESIGN.md) §2 |
| D-064 | Primaire sleutels | UUID versie 7. | [DATABASE_DESIGN.md](DATABASE_DESIGN.md) §2 |
| D-065 | Gemengde tabellen | Bibliotheektabellen (oefeningen, recepten, meettypen) hebben een optionele `tenant_id`: leeg betekent platformbreed en alleen-lezen voor ondernemingen. | [DATABASE_DESIGN.md](DATABASE_DESIGN.md) §3.4 |
| D-072 | Aanvullende tabellen | `platform_admins`, `platform_admin_sessions`, `role_permissions`, `tenant_invitations`, `idempotency_keys`, `outbox_events`. | [DATABASE_DESIGN.md](DATABASE_DESIGN.md) §4 |
| D-073 | Betrouwbare events | Outbox-patroon voor events die buiten de transactie effect hebben. | [SAAS_ARCHITECTURE.md](SAAS_ARCHITECTURE.md) |
| D-074 | Versies voedingsschema's | Onveranderlijke waardeversies per product, een onveranderlijke planversie per toewijzing en vastgelegde totalen als controle. Tabellen `nutrition_plan_versions` en `tenant_food_item_nutrients`. | [NUTRITION_ENGINE.md](NUTRITION_ENGINE.md) §6 |

### 3.4 Functionaliteit

| Nr | Onderwerp | Beslissing | Uitgewerkt in |
|---|---|---|---|
| D-114 | Planning en afspraken | **In de MVP, fase P2** (klantenbeheer). Alleen de trainer maakt en wijzigt afspraken; de klant ziet ze alleen-lezen (D-008 blijft gelden). Herinneringen via pushmeldingen volgen met de communicatiefase. | [FUNCTIONAL_DESIGN.md](FUNCTIONAL_DESIGN.md), [ROADMAP.md](ROADMAP.md) |
| D-117 | Pakketten | **Pakket wordt een entiteit.** De trainer definieert pakketten (naam, prijs, looptijd, omschrijving) en koppelt ze aan klanten. Een klant sluit nooit zelf een pakket af (D-008). Definiëren en koppelen in P2; factureren op basis van een pakket in de facturatiefase. Terugkerende facturen zijn daarmee mogelijk, maar vragen een eigen besluit (D-125). | [DATABASE_DESIGN.md](DATABASE_DESIGN.md) §5 |
| D-118 | Tab Berichten | **Verborgen** zolang de communicatiemodule niet bestaat of is uitgeschakeld. De app toont geen tab zonder functie. | [MOBILE_APP.md](MOBILE_APP.md) |
| D-120 | Afwijken van toleranties | **Harde blokkade.** Een maaltijdalternatief buiten de ingestelde tolerantie kan niet worden goedgekeurd. De trainer past de tolerantie of het alternatief aan. | [NUTRITION_ENGINE.md](NUTRITION_ENGINE.md) |
| D-121 | Standaardzichtbaarheid | **Niets.** Een nieuwe klant ziet geen voortgang en geen facturen totdat de trainer de zichtbaarheid instelt. | [FUNCTIONAL_DESIGN.md](FUNCTIONAL_DESIGN.md) |
| D-075 | Volgorde roadmap | **Facturatie vóór communicatie.** P7 wordt Facturatie, P8 wordt Communicatie. Wijkt af van de bron. | [ROADMAP.md](ROADMAP.md) |

### 3.5 Mobiel

| Nr | Onderwerp | Beslissing | Uitgewerkt in |
|---|---|---|---|
| D-080 | Mobiele apps | **Volledig native: Swift (iOS) en Kotlin (Android)**, in deze monorepo onder `apps/ios` en `apps/android`. Vervangt D-026 en D-109. Gevolgen: twee codebases voor mobiel; de TypeScript-pakketten `packages/shared-types` en `packages/api-client` zijn niet bruikbaar in de apps. API-clients voor Swift en Kotlin worden gegenereerd uit de OpenAPI-specificatie; design tokens worden vanuit `packages/design-system` gegenereerd naar Swift en Kotlin. Er blijft één app per platform voor alle ondernemingen (D-005) en geen businesslogica in de apps. | [MOBILE_APP.md](MOBILE_APP.md) |
| D-126 | Tenantkleuren in de apps | **De API levert de afgeleide tokens** (kleurtinten, contrastkeuze) kant-en-klaar. De afleiding bestaat alleen in de backend, met `packages/design-system` als enige implementatie. De apps rekenen niets af en cachen de tokens per onderneming. | [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) |
| D-127 | Tabs bij uitgeschakelde modules | Elke tab van een uitgeschakelde module **verdwijnt en de overige tabs schuiven op**, gelijk aan D-118. De API weigert de module hoe dan ook (D-010). | [MOBILE_APP.md](MOBILE_APP.md) |

### 3.6 Financiën

| Nr | Onderwerp | Beslissing | Uitgewerkt in |
|---|---|---|---|
| D-070 | Geldbedragen | Gehele getallen in centen plus valutacode; btw-tarief en bedragen worden per factuurregel vastgelegd. | [FINANCE_ARCHITECTURE.md](FINANCE_ARCHITECTURE.md) §5 |
| D-071 | Factuurnummering | Doorlopend per onderneming en reeks, toegekend bij definitieve uitgifte onder een rijvergrendeling. | [FINANCE_ARCHITECTURE.md](FINANCE_ARCHITECTURE.md) §4 |

### 3.7 Infrastructuur en diensten

| Nr | Onderwerp | Beslissing | Uitgewerkt in |
|---|---|---|---|
| D-076 | CI-runners | GitHub-hosted runners. Een self-hosted runner vraagt een wijziging in de deploymentrepository en volgt pas op verzoek. | [INFRASTRUCTURE.md](INFRASTRUCTURE.md) §14 |
| D-077 | Productiecluster | **Eigen Talos-cluster voor LivCoach-productie**, met Cilium, afdwingbare netwerkpolicies en off-site backup. Niet op de gedeelde OVH-node. | [INFRASTRUCTURE.md](INFRASTRUCTURE.md) §2 |
| D-078 | Geheimen | External Secrets Operator + Vault in het cluster, SOPS + age alleen voor Talos-bestanden, gelijk aan de bestaande werkwijze. | [INFRASTRUCTURE.md](INFRASTRUCTURE.md) §9 |
| D-082 | E-mail | Een externe maildienst met verwerking in de EU en een verwerkersovereenkomst, achter een adapter. De concrete dienst: D-110. | [SECURITY_PRIVACY.md](SECURITY_PRIVACY.md) |

### 3.8 Vastgesteld bij de start van P1

| Nr | Onderwerp | Beslissing | Uitgewerkt in |
|---|---|---|---|
| D-101 | Domeinnaam | **Voorlopig `livcoach.knowtech.nl`**; het definitieve domein volgt. Trainer Web op `<slug>.livcoach.knowtech.nl` (D-081), Control Plane op `admin.livcoach.knowtech.nl`, API op `api.livcoach.knowtech.nl`. Vraagt wildcard-DNS `*.livcoach.knowtech.nl` en een wildcard-certificaat. Slugs die met een vaste hostnaam botsen zijn gereserveerd. Het domein staat in configuratie, nergens in code. Het definitieve domein moet vóór de eerste storepublicatie vaststaan (P6), omdat deeplinks in gepubliceerde apps eraan vastzitten. | [INFRASTRUCTURE.md](INFRASTRUCTURE.md) §16, [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md) §3 |
| D-105 | Objectopslag | **SeaweedFS**, met versiebeheer en versleuteling aan de serverkant (sleutel uit Vault). De applicatie gebruikt alleen de S3-API. | [INFRASTRUCTURE.md](INFRASTRUCTURE.md) §8 |
| D-110 | E-maildienst | **Vimexx**, via SMTP achter de mailadapter. Vóór productie: verwerkersovereenkomst met Vimexx, SPF, DKIM en DMARC op het afzenddomein, verzendlimieten van het pakket gecontroleerd. Overstappen naar een andere dienst is een configuratiewijziging. | [SECURITY_PRIVACY.md](SECURITY_PRIVACY.md) §12 |
| D-116 | Fase van de huisstijl | **Kleuren in P1, logo in P2.** P1: primaire kleur instellen in de Control Plane en via de API leveren (D-126). P2: logo-upload samen met de Files-module. Geen bestandsbasis in P1. Toepassen in web en app in de fase die het scherm bouwt. | [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) §3, [ROADMAP.md](ROADMAP.md) P1 |
| D-119 | Tenantkleuren | **Alleen een primaire kleur.** Alle andere kleuren leidt het systeem af. Een accentkleur kan later worden toegevoegd zonder breuk. | [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) §3.2 |
| D-124 | Eigenaar van gedeelde tabellen | Twee nieuwe backendmodules. **Audit** is eigenaar van `audit_logs` en `security_events` (P1); andere modules schrijven via de interface van Audit. **Privacy** is eigenaar van `data_export_jobs` en `data_deletion_jobs` en vraagt elke module via een vaste interface om haar deel te exporteren of te wissen (vóór productie). | [SAAS_ARCHITECTURE.md](SAAS_ARCHITECTURE.md) §2.3 |
| D-128 | Databaserol voor de outbox-relay | **Aparte databaserol `livcoach_worker` voor de outbox-relay**; least privilege: de API-rol kan geen events van andere ondernemingen claimen. De rol heeft geen tabelgrants en alleen `EXECUTE` op `claim_outbox_events` en `mark_outbox_events_processed`. Ook `create_system_roles` is alleen voor `livcoach_platform`. | [DATABASE_DESIGN.md](DATABASE_DESIGN.md) §3.1 |
| D-129 | Webauthenticatie: dezelfde oorsprong en cookies | **De browser praat alleen met de eigen oorsprong** van de webapp; een transparante proxy (Next-rewrite of ingress) stuurt `/api/v1/` naar de API. Tokens staan in `HttpOnly`-, `Secure`-, `SameSite=Strict`-cookies, host-only met `__Host-` (toegang, CSRF) en `__Secure-` met beperkt pad (verversen). CSRF: Origin-controle plus een aan de sessie gebonden dubbel-verzonden token. Geen Next-BFF met eigen sessie en geen cross-origin browserverkeer; bearer blijft voor mobiel. Gekozen omdat cookies per tenantsubdomein dan niet te delen zijn en `SameSite=Strict` volstaat. | [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md) §14 |
| D-130 | Contrast van de primaire kleur | Een primaire kleur onder 3:1 contrast met wit wordt **geweigerd**, met een voorgestelde donkerdere variant. Knoppen en links blijven zo altijd leesbaar (WCAG). | [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) §10 |
| D-131 | Veldversleuteling van gezondheidsgegevens | **Niet in de MVP.** Bescherming via versleutelde opslag, RLS, rechten en audit. Opnieuw toetsen bij de DPIA vóór productie. | [SECURITY_PRIVACY.md](SECURITY_PRIVACY.md) §12 |
| D-132 | Virusscan op uploads | **ClamAV als eigen dienst.** Elk bestand wordt gescand voordat het beschikbaar komt, naast een vaste lijst toegestane bestandstypen en een maximale grootte. | [SECURITY_PRIVACY.md](SECURITY_PRIVACY.md), [SAAS_ARCHITECTURE.md](SAAS_ARCHITECTURE.md) |
| D-133 | Levering en instellen van het tenantlogo | **Geen publieke bucket**: het logo wordt geleverd via een publiek API-endpoint met een niet-raadbare, onveranderlijke URL (bestand-id) en alleen als het het huidige beschikbare logo is; **SVG wordt niet toegelaten** (alleen PNG, JPEG, WebP, max. 512 KiB). Het platform zet het logo met de platformrol: `livcoach_platform` krijgt op `file_assets` een smalle policy en kolomgrants uitsluitend voor `purpose = 'tenant_logo'` en niets op `file_access_grants` (D-061: de Control Plane gebruikt nooit `livcoach_app`); outbox-events via een smalle `SECURITY DEFINER`-functie. Tenants kent Files niet: koppeling via identifier (samengestelde FK met trigger). Sluit [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) open punt 5. | [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) §11, [SECURITY_PRIVACY.md](SECURITY_PRIVACY.md) §4.1 |
| D-134 | Intakemodel en toestemmingsdefinities in het CRM | **Intake als sjabloon met versies**: `intake_forms`, `intake_form_versions` (concept of gepubliceerd, daarna onveranderlijk) en `intake_questions`; een antwoord bewaart de vraagtekst en het type, een herintake is een nieuwe rij zodat historie blijft. **Toestemmingstypen en -versies** staan in `@livcoach/domain` (concepttekst, vereist: gezondheidsgegevens en privacyverklaring); geen account zonder vereiste toestemming. **Klantstatussen** prospect, active, paused, ended (bevestigd door de opdrachtgever op 2026-12-10). De toestemmingsteksten blijven concept tot de jurist ze heeft beoordeeld. Statusgeschiedenis via een databasetrigger. | [DATABASE_DESIGN.md](DATABASE_DESIGN.md), [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md) |
| D-135 | Pakketten en afspraken: momentopname en overlap | **Momentopname**: een pakketkoppeling bewaart naam, omschrijving, prijs, valuta en looptijd van het pakket op het moment van koppelen (de database-trigger vult ze en maakt ze onveranderlijk); het pakket zelf mag dus wel worden gewijzigd (CL-09) zonder dat lopende koppelingen veranderen. Een klant kan meerdere actieve koppelingen hebben; een gearchiveerd pakket is niet te koppelen. **Overlap (vastgesteld door de opdrachtgever op 2026-12-10)**: één klant heeft niet twee niet-geannuleerde afspraken tegelijk; afdwinging met een uitsluitingsconstraint in de database (extensie `btree_gist`); aansluitende afspraken mogen. Een trainer mag wel overlappende afspraken hebben (duo- en groepstraining met meerdere klanten tegelijk). Dit verruimt het oorspronkelijke voorstel, waarin ook de trainer niet kon overlappen; de constraint `appointments_trainer_no_overlap` vervalt met een nieuwe migratie. De afspraak heeft de statussen planned, completed en cancelled; afronden kan pas na het begintijdstip. | [DATABASE_DESIGN.md](DATABASE_DESIGN.md) §17, [FUNCTIONAL_DESIGN.md](FUNCTIONAL_DESIGN.md) §9 |
| D-136 | Export en verwijdering van klantgegevens (P2.5) | **Vastgesteld door de opdrachtgever.** Export: ZIP met `data.json` (alle modules via de poorten), `samenvatting.html` (geen script, alles ge-escaped) en alle documenten van de klant; opgeslagen als `file_asset` in private opslag met een eigen purpose, downloaden alleen via een ondertekende GET na autorisatie, automatisch gewist na 7 dagen (status `expired`). Verwijdering: eigen recht `privacy.deletion.request` (export: `privacy.export.request`), beide standaard voor owner; de klant moet gearchiveerd zijn (anders 409) en de volledige naam moet ter bevestiging worden getypt (anders 422); daarna status `scheduled` met uitvoering na 7 dagen, annuleerbaar tot dan (`cancelled`). Een worker voert de wisfuncties uit (eerst planning, dan CRM), idempotent en gelijktijdigheidsveilig (`FOR UPDATE SKIP LOCKED`); `completed` pas als de bestanden aantoonbaar uit de opslag zijn (`purged_at`); bij een fout `failed` met nieuwe poging (maximaal 5), nooit half gewist zonder status. Audit: in dezelfde transactie wordt de klant-id in `audit_logs` en `security_events` vervangen door een neutrale aanduiding en persoonsgegevens in metadata worden geneutraliseerd; D-112-termijnen blijven open. Een lijst van uitgevoerde verwijderingen zonder persoonsgegevens (`data_erasure_ledger`) blijft bewaard voor herhaling na een backuprestore. | [SECURITY_PRIVACY.md](SECURITY_PRIVACY.md) §14, [DATABASE_DESIGN.md](DATABASE_DESIGN.md) §18 |
| D-137 | Oefeningenbibliotheek in P3 | **Vastgesteld door de opdrachtgever op 2026-12-10.** De oefeningtabellen worden gemengd gebouwd volgens D-065 (`tenant_id` optioneel), maar P3 levert geen platformbasisset en geen beheer daarvan in de Control Plane: elke onderneming legt eigen oefeningen aan. Een basisset kan later zonder schemawijziging worden toegevoegd. | [DATABASE_DESIGN.md](DATABASE_DESIGN.md) §3.4, [FUNCTIONAL_DESIGN.md](FUNCTIONAL_DESIGN.md) |
| D-138 | Alternatieve oefening door de klant | **Vastgesteld door de opdrachtgever op 2026-12-10.** De klant kan bij het registreren van een training een alternatieve oefening kiezen, maar alleen uit de alternatieven die bij die oefening zijn vastgelegd (`exercise_alternatives`). De registratie bewaart welke oefening werkelijk is uitgevoerd (`workout_set_logs.exercise_id` en `exercise_name`); het voorgeschreven schema blijft ongewijzigd. Sluit open punt 6 in [FUNCTIONAL_DESIGN.md](FUNCTIONAL_DESIGN.md). | [FUNCTIONAL_DESIGN.md](FUNCTIONAL_DESIGN.md) |

## 4. Vervangen

| Nr | Was | Vervangen door |
|---|---|---|
| D-026 | React Native, één codebase | D-080 |
| D-109 | Open: Expo of bare React Native | D-080 |

## 5. Open

| Nr | Onderwerp | Toelichting | Uiterlijk |
|---|---|---|---|
| D-100 | Definitieve productnaam | Werknaam LivCoach (D-050). Hernoemen raakt package-scope, namespaces, bundle-identifiers en domein. | Vóór P6 (bundle-identifiers zijn na publicatie niet meer te wijzigen) |
| D-102 | Betaalprovider | Bepaalt de invulling van `payment_methods` en de webhookverwerking. | P7 |
| D-103 | Nederlandse btw- en factuurvalidatie | Wettelijke factuureisen, btw-tarieven, KOR, bewaarplicht. | P7 |
| D-104 | Externe voedingsdatabron | Licentie moet commercieel hergebruik, opslag, afbeeldingen en barcodes toestaan. | P4 |
| D-106 | Database-HA | Enkelvoudige instantie met PITR of een replicatieopstelling. | Vóór productie |
| D-107 | Publicatieaccounts iOS en Android | Apple Developer- en Google Play-account op naam van het platform, niet van een onderneming. | P6 |
| D-108 | Abonnementsprijzen | Vulling van `subscription_plans`. | Vóór commerciële lancering |
| D-112 | Bewaartermijnen | Per gegevenssoort, inclusief de fiscale bewaarplicht voor facturen tegenover verwijderverzoeken. Zie [SECURITY_PRIVACY.md](SECURITY_PRIVACY.md). | Vóór productie |
| D-113 | Meerdere trainers per onderneming | Uitgesteld als functionaliteit (D-018). Het rollenmodel houdt er rekening mee; de zichtbaarheid van klanten tussen trainers is niet uitgewerkt. | Business-uitbreiding |
| D-115 | Trainer-dashboard | Geen inhoud of fase in de bron. Sinds P2 staat er een basisversie. Opdrachtgever op 2026-12-10: de basisversie blijft, de inhoud wordt bepaald zodra training, voeding en voortgang bestaan; niet in P3. | Na P3 |
| D-122 | Afbakening voedingsbron | Voorstel in [ROADMAP.md](ROADMAP.md): P4 bouwt de drie lagen, de adapter en één bron. | P4 |
| D-123 | Betekenis van "kern-MVP" | De bron gebruikt de term zonder definitie; hij bepaalt wat vóór de eerste ingebruikname af moet zijn. | P6 |
| D-139 | Indeling van oefeningen: spiergroepen en materiaal | **Vastgesteld door de opdrachtgever (2026-12-10): vaste codelijsten.** Spiergroepen (`muscle_group`, met rol `primary` of `secondary`) en materiaal (`equipment`) zijn vaste Engelse codes uit `@livcoach/domain`, door de API gevalideerd en via `GET /training/classification` aan web en native apps geleverd (de apps tonen vertalingen zelf). De database dwingt alleen het formaat af (`^[a-z][a-z0-9_]{0,39}$`), zodat een uitbreiding van de lijst geen migratie vraagt en bestaande waarden leesbaar blijven. Uitgewerkt in [DATABASE_DESIGN.md](DATABASE_DESIGN.md) §19. Alternatieven: (a) vrije tags per onderneming (flexibel, maar filters en vertalingen versplinteren en dezelfde spier heet overal anders); (b) een opzoektabel van het platform (uitbreidbaar zonder code, maar een extra gemengde tabel en een beheerscherm zonder dat P3 een platformbeheer van oefeningen heeft, D-137). De kolom `role` is een uitbreiding op de bron (daar alleen `muscle_group`). | P3.1 |
| D-140 | Media bij oefeningen | **Vastgesteld door de opdrachtgever (2026-12-10): afbeeldingen en korte video's, via Files.** Nieuw doel `exercise_media` (eigenaarmodule `training`, `owner_ref` = oefening): afbeeldingen PNG, JPEG of WebP tot 10 MiB en video MP4 (`video/mp4`) tot 100 MiB, hoogstens 10 media per oefening; dezelfde keten als elk bestand (ondertekende upload, ClamAV, magic-bytecontrole, `available` pas na `clean`); alleen bereikbaar via Training-routes, nooit via de algemene Files-endpoints. Geen transcodering, geen streaming: de klant haalt een ondertekende URL op. Vereist uitbreiding van Files (typedetectie van MP4, de lijst in `FILE_PURPOSE_POLICIES`, `file_assets_purpose_check`). Alternatieven: (a) alleen afbeeldingen in P3.1 en video later (eenvoudiger, maar de bron noemt foto's en video's); (b) externe videolinks (YouTube, Vimeo): geen opslag, maar buiten ClamAV en D-132, trackingverkeer richting derden in de klantenapp en een link die kan verdwijnen. | P3.1 |
| D-141 | Richting van alternatieve oefeningen | **Vastgesteld door de opdrachtgever (2026-12-10): gerichte relatie.** `exercise_alternatives` bewaart "oefening A kan worden vervangen door B" als één rij (A, B); B krijgt niet vanzelf A als alternatief. De klant kiest bij het registreren (D-138) uitsluitend uit de directe alternatieven van de voorgeschreven oefening, zonder doorrekenen (een alternatief van een alternatief telt niet). Beide oefeningen horen bij dezelfde onderneming, geen zelfverwijzing, hoogstens 10 alternatieven per oefening, volgorde door de trainer. Een gearchiveerde oefening is geen keuze meer voor nieuwe registraties; eerdere registraties blijven staan. De trainer-UI mag "ook omgekeerd toevoegen" aanbieden (twee rijen). Alternatief: symmetrische relatie (één paar, in beide richtingen geldig): minder invoer, maar een barbell-squat als alternatief voor een legpress zegt niet dat dat omgekeerd ook geldt, en de klantkeuze (D-138) zou dan ongewenste opties tonen. | P3.1 |
| D-142 | Naam en archivering van oefeningen | **Vastgesteld door de opdrachtgever (2026-12-10):** de naam is uniek per onderneming onder de niet-gearchiveerde oefeningen, hoofdletterongevoelig en na het inklappen van spaties (409 `exercise_name_taken`); een gearchiveerde naam komt vrij, en terugzetten (restore) botst opnieuw met 409 als de naam intussen is bezet. Een oefening wordt nooit fysiek verwijderd (regel 7); archiveren is omkeerbaar. Een gearchiveerde oefening is alleen-lezen (ook media, spiergroepen, materiaal en alternatieven; 409 `exercise_archived`), komt niet in standaardlijsten en kan niet meer aan een nieuw schema of als alternatief worden toegevoegd; bestaande schemaversies en registraties blijven ernaar verwijzen. Een naamwijziging is toegestaan: wat vastligt voor de historie is een naamsnapshot in de registraties (`workout_set_logs.exercise_name`) en, vanaf P3.2, in de schemaregels (aan te houden in het ontwerp van P3.2). Alternatief: naam onveranderlijk zodra de oefening in een schema staat (geen snapshot nodig, maar een typefout in de naam blijft eeuwig staan). | P3.1 |
| D-125 | Terugkerende facturen | Mogelijk gemaakt door pakketten (D-117). Automatisch periodiek factureren of handmatig per periode. | P7 |

## 6. Wijzigingslog

| Datum | Wijziging |
|---|---|
| 2026-12-07 | Register aangemaakt in P0. D-001 tot en met D-039 overgenomen uit de bron. D-050 tot en met D-054 bevestigd. D-060 tot en met D-078 als voorstel vastgelegd. |
| 2026-12-07 | Opdrachtgever heeft beslist: D-060 tot en met D-078 vastgesteld; D-075 als facturatie vóór communicatie. Nieuw: D-080 (volledig native apps, vervangt D-026 en D-109), D-081 (subdomein), D-082 (EU-maildienst). Besloten uit open punten: D-111 (nooit), D-114 (planning in P2), D-117 (pakketentiteit), D-118 (tab verbergen), D-120 (harde blokkade), D-121 (niets zichtbaar). D-105 wordt eerst onderzocht. Nieuw open punt D-125. |
| 2026-12-07 | D-105 onderzocht: voorstel SeaweedFS, nog niet vastgesteld. D-126 (API levert afgeleide tenanttokens) en D-127 (tabs van uitgeschakelde modules verdwijnen) vastgesteld. |
| 2026-12-07 | Start P1. Vastgesteld: D-101 (voorlopig `livcoach.knowtech.nl`), D-105 (SeaweedFS), D-110 (Vimexx via SMTP), D-116 (kleuren P1, logo P2), D-119 (alleen primaire kleur), D-124 (modules Audit en Privacy). |
| 2026-12-07 | P1.1 databasefundament gebouwd, uitwerking binnen D-061, D-062 en D-064 (geen nieuwe beslissing): `withTenant`-wrapper in `@livcoach/database` in plaats van een Prisma-clientextensie (ruwe client niet beschikbaar voor modules); `livcoach_platform` krijgt per tabel een eigen policy `platform_manage` plus expliciete grants; opzoekfuncties vóór login met een leesbeleid voor de functie-eigenaar; `down.sql` per migratie. Zie [DATABASE_DESIGN.md](DATABASE_DESIGN.md) §3 en §12. |
| 2026-12-07 | P1.2 Identity en Audit gebouwd, uitwerking binnen D-060, D-061, D-066, D-067, D-068, D-069, D-072, D-073, D-110 en D-124 (geen nieuwe beslissing; keuzes bij de bouw staan in [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md) §12): levensduren (toegangstoken 15 min, platform 5 min; verversingstoken 30 dagen rollend en 90 dagen absoluut, platform 2 uur en 12 uur), HS256 met een geheim per actortype, elk niet-huidig verversingstoken trekt de sessie in, lokale lijst met gelekte wachtwoorden en minimaal 12 tekens, Argon2id 46 MiB/1/1, Redis-rate-limiting met oplopende blokkade, TOTP zelf geïmplementeerd (RFC 6238) met eenmalige codes, geheimen in de outbox versleuteld, minimale kolomgrants voor `livcoach_platform` op `users` en `user_sessions`, outbox-relay via `SECURITY DEFINER`-functies. |
| 2026-12-07 | D-128 vastgesteld (P1.2, na review): aparte databaserol `livcoach_worker` voor de outbox-relay, en `create_system_roles` alleen voor `livcoach_platform`. De P1.2-migraties zijn daarvoor rechtstreeks aangepast (nog niet gecommit). |
| 2026-12-07 | P1.3 autorisatie, entitlements en Control Plane-API gebouwd, uitwerking binnen D-061, D-064, D-066, D-108 en D-124 (geen nieuwe beslissing): tabellen `permissions`, `role_permissions`, `subscription_plans`, `subscriptions`, `module_entitlements` en `idempotency_keys`; zeven rechten, standaard alleen voor de rol owner; declaratieve guards met fail-closed gedrag; entitlement-cache in Redis (`ent:<tenantId>`, TTL 60 s) ongeldig gemaakt via outbox-event `subscriptions.entitlement.changed`; Idempotency-Key in dezelfde transactie als de actie; cursorpaginering. Zie [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md) §13. |
| 2026-12-07 | P1.4 gebouwd (Control Plane-UI, cookie- en CSRF-modus, afgeleide tenanttokens, PgBouncer-tests, dev-seed, Playwright-rooktest). Nieuw: D-129 (webauthenticatie via dezelfde oorsprong en cookies). Uitwerking binnen D-116, D-119, D-126 en D-061: afleidingsregels en weigering bij onvoldoende contrast (§10 van [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md)), brandingversie als hash zonder migratie, PgBouncer 1.25 in transaction mode met de vereiste instellingen ([INFRASTRUCTURE.md](INFRASTRUCTURE.md) §6.1). Geen migratie. Coaching by Gerr is niet aangemaakt (procedure in [ROADMAP.md](ROADMAP.md) P1). |
| 2026-12-07 | Opdrachtgever bevestigt D-129. Vastgesteld: D-130 (contrastregel), D-131 (geen veldversleuteling in de MVP), D-132 (ClamAV). Start P2. |
| 2026-12-07 | P2.1 gebouwd (Files en logo). Nieuw: D-133 (logolevering, geen SVG, platform via tenantcontext). Uitwerking binnen D-030, D-116 en D-132: ondertekende URL's (upload 300 s, download 60 s), scan met ClamAV die nooit fail-open is, logo via de platformrol met een smalle policy (geen app-rol in de Control Plane), per-bestandsautorisatie met 404, vier nieuwe rechten (elf in totaal). Migraties `20261207140000_files`, `..140100_files_permissions`, `..140200_tenant_logo`. Zie [SECURITY_PRIVACY.md](SECURITY_PRIVACY.md) §4.1, [SAAS_ARCHITECTURE.md](SAAS_ARCHITECTURE.md) (Files), [DATABASE_DESIGN.md](DATABASE_DESIGN.md) §15. |
| 2026-12-07 | P2.1b: de drie platformpaden die nog `livcoach_app` gebruikten zijn verplaatst naar de platformrol (uitwerking van D-061, geen nieuwe beslissing): wachtwoordherstel via `platform_start_password_reset` (migratie `20261207150000_platform_password_reset`), uitnodiging van de eerste eigenaar via een database-vrije voorbereiding plus `provision_owner_invitation`, en cache-invalidatie via `EntitlementCache` (alleen Redis). De bekende-schuldlijst in de architectuurtest is leeg. |
| 2026-12-07 | P2.2 gebouwd (CRM: klantdossiers, intake, documenten, toestemmingen, klantuitnodiging, privacycontract). Nieuw: D-134. Uitwerking binnen D-016, D-061, D-068, D-124 en D-132: platformrol zonder grants op CRM, `crm_erase_client` als enige verwijderpad (alleen `livcoach_worker` mag uitvoeren, inclusief purge-events voor de bestanden), `InvitationHookRegistry` zodat Identity CRM niet kent. De toestemmingsteksten en klantstatussen zijn concept. |
| 2026-12-08 | P2.3 gebouwd (pakketten en afspraken). Nieuw: D-135. Uitwerking binnen D-008, D-070, D-114, D-117, D-124 en D-016/D-061: migraties `20261208080000_packages_scheduling` en `20261208080100_packages_scheduling_permissions`, zes nieuwe rechten (36 in totaal), nieuwe module Scheduling (`appointments`) naast pakketten in CRM, wisfunctie `scheduling_erase_client` (alleen `livcoach_worker`, vóór `crm_erase_client`), platformrol zonder enige grant. D-125 (terugkerende facturen) is niet gebouwd; geen herinneringen (P8), geen facturatie (P7). |
| 2026-12-08 | P2.4 gebouwd (Trainer Web). Geen nieuwe D-nummers: uitwerking binnen D-127, D-129, D-126, D-133 en D-134/D-135. D-115 (dashboard) blijft open; er is een minimaal dashboard uit bestaande endpoints als aanname. Nieuw klein endpoint `GET /tenant/access` voor navigatie. Beperking: mail-links bevatten geen slug (zie IDENTITY_ACCESS §17). |
| 2026-12-08 | P2.5 gebouwd (Privacy: export en verwijdering van klantgegevens). Nieuw: D-136 (vastgesteld door de opdrachtgever). Uitwerking binnen D-124, D-112 en D-128: migraties `20261208140000_privacy` en `20261208140100_privacy_permissions`, twee nieuwe rechten (38 in totaal), module Privacy in de API, workerfuncties als `SECURITY DEFINER` voor `livcoach_worker` (platformrol zonder grants), Trainer Web-tab Privacy. D-112 (bewaartermijnen) blijft open. |
| 2026-12-10 | Afstemming vóór P3 met de opdrachtgever. Bevestigd: D-133 (logo alleen PNG, JPEG en WebP tot 512 KiB, geen SVG) en de klantstatussen uit D-134; de toestemmingsteksten blijven concept (jurist). D-135 gewijzigd: alleen de klant mag niet overlappen, een trainer wel; de trainerconstraint vervalt met een nieuwe migratie (nog te bouwen). Nieuw: D-137 (geen platformbasisset oefeningen in P3) en D-138 (klant kiest alleen uit vastgelegde alternatieven). D-115 blijft open, niet in P3. |
| 2026-12-10 | Ontwerp P3.1 (oefeningendatabase) uitgewerkt in DATABASE_DESIGN §19, IDENTITY_ACCESS §19, SAAS_ARCHITECTURE, FUNCTIONAL_DESIGN (TR-09 e.v., §12), SECURITY_PRIVACY §15 en ROADMAP. Nieuw, na afstemming vastgesteld door de opdrachtgever: D-139 (vaste codelijsten spiergroepen en materiaal), D-140 (media: afbeeldingen en MP4 via Files), D-141 (alternatieven als gerichte relatie) en D-142 (naam en archivering). Geen bestaande beslissing gewijzigd. |
| 2026-12-10 | P3.1 gebouwd (oefeningendatabase): migraties `20261210120000_exercises` en `20261210120100_exercises_permissions`, twee nieuwe rechten `training.exercises.read` en `.write` (40 in totaal), module Training in de API (`/api/v1/training`), Files uitgebreid met doel `exercise_media` en MP4-detectie. Uitwerking van D-137 t/m D-142; geen vastgestelde beslissing gewijzigd. |
