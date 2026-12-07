# Productvisie LivCoach

Dit document beschrijft het doel van LivCoach, de doelgroepen, het SaaS-model en de uitgangspunten waarop alle verdere ontwerpkeuzes rusten. Het legt ook vast welke nuances uit de intake van Coaching by Gerr de MVP sturen, welke functionaliteit bewust niet wordt gebouwd en wat de MVP-scope is. Het document is bedoeld voor opdrachtgever en ontwikkelaars en is, samen met [FUNCTIONAL_DESIGN.md](FUNCTIONAL_DESIGN.md), de bron voor de inhoudelijke afbakening van latere fases. De vastgestelde input staat in [bron/PRODUCTFUNDAMENT.md](bron/PRODUCTFUNDAMENT.md); wijzigingen aan beslissingen lopen via [DECISIONS.md](DECISIONS.md).

LivCoach is de werknaam (voorlopig). De definitieve productnaam en domeinnaam zijn open punten (zie hoofdstuk 9).

## 1. Productdoel

LivCoach is een zelfstandig, multi-tenant SaaS-product voor personal trainers, online coaches en coachingbedrijven. Het product lost de dagelijkse werkzaamheden van een trainer op in één omgeving: klantenbeheer, intake, trainingsschema's, voedingsschema's, voortgang, communicatie, planning en facturatie.

Het resultaat moet een platform zijn waarin Coaching by Gerr vandaag kan werken, maar waarin een volgende personal trainer zonder maatwerk een eigen onderneming kan starten. De eerste klant is daarmee de eerste implementatie van een generiek platform en niet de maat waaraan het product wordt gebouwd.

## 2. Doelgroepen

| Doelgroep | Rol in het product | Toelichting |
|---|---|---|
| Zelfstandig personal trainer (eerste klant: Coaching by Gerr) | Trainer en beheerder van de eigen onderneming | Werkt alleen en voert het beheer zelf uit. |
| Online coach | Trainer | Begeleidt klanten volledig op afstand via de app. |
| Coachingbedrijf | Meerdere trainers, beheerder | Meerdere trainers per onderneming is een latere business-uitbreiding (zie hoofdstuk 7). |
| Klant van een onderneming | Eindgebruiker van de klantenapp | Volgt training en voeding, registreert en bekijkt voortgang, communiceert met de trainer. |
| SaaS-beheerder (platformeigenaar) | Beheerder van de Control Plane | Beheert ondernemingen, abonnementen en modules, zonder automatisch toegang tot persoonlijke klantdossiers. |

De rollen en rechten zijn uitgewerkt in [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md).

## 3. SaaS-model

Het product bestaat uit drie hoofdapplicaties en één gedeelde backend.

| Onderdeel | Gebruiker | Doel |
|---|---|---|
| SaaS Control Plane | SaaS-beheerder | Beheer van ondernemingen, abonnementen, modules, platforminstellingen en infrastructuur. |
| Trainer Web | Trainer en beheerder van de onderneming | Dashboard, klantenbeheer, schema's, voeding, voortgang en facturatie. |
| Klantenapp (gedeelde iOS/Android-app) | Klant | Training, voeding, voortgang, communicatie en documenten. |
| Central Application Platform | Alle applicaties | API, bedrijfslogica, gebruikersbeheer, database, bestandsopslag en integraties. |

De belangrijkste SaaS-keuzes uit het productfundament:

| Onderwerp | Keuze |
|---|---|
| Tenantmodel | Multi-tenant, gedeeld PostgreSQL-schema, isolatie via tenant-ID, RLS en server-side autorisatie. |
| Accounts | Afzonderlijke accounts per onderneming. Een e-mailadres mag bij meerdere ondernemingen voorkomen; de combinatie onderneming plus e-mailadres is uniek. Geen centrale klantidentiteit en geen automatische accountkoppeling tussen ondernemingen. Een account kan niet zelfstandig van onderneming wisselen. |
| Branding | Eén centraal platformmerk, daarbinnen per onderneming een eigen logo, eigen kleuren en eigen afbeeldingen. Zie [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md). |
| Mobiele app | Eén gedeelde iOS- en Android-app voor alle ondernemingen. Zie [MOBILE_APP.md](MOBILE_APP.md). |
| Modules | Functionaliteit is per onderneming in- en uitschakelbaar. Uitschakelen blokkeert ook de bijbehorende API en gegevens, niet alleen het menu-item. |
| Facturatie | Volledig eigen facturatiemodule; externe boekhoudpakketten zijn optionele integraties. |

De technische uitwerking staat in [SAAS_ARCHITECTURE.md](SAAS_ARCHITECTURE.md), [DATABASE_DESIGN.md](DATABASE_DESIGN.md) en [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md).

## 4. Uitgangspunten

1. **Generiek platform, eerste klant als eerste implementatie.** Er wordt niets gebouwd dat alleen voor Coaching by Gerr geldt. Klantspecifieke wensen worden vertaald naar instelbare gedragingen per onderneming.
2. **De trainer houdt de regie.** Pakketten, afspraken, voedingsvoorkeuren, maaltijdalternatieven en de zichtbaarheid van voortgang worden door de trainer bepaald of goedgekeurd.
3. **Geen functionaliteit die alleen complexiteit oplevert.** Wat niet bijdraagt aan klantenbeheer, voortgang of trainings- en voedingsschema's, komt niet in de MVP.
4. **Strikte tenantisolatie.** Een onderneming ziet nooit gegevens van een andere onderneming. Dit wordt op meerdere lagen afgedwongen en is een verplichte acceptatietest.
5. **Historische gegevens zijn onaantastbaar.** Een trainingsschema en een uitgevoerde training zijn verschillende gegevens; voedingswaarden worden opgeslagen met bron, datum en versie; uitgegeven facturen zijn onveranderlijk.
6. **Eén API, geen businesslogica in de clients.** Web en mobiel gebruiken dezelfde REST API. Berekeningen (voeding, financieel) en regels (goedkeuring, toleranties, zichtbaarheid) draaien uitsluitend in de backend.
7. **Modulaire monoliet.** Eén backend met gescheiden domeinmodules; geen microservices in de eerste versie.
8. **Self-hosted en onafhankelijk.** Geen afhankelijkheid van een externe backenddienst; hosting op eigen Kubernetes-infrastructuur. Zie [INFRASTRUCTURE.md](INFRASTRUCTURE.md).
9. **Gezondheidsgegevens zijn bijzondere persoonsgegevens.** Metingen, voortgangsfoto's en intakegegevens worden met de bijbehorende zorgvuldigheid verwerkt. Zie [SECURITY_PRIVACY.md](SECURITY_PRIVACY.md).
10. **Geen AI-functionaliteit.** Uitgesloten van het product.

## 5. De intake van Coaching by Gerr en hoe die de MVP stuurt

De oorspronkelijke intake van 2 december is opnieuw als uitgangspunt genomen. De volgende nuances zijn leidend voor de MVP.

| Nuance uit de intake | Betekenis voor het product | Uitwerking |
|---|---|---|
| Gerr werkt alleen en wil zelf het beheer uitvoeren. | De trainer is ook beheerder van de eigen onderneming. Beheer moet zonder technische kennis of hulp van de SaaS-beheerder kunnen. Meerdere trainers per onderneming is niet nodig voor de MVP. | Instellingen, gebruikers, modules en huisstijl zijn voor de trainer bereikbaar in Trainer Web (module Instellingen). |
| Klanten kunnen niet zelfstandig een pakket afsluiten; dit gebeurt na persoonlijk contact. | Er is geen aanmeldflow, webwinkel of betaalstroom voor klanten. De trainer maakt het klantdossier aan en nodigt de klant uit. | Klantaccounts ontstaan alleen via uitnodiging door de trainer. Zie FUNCTIONAL_DESIGN.md, module Klantenbeheer. |
| Klanten mogen niet zelfstandig afspraken inplannen. | Geen boekingsagenda voor klanten; alleen de trainer plant. | Interne planning voor de trainer; klanten zien hun afspraken alleen. |
| Gerr wil geen aparte agenda-functionaliteit voor klanten. | Afspraken zijn in de app een aanvullend scherm, geen hoofdtab en geen agenda met beschikbaarheid. | Zie [MOBILE_APP.md](MOBILE_APP.md). |
| Voedingsvoorkeuren die klanten invoeren moeten eerst door de trainer worden goedgekeurd. | Een voorkeur van de klant is een voorstel en werkt pas door na goedkeuring. | Goedkeuringsworkflow in module Voeding. |
| Maaltijdalternatieven moeten binnen vastgestelde voedingswaarden blijven. | Het systeem controleert alternatieven op toleranties en de trainer moet ze goedkeuren voordat klanten ze zien. | Zie [NUTRITION_ENGINE.md](NUTRITION_ENGINE.md). |
| Moneybird wordt momenteel gebruikt. | Er komt een eigen facturatiemodule; Moneybird is een optionele integratie die na de kern-MVP volgt. | Zie [FINANCE_ARCHITECTURE.md](FINANCE_ARCHITECTURE.md). |
| Een eigen website is niet nodig. | Geen websitebuilder en geen publieke site per onderneming. | Uitgesloten (hoofdstuk 7). |
| De drie belangrijkste onderdelen bij de eerste lancering zijn klantenbeheer, voortgang en trainings- en voedingsschema's. | Deze drie bepalen de prioriteit en de definitie van "gereed" voor de MVP. | MVP-scope in hoofdstuk 6; fasering in [ROADMAP.md](ROADMAP.md). |

## 6. MVP-scope

De eerste release moet de belangrijkste dagelijkse werkzaamheden van een trainer oplossen. De eerste versie kan al waardevol zijn voordat alle aanvullende functionaliteit klaar is.

| Functionaliteit | MVP | Fase |
|---|---|---|
| SaaS-ondernemingen | Verplicht | P1 |
| Afzonderlijke accounts | Verplicht | P1 |
| Klantenbeheer | Verplicht | P2 |
| Intakeformulieren | Verplicht | P2 |
| Klantendossiers | Verplicht | P2 |
| Trainingsschema's | Verplicht | P3 |
| Trainingsregistratie | Verplicht | P3 |
| Meerdere voedingsschema's per klant | Verplicht | P4 |
| Voedingsdatabase en recepten | Verplicht | P4 |
| Gelijkwaardige maaltijdalternatieven | Verplicht | P4 |
| Voortgang en metingen | Verplicht | P5 |
| Voortgangsfoto's | Verplicht | P5 |
| Gedeelde mobiele app | Verplicht | P6 |
| Eigen huisstijl per onderneming | Verplicht | P1 (instellen), P6 (toepassen in app) |
| Eigen facturatiemodule | Verplicht | P8 |
| Chat en pushmeldingen | Na kern-MVP | P7 |
| Moneybird-integratie | Na kern-MVP | P9 |

Fasering volgens de roadmap in het productfundament; het faseoverzicht staat in [ROADMAP.md](ROADMAP.md). De fase bij "Eigen huisstijl" is een aanname van dit document (zie Open punten).

Een MVP-onderdeel is pas gereed wanneer de acceptatiecriteria uit [FUNCTIONAL_DESIGN.md](FUNCTIONAL_DESIGN.md) en de verplichte acceptatietests uit het productfundament (tenantisolatie, training, voeding, facturatie, infrastructuur) slagen.

## 7. Wat bewust niet wordt gebouwd

Dit overzicht volgt hoofdstuk 8 van het productfundament. "Uitgesloten" betekent dat de functionaliteit niet in het product komt; "niet gepland" betekent dat er geen plan is; de overige items zijn uitgesteld naar een latere uitbreiding.

| Functionaliteit | Status | Latere fase |
|---|---|---|
| Productscanner/barcodescanner | Uitgesteld | Voedingsuitbreiding |
| Gezondere productalternatieven | Uitgesteld | Voedingsuitbreiding |
| Uitgebreide externe productdatabase | Uitgesteld | Voedingsuitbreiding |
| Sporthorloges | Uitgesteld | Integraties |
| Groepsprogramma's | Uitgesteld | Business-uitbreiding |
| Challenges | Uitgesteld | Business-uitbreiding |
| Meerdere trainers | Uitgesteld | Business-uitbreiding |
| Zelfstandig afspraken boeken | Niet gepland | Niet gepland |
| AI-functionaliteit | Uitgesloten | Uitgesloten |
| Websitebuilder | Uitgesloten | Uitgesloten |
| Aparte branded apps | Uitgesloten | Uitgesloten |

Aanvullend volgt uit de intake en het fundament dat er geen zelfstandige pakketafsluiting door klanten komt, geen agenda-functionaliteit voor klanten en geen centrale klantidentiteit over ondernemingen heen.

Regel 2 uit de ontwikkelregels (hoofdstuk 9.1 van het fundament) blijft van kracht: er wordt geen code geschreven voor modules die niet in de goedgekeurde roadmap staan.

## 8. Succescriteria voor de eerste lancering

De volgende criteria zijn afgeleid uit het fundament; ze zijn geen aanvullende beslissingen.

| Criterium | Toetsing |
|---|---|
| Coaching by Gerr kan klanten beheren, schema's opstellen en voortgang volgen zonder hulp van de SaaS-beheerder. | Acceptatiecriteria in FUNCTIONAL_DESIGN.md, modules Klantenbeheer, Training, Voeding, Voortgang. |
| Een tweede onderneming kan zonder maatwerk worden aangemaakt. | P1-oplevering: twee tenants volledig geïsoleerd. |
| Een klant kan zelfstandig het programma volgen in de gedeelde app. | P6-oplevering. |
| Facturen worden correct aangemaakt en beheerd. | P8-oplevering en acceptatietests facturatie. |
| Backups zijn aantoonbaar terug te zetten. | Acceptatietests infrastructuur (P9). |

## 9. Open punten

De volgende punten komen uit het productfundament (hoofdstuk 10) of zijn bij het schrijven van dit document gevonden. Beslissingen worden vastgelegd in [DECISIONS.md](DECISIONS.md).

| Onderwerp | Status |
|---|---|
| Definitieve productnaam | Open (LivCoach is de werknaam). |
| Domeinnaam | Open. |
| Abonnementsprijzen | Voor commerciële lancering. |
| Betaalprovider | Open. |
| Fase waarin "Eigen huisstijl per onderneming" volledig geleverd wordt | Het fundament noemt het als MVP-verplicht zonder fase. Aanname in dit document: instellen in P1 (Instellingen), toepassen in web en mobiel per fase van de betreffende applicatie. |
| Het begrip "pakket" | Het fundament noemt dat klanten geen pakket zelf afsluiten, maar het datamodel bevat geen pakket- of lidmaatschapsentiteit. Open: wordt een pakket alleen een factuurregel/afspraak buiten het systeem, of een eigen entiteit? Dit document gaat uit van het eerste (geen entiteit) tot een beslissing is genomen. |
