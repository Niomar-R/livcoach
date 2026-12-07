# Personal Training SaaS – Definitief productfundament

> Oorspronkelijke input van de opdrachtgever (7 december 2026). Dit bestand is de bron waarop de documenten in `docs/` zijn gebaseerd. Niet inhoudelijk wijzigen; wijzigingen lopen via `docs/DECISIONS.md`.

Architectuur vastgesteld · Self-hosted SaaS · Multi-tenant

We leggen hiermee de basis vast voor een zelfstandig SaaS-product voor personal trainers, online coaches en coachingbedrijven.

De eerste klant is Coaching by Gerr. De software wordt echter niet rondom één trainer gebouwd. De eerste onderneming wordt de eerste implementatie van een generiek platform.

De oorspronkelijke intake van 2 december is opnieuw als uitgangspunt genomen. Daarbij zijn enkele belangrijke nuances bepalend voor de architectuur:

- Gerr werkt momenteel alleen en wil zelf het beheer uitvoeren.
- Klanten kunnen niet zelfstandig een pakket afsluiten; dit gebeurt na persoonlijk contact.
- Klanten mogen niet zelfstandig afspraken inplannen.
- Gerr wil geen aparte agenda-functionaliteit voor klanten.
- Voedingsvoorkeuren die klanten invoeren moeten eerst door de trainer worden goedgekeurd.
- Maaltijdalternatieven moeten binnen vastgestelde voedingswaarden blijven.
- Moneybird wordt momenteel gebruikt.
- Een eigen website is niet nodig.
- De drie belangrijkste onderdelen bij de eerste lancering zijn klantenbeheer, voortgang en trainings- en voedingsschema's.

Deze punten worden leidend voor de MVP. We bouwen geen functionaliteiten die alleen maar extra complexiteit opleveren.

## 1. Definitieve productbeslissingen

| Onderdeel            | Definitieve beslissing                    |
| -------------------- | ----------------------------------------- |
| Product              | Personal Training SaaS                    |
| SaaS-model           | Multi-tenant                              |
| Accounts             | Afzonderlijke accounts per onderneming    |
| Branding             | Eén centraal platformmerk                 |
| Ondernemingsbranding | Eigen logo, kleuren en afbeeldingen       |
| Mobiele apps         | Eén gedeelde iOS- en Android-app          |
| AI                   | Geen AI-functionaliteit                   |
| Backend              | Modulaire monoliet                        |
| Database             | PostgreSQL, gedeeld schema                |
| Tenantisolatie       | Tenant-ID, RLS en server-side autorisatie |
| Voedingsdatabase     | Hybride                                   |
| Facturatie           | Volledig eigen facturatiemodule           |
| Externe boekhouding  | Optionele integraties                     |
| Hosting              | Eigen Kubernetes-infrastructuur           |
| Deployment           | GitOps via ArgoCD                         |
| Websitebuilder       | Niet ontwikkelen                          |
| Eerste klant         | Coaching by Gerr                          |
| Toekomst             | Meerdere trainers en coachingbedrijven    |

### 1.1 Wat betekent afzonderlijke accounts?

Dit is een bewuste afwijking van de eerdere centrale accountopzet. Iedere onderneming heeft een eigen gebruikersadministratie.

Voorbeeld:

- **Onderneming A – Coaching by Gerr**: eigen gebruikersomgeving, trainer Gerr, beheerder, klant A · B · C.
- **Onderneming B – Andere coach**: volledig afzonderlijke gebruikersomgeving, trainer B, beheerder, klant D · E · F.
- **Eén gedeelde mobiele app**: de gebruiker logt in op de omgeving waarvoor zijn account is aangemaakt.

De technische consequenties:

- Een e-mailadres mag bij verschillende ondernemingen voorkomen.
- De combinatie onderneming + e-mailadres moet uniek zijn.
- Een klant heeft een eigen account per onderneming.
- Geen automatische accountkoppeling tussen ondernemingen.
- Geen centrale klantidentiteit over verschillende ondernemingen.
- Een account kan niet zelfstandig van onderneming wisselen.

Bij een klant die bij twee coaches begeleiding krijgt, zijn er dus twee afzonderlijke accounts. Dit is eenvoudiger te beveiligen en sluit aan op de gekozen accountstructuur.

## 2. Definitieve functionele productstructuur

Het product bestaat uit drie hoofdapplicaties en één gedeelde backend.

- **SaaS Control Plane**: beheer van ondernemingen, abonnementen, modules, platforminstellingen en infrastructuur.
- **Trainer Web**: dashboard, klantenbeheer, schema's, voeding, voortgang en facturatie.
- **Klantenapp**: training, voeding, voortgang, communicatie en documenten.
- **Central Application Platform**: API, bedrijfslogica, gebruikersbeheer, database, bestandsopslag en integraties.

### 2.1 SaaS Control Plane

| Module        | Verantwoordelijkheid                        |
| ------------- | ------------------------------------------- |
| Dashboard     | SaaS-statistieken en systeemstatus          |
| Ondernemingen | Aanmaken, activeren, blokkeren              |
| Accounts      | Gebruikers en toegangsrechten               |
| Abonnementen  | Plannen, prijzen en limieten                |
| Modules       | Beschikbare functionaliteit per onderneming |
| Facturatie    | Facturen aan SaaS-klanten                   |
| Integraties   | Beschikbare externe diensten                |
| Monitoring    | Technische gezondheid                       |
| Audit         | Beheeracties en beveiligingsgebeurtenissen  |

De SaaS-beheerder kan een onderneming beheren zonder automatisch toegang te krijgen tot de inhoud van persoonlijke klantdossiers.

### 2.2 Trainer Web

Navigatie: Dashboard, Klanten, Trainingen, Voeding, Voortgang, Berichten, Planning en afspraken, Facturatie, Instellingen.

De navigatie wordt per onderneming samengesteld uit de geactiveerde modules en gebruikersrechten.

Een belangrijke ontwerpkeuze: de trainer moet functionaliteiten die niet worden gebruikt kunnen uitschakelen. De configuratie moet niet alleen de zichtbaarheid van menu-items regelen, maar ook toegang tot de bijbehorende API's en gegevens.

### 2.3 Klantenapp

De gedeelde mobiele app krijgt vijf vaste hoofdonderdelen:

1. Home
2. Training
3. Voeding
4. Voortgang
5. Berichten

Afspraken, documenten, profiel en facturen worden via aanvullende schermen bereikbaar.

De app gebruikt dezelfde API als de webomgeving. Er komt dus geen afzonderlijke businesslogica in de mobiele app.

## 3. Definitieve technische architectuur

### 3.1 Technologiestack

| Onderdeel             | Technologie                       |
| --------------------- | --------------------------------- |
| Webfrontend           | Next.js + React                   |
| Mobiele app           | React Native                      |
| Backend               | NestJS + TypeScript               |
| API                   | REST + OpenAPI                    |
| Database              | PostgreSQL                        |
| ORM                   | Prisma                            |
| Authenticatie         | Eigen tenant-scoped identity      |
| Autorisatie           | RBAC + tenant policies            |
| Cache                 | Redis                             |
| Achtergrondtaken      | BullMQ                            |
| Bestandsopslag        | S3-compatible self-hosted storage |
| Realtime communicatie | WebSocket                         |
| Validatie             | Zod / backend DTO-validatie       |
| Monitoring            | Prometheus + Grafana              |
| Logging               | Loki                              |
| Tracing               | OpenTelemetry                     |
| Containers            | Docker                            |
| Orchestratie          | Kubernetes via Talos              |
| GitOps                | ArgoCD                            |
| CI/CD                 | GitHub Actions                    |

Waarom deze combinatie:

- TypeScript voor de volledige applicatieontwikkeling.
- Next.js voor de beheer- en klantwebomgeving.
- React Native voor één mobiele codebase.
- NestJS voor een gestructureerde backend met duidelijke domeinmodules.
- PostgreSQL voor relationele gegevens en tenantisolatie.
- Redis en BullMQ voor achtergrondprocessen.
- Kubernetes voor schaalbaarheid en centraal beheer.
- ArgoCD voor reproduceerbare deployments.

Geen Supabase-afhankelijkheid in het productontwerp. Backend en autorisatie worden zelf op PostgreSQL gebouwd. Daarmee blijft de applicatie onafhankelijk van een externe backenddienst.

### 3.2 Backend: modular monolith

De backend wordt één NestJS-applicatie met gescheiden domeinmodules:

Identity, Tenants, Subscriptions, Access Control, CRM, Training, Nutrition, Progress, Communication, Scheduling, Finance, Integrations, Notifications, Reporting, Files.

Modules hebben eigen services, repositories, validatie, rechten en tests. Communicatie tussen modules verloopt via gedefinieerde interfaces en events.

Geen microservices in de eerste versie. Dat betekent:

- Eén backenddeployment.
- Eén centrale database.
- Gescheiden domeinlogica.
- Interne events.
- Achtergrondworkers voor zware of vertraagde taken.
- Later afzonderlijke services mogelijk zonder het volledige platform te herschrijven.

### 3.3 API-architectuur

Centrale REST API. Voorbeeld:

```
/api/v1/auth
/api/v1/tenants
/api/v1/clients
/api/v1/intakes
/api/v1/exercises
/api/v1/workout-plans
/api/v1/workouts
/api/v1/food
/api/v1/recipes
/api/v1/nutrition-plans
/api/v1/measurements
/api/v1/progress
/api/v1/messages
/api/v1/appointments
/api/v1/invoices
/api/v1/payments
/api/v1/integrations
```

De API krijgt:

- OpenAPI-documentatie.
- Versiebeheer.
- Centrale validatie.
- Autorisatie per endpoint.
- Tenant-scoping.
- Rate limiting.
- Gestructureerde foutmeldingen.
- Idempotency voor financiële en synchronisatieacties.

## 4. Definitief datamodel

Gedeelde PostgreSQL-database met een `tenant_id` op alle ondernemingsgebonden gegevens.

### 4.1 Identity en SaaS

| Tabel               | Belangrijkste velden                | Doel                     |
| ------------------- | ----------------------------------- | ------------------------ |
| tenants             | id, name, slug, status              | Ondernemingen            |
| users               | id, tenant_id, email, password_hash | Accounts per onderneming |
| roles               | id, tenant_id, name                 | Rollen                   |
| permissions         | id, code                            | Rechten                  |
| user_roles          | user_id, role_id                    | Roltoewijzing            |
| subscriptions       | tenant_id, plan_id, status          | Abonnementen             |
| subscription_plans  | name, price, billing_period         | SaaS-abonnementen        |
| module_entitlements | tenant_id, module_key, enabled      | Moduletoegang            |
| tenant_settings     | tenant_id, key, value               | Ondernemingsinstellingen |
| tenant_branding     | tenant_id, logo, primary_color      | Huisstijl                |

Bij `users` wordt de combinatie van `tenant_id` en genormaliseerd e-mailadres uniek.

### 4.2 Klantendossiers

| Tabel                 | Doel                           |
| --------------------- | ------------------------------ |
| clients               | Centrale klantgegevens         |
| client_profiles       | Persoonlijke profielinformatie |
| client_goals          | Doelstellingen                 |
| client_intakes        | Intakeformulieren              |
| intake_answers        | Intakeantwoorden               |
| client_notes          | Coachnotities                  |
| client_documents      | Documenten                     |
| client_preferences    | Persoonlijke voorkeuren        |
| client_consents       | Toestemmingen                  |
| client_status_history | Statusgeschiedenis             |

Een klant krijgt één centraal dossier binnen de onderneming. Training, voeding, voortgang, communicatie en facturatie verwijzen naar dit klantdossier.

### 4.3 Trainingsdatabase

| Tabel                  | Doel                        |
| ---------------------- | --------------------------- |
| exercises              | Centrale oefeningendatabase |
| exercise_media         | Foto's en video's           |
| exercise_muscle_groups | Spiergroepen                |
| exercise_equipment     | Benodigd materiaal          |
| exercise_alternatives  | Alternatieve oefeningen     |
| workout_templates      | Herbruikbare templates      |
| workout_plans          | Trainingsschema's           |
| workout_plan_versions  | Historische schema-versies  |
| workout_days           | Trainingsdagen              |
| workout_exercises      | Oefeningen per trainingsdag |
| workout_sets           | Sets, reps en gewichten     |
| assigned_workout_plans | Toewijzingen                |
| workout_sessions       | Uitgevoerde trainingen      |
| workout_set_logs       | Werkelijk uitgevoerde sets  |

**Belangrijke ontwerpbeslissing:** een trainingsschema en een uitgevoerde training zijn twee verschillende gegevensstructuren. Een trainer kan een schema aanpassen zonder de historische uitvoering van een klant te wijzigen.

### 4.4 Voedingsdatabase

De hybride voedingsdatabase krijgt drie datalagen.

- **Laag 1 – Eigen centrale database**: goedgekeurde ingrediënten, voedingswaarden, producten en recepten.
- **Laag 2 – Externe databronnen**: geïmporteerde voedingsproducten, bronvermelding, externe identificaties en synchronisatie.
- **Laag 3 – Ondernemingseigen database**: eigen producten, recepten, aanpassingen en goedgekeurde voedingsschema's.

| Tabel                          | Doel                            |
| ------------------------------ | ------------------------------- |
| food_items                     | Centrale voedingsproducten      |
| food_brands                    | Merken                          |
| food_categories                | Productcategorieën              |
| food_nutrients                 | Voedingsstoffen                 |
| food_item_nutrients            | Voedingswaarden                 |
| food_ingredients               | Ingrediënten                    |
| food_allergens                 | Allergenen                      |
| food_sources                   | Externe databronnen             |
| food_source_records            | Externe productidentificaties   |
| food_import_jobs               | Import en synchronisatie        |
| tenant_food_items              | Eigen producten per onderneming |
| recipes                        | Recepten                        |
| recipe_ingredients             | Ingrediënten per recept         |
| meals                          | Maaltijden                      |
| meal_options                   | Alternatieve maaltijdkeuzes     |
| meal_option_ingredients        | Ingrediënten per alternatief    |
| nutrition_plans                | Voedingsschema's                |
| nutrition_plan_days            | Dagen binnen schema's           |
| nutrition_plan_assignments     | Klanttoewijzingen               |
| nutrition_preferences          | Voedingsvoorkeuren              |
| nutrition_preference_approvals | Goedkeuringen                   |
| food_diary_entries             | Voedingsdagboek                 |
| water_intake_entries           | Waterregistratie                |

#### Voedingsberekeningen

Alle voedingswaarden worden berekend vanuit ingrediënten en hoeveelheden.

Een ingrediënt bevat waarden per 100 gram: kilocalorieën, eiwitten, koolhydraten, vetten, vezels, suikers, zout.

Een recept berekent zijn voedingswaarden op basis van alle ingrediënten.

De maaltijdalternatieven krijgen een vergelijkingsmechanisme:

```
Δ = |A − B| / B × 100
```

Hierbij is A de voedingswaarde van een alternatief en B de doelwaarde.

Het systeem controleert afzonderlijk calorieën, eiwitten, koolhydraten, vetten en vezels.

De trainer kan toleranties instellen en moet het alternatief goedkeuren voordat het beschikbaar komt voor klanten.

**Belangrijk:** voedingswaarden worden opgeslagen met bron, datum en versie. Zo kunnen historische voedingsschema's niet ongemerkt veranderen wanneer een externe productdatabase wordt bijgewerkt.

De externe voedingsdatabron moet ook commercieel hergebruik, opslag, afbeeldingen en eventuele barcodegegevens toestaan. We nemen niet zomaar een publieke database over zonder de licentievoorwaarden te controleren.

### 4.5 Voortgang

| Tabel               | Doel                      |
| ------------------- | ------------------------- |
| measurements        | Meetmomenten              |
| measurement_types   | Soorten metingen          |
| body_measurements   | Lichaamsmetingen          |
| progress_photos     | Voortgangsfoto's          |
| progress_goals      | Doelen                    |
| goal_milestones     | Tussendoelen              |
| progress_notes      | Coachnotities             |
| progress_visibility | Wat de klant mag bekijken |

De trainer bepaalt per klant welke voortgangsinformatie zichtbaar is voor de klant.

### 4.6 Communicatie en planning

| Tabel                     | Doel                   |
| ------------------------- | ---------------------- |
| conversations             | Gesprekken             |
| conversation_participants | Deelnemers             |
| messages                  | Berichten              |
| message_attachments       | Bestanden              |
| notification_preferences  | Meldingsinstellingen   |
| notification_templates    | Notificatiesjablonen   |
| notification_deliveries   | Verzonden notificaties |
| appointments              | Afspraken              |
| appointment_reminders     | Herinneringen          |

We bouwen een interne planning voor de trainer, maar geen openbare boekingsagenda voor klanten in de MVP.

### 4.7 Facturatie

Financiën is een zelfstandig domein.

| Tabel                     | Doel                          |
| ------------------------- | ----------------------------- |
| customer_billing_profiles | Factuurgegevens van klanten   |
| invoices                  | Facturen                      |
| invoice_lines             | Factuurregels                 |
| invoice_sequences         | Factuurnummering              |
| invoice_documents         | Gegenereerde PDF's            |
| credit_notes              | Creditnota's                  |
| payments                  | Betalingsregistraties         |
| payment_allocations       | Koppeling betalingen/facturen |
| payment_methods           | Betaalmethoden                |
| financial_settings        | Financiële instellingen       |
| accounting_integrations   | Externe boekhoudkoppelingen   |
| external_invoice_mappings | Externe factuurreferenties    |

De factuur is eigendom van de eigen financiële module. Een koppeling met Moneybird kan deze vervolgens synchroniseren.

Een factuur krijgt na definitieve uitgifte een onveranderlijke inhoud. Correcties gebeuren via creditnota's en nieuwe facturen, niet door een oude factuur stilzwijgend te wijzigen.

### 4.8 Bestanden en beveiliging

Centrale tabellen:

- file_assets
- file_access_grants
- audit_logs
- user_sessions
- password_reset_tokens
- security_events
- data_export_jobs
- data_deletion_jobs

Alle gevoelige bestanden worden privé opgeslagen. De database bevat metadata en verwijzingen, geen openbare bestandslocaties.

## 5. Self-hosted infrastructuur

Aansluiten op de bestaande infrastructuurvoorkeur: Talos Kubernetes, GitOps en ArgoCD.

Er is één belangrijk verschil tussen een ontwikkelomgeving en een productieomgeving die persoonsgegevens en financiële gegevens van meerdere ondernemingen verwerkt.

De bestaande Talos-omgeving heeft momenteel één OVH-node die ook met Football Link wordt gedeeld. Daarnaast zijn netwerkpolicies nog niet afdwingbaar en ontbreekt off-site backup. Dat zijn relevante beperkingen voor deze nieuwe SaaS.

Advies: de architectuur mag aansluiten op de bestaande Kubernetes-werkwijze, maar de nieuwe SaaS mag niet afhankelijk worden van een onvoldoende geïsoleerde productieomgeving.

### 5.1 Infrastructuurontwerp

- **Internet / DNS**: TLS · DNS · Firewall
- **Ingress / Reverse Proxy**: routing · TLS termination · rate limiting
- **Talos Kubernetes – SaaS Cluster**
  - Frontend: Web + API
  - Workers: Queue + Jobs
  - Database: PostgreSQL
  - Storage: private object storage
  - Cache: Redis
  - Monitoring: metrics + logs
- **Off-site Backup Infrastructure**: database backups · WAL · bestanden · hersteltests

### 5.2 Kubernetes-structuur

| Namespace                    | Inhoud                |
| ---------------------------- | --------------------- |
| personal-training-prod       | Applicatie en API     |
| personal-training-workers    | Achtergrondtaken      |
| personal-training-data       | Database en Redis     |
| personal-training-storage    | Object storage        |
| personal-training-monitoring | Monitoring en logging |
| personal-training-ingress    | Ingress-componenten   |
| argocd                       | GitOps                |

De applicatie krijgt eigen resource requests en limits.

Database en opslag worden niet automatisch samen met de applicatie verwijderd of opnieuw uitgerold. Stateful componenten krijgen een eigen beheer- en lifecyclebeleid.

### 5.3 Netwerkbeveiliging

Cilium als netwerklaag onderzoeken en als voorkeurskeuze voor de nieuwe cluster vastleggen, met afdwingbare Kubernetes NetworkPolicies.

Vereiste netwerkregels:

- Frontend mag alleen de benodigde API-routes bereiken.
- API mag de database bereiken.
- Workers mogen alleen benodigde services bereiken.
- Database mag niet publiek toegankelijk zijn.
- Redis mag niet publiek toegankelijk zijn.
- Storage is alleen bereikbaar via geautoriseerde services.
- Monitoring krijgt uitsluitend de noodzakelijke leesrechten.

Ook uitgaand verkeer moet gecontroleerd kunnen worden, bijvoorbeeld voor Moneybird, e-mail en pushdiensten.

### 5.4 Backups en herstel

Harde productievoorwaarde.

| Onderdeel    | Strategie                          |
| ------------ | ---------------------------------- |
| PostgreSQL   | Automatische backups + PITR        |
| WAL          | Continue archivering               |
| Bestanden    | Objectversioning + backups         |
| Configuratie | Git                                |
| Secrets      | Versleutelde opslag en herstelplan |
| Off-site     | Aparte externe opslaglocatie       |
| Herstel      | Periodieke restoretests            |

Initiële ontwerpdoelen:

- RPO: maximaal 15 minuten voor de database.
- RTO: maximaal 4 uur voor de kernapplicatie.

Dit zijn streefwaarden, geen gegarandeerde prestaties. Ze moeten in de praktijk met de gekozen infrastructuur en hersteltests worden bewezen.

**Belangrijk:** een backup die nooit succesvol is teruggezet, is geen bewezen herstelstrategie.

### 5.5 GitOps en deployment

Repository-indeling:

```
personal-training-platform/
├── apps/
│   ├── admin/
│   ├── web/
│   ├── mobile/
│   └── api/
├── packages/
│   ├── shared-types/
│   ├── api-client/
│   ├── domain/
│   └── design-system/
├── services/
│   └── workers/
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

De Kubernetes-configuratie komt in een afzonderlijke deploymentrepository:

```
personal-training-platform-deploy/
├── applications/
├── environments/
│   ├── development/
│   ├── staging/
│   └── production/
├── infrastructure/
├── policies/
└── argocd/
```

GitHub Actions verzorgt testen, bouwen en image-publicatie. ArgoCD verzorgt de deployment.

Productie-updates vereisen expliciete goedkeuring. Database-migraties moeten gecontroleerd en waar nodig backward-compatible worden uitgevoerd.

## 6. Definitieve MVP-scope

De eerste release moet de belangrijkste dagelijkse werkzaamheden van een trainer oplossen.

| Functionaliteit                      | MVP         |
| ------------------------------------ | ----------- |
| SaaS-ondernemingen                   | Verplicht   |
| Afzonderlijke accounts               | Verplicht   |
| Klantenbeheer                        | Verplicht   |
| Intakeformulieren                    | Verplicht   |
| Klantendossiers                      | Verplicht   |
| Trainingsschema's                    | Verplicht   |
| Trainingsregistratie                 | Verplicht   |
| Meerdere voedingsschema's per klant  | Verplicht   |
| Voedingsdatabase en recepten         | Verplicht   |
| Gelijkwaardige maaltijdalternatieven | Verplicht   |
| Voortgang en metingen                | Verplicht   |
| Voortgangsfoto's                     | Verplicht   |
| Gedeelde mobiele app                 | Verplicht   |
| Eigen huisstijl per onderneming      | Verplicht   |
| Eigen facturatiemodule               | Verplicht   |
| Chat en pushmeldingen                | Na kern-MVP |
| Moneybird-integratie                 | Na kern-MVP |

De eerste versie kan dus al waardevol zijn voordat alle aanvullende functionaliteiten klaar zijn.

## 7. Uitvoerbare ontwikkelroadmap

Tien ontwikkeltrajecten. Iedere fase heeft concrete opleveringen en acceptatiecriteria.

1. **P0 – Projectfundament**: productdocumentatie, technische keuzes, repository, ontwikkelomgeving en CI. Eerst uitvoeren.
2. **P1 – SaaS en identity**: tenants, afzonderlijke accounts, rollen, rechten, modules en abonnementen.
3. **P2 – Klantenbeheer**: klantendossiers, intake, doelen, notities en bestanden.
4. **P3 – Trainingsmodule**: oefeningen, schema's, templates, toewijzingen en trainingsregistraties.
5. **P4 – Voedingsmodule**: voedingsdatabase, recepten, maaltijdalternatieven en voedingsschema's.
6. **P5 – Voortgang**: metingen, foto's, doelen en rapportages.
7. **P6 – Mobiele app**: gedeelde iOS- en Android-app, authenticatie en kernfunctionaliteit.
8. **P7 – Communicatie**: chat, berichten, bestanden en notificaties.
9. **P8 – Facturatie**: eigen facturen, PDF's, betalingen en financiële administratie.
10. **P9 – Integraties en productie**: Moneybird, externe databronnen, monitoring, hersteltests en productievalidatie.

### 7.1 Concrete uitvoering per fase

| Fase | Concrete oplevering             | Gereed wanneer                                   |
| ---- | ------------------------------- | ------------------------------------------------ |
| P0   | Repository, documentatie, CI/CD | Basis reproduceerbaar                            |
| P1   | SaaS Control Plane              | Twee tenants volledig geïsoleerd                 |
| P2   | CRM                             | Complete klantregistratie                        |
| P3   | Training                        | Volledige training kan worden geregistreerd      |
| P4   | Voeding                         | Trainer kan goedgekeurde voedingsschema's bouwen |
| P5   | Voortgang                       | Historische resultaten inzichtelijk              |
| P6   | Mobiel                          | Klant kan zelfstandig programma volgen           |
| P7   | Communicatie                    | Betrouwbare berichten en meldingen               |
| P8   | Finance                         | Facturen correct aanmaken en beheren             |
| P9   | Integraties                     | Synchronisatie en productieherstel bewezen       |

#### Verplichte acceptatietests

**Tenantisolatie**

- Gebruiker A kan geen klant van B opvragen.
- Gebruiker A kan geen bestanden van B openen.
- API-aanroepen met gemanipuleerde identifiers geven geen toegang.
- Database-RLS voorkomt ongeautoriseerde toegang.

**Training**

- Wijzigingen aan toekomstige schema's wijzigen geen historische trainingen.
- Registraties blijven behouden bij synchronisatie.
- Dubbele inzendingen veroorzaken geen dubbele trainingsregistraties.

**Voeding**

- Berekeningen kloppen op basis van ingrediënten en porties.
- Maaltijdalternatieven voldoen aan ingestelde toleranties.
- Ongeautoriseerde voedingswijzigingen worden geblokkeerd.
- Externe voedingsupdates veranderen geen reeds toegewezen historische schema's.

**Facturatie**

- Factuurnummers zijn uniek.
- Uitgegeven facturen zijn onveranderlijk.
- Dubbele betaalmeldingen veroorzaken geen dubbele verwerking.
- Creditnota's zijn correct gekoppeld aan oorspronkelijke facturen.

**Infrastructuur**

- Backups kunnen daadwerkelijk worden teruggezet.
- Database is niet publiek bereikbaar.
- Netwerkpolicies worden aantoonbaar afgedwongen.
- Applicatie kan opnieuw worden uitgerold zonder verlies van gegevens.

## 8. Functionele details die bewust zijn uitgesteld

| Functionaliteit                     | Latere fase          |
| ----------------------------------- | -------------------- |
| Productscanner/barcodescanner       | Voedingsuitbreiding  |
| Gezondere productalternatieven      | Voedingsuitbreiding  |
| Uitgebreide externe productdatabase | Voedingsuitbreiding  |
| Sporthorloges                       | Integraties          |
| Groepsprogramma's                   | Business-uitbreiding |
| Challenges                          | Business-uitbreiding |
| Meerdere trainers                   | Business-uitbreiding |
| Zelfstandig afspraken boeken        | Niet gepland         |
| AI-functionaliteit                  | Uitgesloten          |
| Websitebuilder                      | Uitgesloten          |
| Aparte branded apps                 | Uitgesloten          |

## 9. Definitieve projectdocumentatie

Documenten die P0 moet opleveren, als bron van waarheid voor Claude Code:

| Document                | Inhoud                                                  |
| ----------------------- | ------------------------------------------------------- |
| PRODUCT_VISION.md       | Productdoel, doelgroepen, SaaS-model en uitgangspunten  |
| FUNCTIONAL_DESIGN.md    | Alle modules, workflows, schermen en acceptatiecriteria |
| SAAS_ARCHITECTURE.md    | Applicatiearchitectuur en technische keuzes             |
| DATABASE_DESIGN.md      | Entiteiten, relaties, constraints en tenantisolatie     |
| IDENTITY_ACCESS.md      | Afzonderlijke accounts, rollen en rechten               |
| NUTRITION_ENGINE.md     | Voedingsdatabase, berekeningen en maaltijdalternatieven |
| FINANCE_ARCHITECTURE.md | Eigen facturatie en externe integraties                 |
| INFRASTRUCTURE.md       | Talos, Kubernetes, storage, netwerk en GitOps           |
| SECURITY_PRIVACY.md     | AVG, beveiliging, audit en gegevensbescherming          |
| MOBILE_APP.md           | Gedeelde mobiele app en navigatie                       |
| DESIGN_SYSTEM.md        | Centrale merkidentiteit en tenantbranding               |
| ROADMAP.md              | Fases, afhankelijkheden en acceptatiecriteria           |
| DECISIONS.md            | Vastgestelde architectuurbeslissingen en wijzigingen    |

### 9.1 Regels voor de ontwikkelaar

1. Geen wijzigingen aan de architectuur zonder documentatie.
2. Geen code voor modules die niet in de goedgekeurde roadmap staan.
3. Geen productieacties of commits zonder opdracht.
4. Geen tenantgebonden tabellen zonder tenantisolatie.
5. Geen businesslogica rechtstreeks in de frontend.
6. Geen financiële berekeningen uitsluitend in de frontend.
7. Geen verlies van historische trainings- of voedingsgegevens.
8. Geen externe integratie zonder adapter en foutafhandeling.
9. Geen migratie zonder migratietest en rollbackstrategie.
10. Iedere module moet zelfstandig testbaar zijn.

## 10. Nog openstaande technische uitvoeringsdetails

| Onderwerp                            | Status                     |
| ------------------------------------ | -------------------------- |
| Definitieve productnaam              | Open                       |
| Domeinnaam                           | Open                       |
| Betaalprovider                       | Open                       |
| Nederlandse btw- en factuurvalidatie | Voor P8 vaststellen        |
| Concrete voedingsdatabron            | Voor P4 vaststellen        |
| Concrete object-storage-oplossing    | Voor P0/P1 vaststellen     |
| Database HA-opstelling               | Voor productie vaststellen |
| iOS/Android publicatieaccounts       | Voor P6 regelen            |
| Abonnementsprijzen                   | Voor commerciële lancering |

Deze punten blokkeren het functionele ontwerp niet.

## 11. Advies: eerst P0 uitvoeren

Niet direct alle modules programmeren. De grootste winst zit in het goed vastleggen van de basis voordat de implementatie start.

Eerste opdracht: het volledige projectfundament en de technische documentatie opstellen, zonder applicatiefunctionaliteit te implementeren.

- Projectrepository controleren.
- Projectstructuur vastleggen.
- Definitieve documentatie schrijven.
- Datamodel ontwerpen.
- Architectuurkeuzes vastleggen.
- Securitymodel vastleggen.
- Infrastructuurontwerp maken.
- Roadmap omzetten naar concrete ontwikkeltaken.
- Afhankelijkheden en ontbrekende beslissingen registreren.

Daarna pas P1 starten.

Belangrijkste architectuurkeuzes: afzonderlijke accounts per onderneming, één gedeelde mobiele app, een hybride voedingsdatabase, eigen facturatie en self-hosted Kubernetes.

**Het resultaat moet een platform zijn waarin Coaching by Gerr vandaag kan werken, maar waarin een volgende personal trainer zonder maatwerk een eigen onderneming kan starten.**
