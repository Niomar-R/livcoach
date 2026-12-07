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
| D-026 | Mobiel | React Native, één codebase. Geen businesslogica in de app. |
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

Bevestigd door de opdrachtgever op 7 december 2026.

| Nr | Onderwerp | Beslissing |
|---|---|---|
| D-050 | Werknaam | **LivCoach**, voorlopig. Package-scope `@livcoach/*`, namespaces `livcoach-*` in plaats van `personal-training-*`. De definitieve productnaam blijft open (D-100). |
| D-051 | Taal | Documentatie in het Nederlands. Code, tabelnamen, API en modulenamen in het Engels. |
| D-052 | Reikwijdte P0 | Documentatie, monorepo-skelet en CI. Geen applicatiefunctionaliteit. |
| D-053 | Monorepo-tooling | pnpm workspaces + Turborepo. |
| D-054 | Deploymentrepository in P0 | Alleen ontwerpen in [INFRASTRUCTURE.md](INFRASTRUCTURE.md). Niet aanmaken, geen wijzigingen in bestaande deploymentrepo's of clusters. |

## 4. Voorstellen

De bron laat deze punten open. Ze zijn in P0 uitgewerkt omdat latere fases erop bouwen. Elk voorstel wacht op bevestiging.

| Nr | Onderwerp | Voorstel | Uitgewerkt in | Uiterlijk |
|---|---|---|---|---|
| D-060 | Tenantkeuze bij login | Uitnodigingslink legt de onderneming vast op het apparaat; ondernemingscode als terugval. Web gebruikt een pad of subdomein per onderneming. | [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md) §3 | P1 |
| D-061 | Platformbeheerders | Eigen tabel en eigen sessies, gescheiden van `users`. Aparte databaserol zonder rechten op dossiertabellen. | [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md) §8 | P1 |
| D-062 | RLS-mechanisme | Applicatie verbindt met een niet-eigenaar rol zonder `BYPASSRLS`; tenant per transactie via `set_config('app.tenant_id', …, true)`; policies als ruwe SQL in migraties; `FORCE ROW LEVEL SECURITY`. | [DATABASE_DESIGN.md](DATABASE_DESIGN.md) §3 | P1 |
| D-063 | Samengestelde sleutels | Tenanttabellen krijgen `UNIQUE (tenant_id, id)`; verwijzingen tussen tenanttabellen gebruiken `(tenant_id, …_id)` zodat een rij nooit naar een andere onderneming kan wijzen. | [DATABASE_DESIGN.md](DATABASE_DESIGN.md) §2 | P1 |
| D-064 | Primaire sleutels | UUID versie 7. | [DATABASE_DESIGN.md](DATABASE_DESIGN.md) §2 | P1 |
| D-065 | Gemengde tabellen | Bibliotheektabellen (oefeningen, recepten, meettypen) hebben een optionele `tenant_id`: leeg betekent platformbreed en alleen-lezen voor ondernemingen. | [DATABASE_DESIGN.md](DATABASE_DESIGN.md) §3.4 | P3 |
| D-066 | Sessies | Kortlevend toegangstoken plus roterend verversingstoken, server-side intrekbaar via `user_sessions`. | [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md) §5 | P1 |
| D-067 | Wachtwoordopslag | Argon2id. | [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md) §4 | P1 |
| D-068 | Klantaccounts | Alleen via uitnodiging door de trainer. Geen zelfregistratie. | [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md) §6 | P1 |
| D-069 | Tweestapsverificatie | Verplicht voor platformbeheerders; beschikbaar voor eigenaren en trainers. | [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md) §4 | P1 |
| D-070 | Geldbedragen | Gehele getallen in centen plus valutacode; btw-tarief en bedragen worden per factuurregel vastgelegd. | [FINANCE_ARCHITECTURE.md](FINANCE_ARCHITECTURE.md) | P8 |
| D-071 | Factuurnummering | Doorlopend per onderneming en reeks, toegekend bij definitieve uitgifte onder een rijvergrendeling. | [FINANCE_ARCHITECTURE.md](FINANCE_ARCHITECTURE.md) | P8 |
| D-072 | Aanvullende tabellen | `platform_admins`, `platform_admin_sessions`, `role_permissions`, `tenant_invitations`, `idempotency_keys`, `outbox_events`. Ze ontbreken in de bron maar zijn nodig voor D-061, D-028, D-068 en D-024. | [DATABASE_DESIGN.md](DATABASE_DESIGN.md) §4 | P1 |
| D-073 | Betrouwbare events | Outbox-patroon voor events die buiten de transactie effect hebben. | [SAAS_ARCHITECTURE.md](SAAS_ARCHITECTURE.md) | P1 |
| D-074 | Versies voedingsschema's | Onveranderlijke waardeversies per product, een onveranderlijke planversie per toewijzing en vastgelegde totalen als controle. Vraagt twee tabellen die niet in de bron staan: `nutrition_plan_versions` en `tenant_food_item_nutrients`. | [NUTRITION_ENGINE.md](NUTRITION_ENGINE.md) | P4 |
| D-075 | Volgorde roadmap | Facturatie is MVP-verplicht maar staat na communicatie. Zie het voorstel in [ROADMAP.md](ROADMAP.md). De volgorde uit de bron geldt tot hierover is beslist. | [ROADMAP.md](ROADMAP.md) | P6 |
| D-076 | CI-runners | GitHub-hosted runners in P0. Een self-hosted runner vraagt een wijziging in de deploymentrepository en volgt pas op verzoek. | [INFRASTRUCTURE.md](INFRASTRUCTURE.md) | P9 |
| D-077 | Productiecluster | Productie draait niet op de huidige gedeelde OVH-node zolang netwerkpolicies niet afdwingbaar zijn en off-site backup ontbreekt. | [INFRASTRUCTURE.md](INFRASTRUCTURE.md) | P9 |
| D-078 | Geheimen | External Secrets Operator + Vault in het cluster, SOPS + age alleen voor Talos-bestanden, gelijk aan de bestaande werkwijze. | [INFRASTRUCTURE.md](INFRASTRUCTURE.md) | P9 |

## 5. Open

| Nr | Onderwerp | Toelichting | Uiterlijk |
|---|---|---|---|
| D-100 | Definitieve productnaam | Werknaam LivCoach (D-050). Hernoemen raakt package-scope, namespaces, app-identifiers en domein. | Vóór P6 (app-identifiers zijn na publicatie niet meer te wijzigen) |
| D-101 | Domeinnaam | Bepaalt ook de vorm van tenant-URL's (D-060). | P1 |
| D-102 | Betaalprovider | Bepaalt de invulling van `payment_methods` en de webhookverwerking. | P8 |
| D-103 | Nederlandse btw- en factuurvalidatie | Wettelijke factuureisen, btw-tarieven, KOR, bewaarplicht. | P8 |
| D-104 | Externe voedingsdatabron | Licentie moet commercieel hergebruik, opslag, afbeeldingen en barcodes toestaan. | P4 |
| D-105 | Object-storage-oplossing | S3-compatible en self-hosted staat vast (D-030); het concrete product niet. Zie de afweging in [INFRASTRUCTURE.md](INFRASTRUCTURE.md). | P1 |
| D-106 | Database-HA | Enkelvoudige instantie met PITR of een replicatieopstelling. | Vóór productie |
| D-107 | Publicatieaccounts iOS en Android | Op naam van het platform, niet van een onderneming. | P6 |
| D-108 | Abonnementsprijzen | Vulling van `subscription_plans`. | Vóór commerciële lancering |
| D-109 | Expo of bare React Native | Afweging in [MOBILE_APP.md](MOBILE_APP.md). | P6 |
| D-110 | E-maildienst | Nodig voor uitnodigingen en wachtwoordherstel. Self-hosted of externe verzender. | P1 |
| D-111 | Ondersteuningstoegang | Of en hoe een platformbeheerder tijdelijk in een dossier mag kijken, met toestemming van de onderneming. Zonder besluit bestaat deze toegang niet. | Vóór productie |
| D-112 | Bewaartermijnen | Per gegevenssoort, inclusief de fiscale bewaarplicht voor facturen tegenover verwijderverzoeken. Zie [SECURITY_PRIVACY.md](SECURITY_PRIVACY.md). | Vóór productie |
| D-113 | Meerdere trainers per onderneming | Uitgesteld als functionaliteit (D-018). Het rollenmodel houdt er rekening mee; de zichtbaarheid van klanten tussen trainers is niet uitgewerkt. | Business-uitbreiding |
| D-114 | Fase van Planning en afspraken | De bron heeft tabellen en een menu-item, maar geen fase. Aanname in [FUNCTIONAL_DESIGN.md](FUNCTIONAL_DESIGN.md): P7. | P6 |
| D-115 | Trainer-dashboard | Geen inhoud of fase in de bron. Aanname: eenvoudige basis vanaf P2. | P2 |
| D-116 | Fase van de huisstijl | MVP-verplicht, geen fase in de bron. Aanname: instellen in P1, toepassen in web en app in de fase die het scherm bouwt. | P1 |
| D-117 | Pakketten | De intake spreekt over pakketten die klanten niet zelf afsluiten; het datamodel kent geen pakket of lidmaatschap. Zonder besluit is een pakket geen entiteit en alleen een factuurregel. | P8 |
| D-118 | Tab Berichten vóór P7 | De app heeft vijf vaste tabs, maar chat volgt na de kern-MVP. Aanname: de tab toont een lege staat tot P7. | P6 |
| D-119 | Tenantkleuren | De bron noemt "kleuren", het datamodel alleen `primary_color`. Aanname in [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md): primaire kleur verplicht, accentkleur optioneel. | P1 |
| D-120 | Afwijken van toleranties | Of een trainer een maaltijdalternatief buiten de ingestelde tolerantie bewust mag goedkeuren. Zonder besluit: nee. | P4 |
| D-121 | Standaardzichtbaarheid | Wat een nieuwe klant ziet van voortgang en facturen voordat de trainer iets instelt. Aanname: niets. | P5 |
| D-122 | Afbakening voedingsbron | De bron noemt de voedingsdatabase in P4, externe databronnen in P9 en een uitgebreide productdatabase als latere uitbreiding. Voorstel in [ROADMAP.md](ROADMAP.md): P4 bouwt de drie lagen, de adapter en één bron. | P4 |
| D-123 | Betekenis van "kern-MVP" | De bron gebruikt de term zonder definitie; hij bepaalt wat vóór de eerste ingebruikname af moet zijn. Hangt samen met D-075. | P6 |
| D-124 | Eigenaar van gedeelde tabellen | Welke backendmodule eigenaar is van `audit_logs`, `security_events`, `data_export_jobs` en `data_deletion_jobs`. Voorstel in [SAAS_ARCHITECTURE.md](SAAS_ARCHITECTURE.md). | P1 |

## 6. Wijzigingslog

| Datum | Wijziging |
|---|---|
| 2026-12-07 | Register aangemaakt in P0. D-001 tot en met D-039 overgenomen uit de bron. D-050 tot en met D-054 bevestigd. D-060 tot en met D-078 als voorstel vastgelegd. |
