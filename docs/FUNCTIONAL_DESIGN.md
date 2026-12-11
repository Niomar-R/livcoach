# Functioneel ontwerp LivCoach

Dit document beschrijft per applicatie (Control Plane, Trainer Web, Klantenapp) en per domein (klantenbeheer, intake, training, voeding, voortgang, communicatie, planning, facturatie, instellingen) de workflows, schermen, rollen, bedrijfsregels en toetsbare acceptatiecriteria. Het is de bron voor de inhoudelijke oplevering van de fases P1 tot en met P9. Technische uitwerking staat in [SAAS_ARCHITECTURE.md](SAAS_ARCHITECTURE.md), [DATABASE_DESIGN.md](DATABASE_DESIGN.md), [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md), [NUTRITION_ENGINE.md](NUTRITION_ENGINE.md) en [FINANCE_ARCHITECTURE.md](FINANCE_ARCHITECTURE.md). De productcontext staat in [PRODUCT_VISION.md](PRODUCT_VISION.md); de mobiele schermstructuur in [MOBILE_APP.md](MOBILE_APP.md).

## 1. Leeswijzer

### 1.1 Fase en MVP-markering

Elk onderdeel heeft een fase (P1 tot en met P9, zie [ROADMAP.md](ROADMAP.md)) en een status.

| Status | Betekenis |
|---|---|
| MVP | Verplicht voor de eerste release (hoofdstuk 6 van het productfundament). |
| Na kern-MVP | Wordt na de kern-MVP opgeleverd (chat, pushmeldingen, Moneybird-integratie). |
| Open | Het fundament geeft geen fase of status; zie Open punten. |

### 1.2 Rollen

De rollen zijn hier functioneel beschreven; de technische uitwerking (rechten, policies) staat in [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md).

| Rol | Omschrijving |
|---|---|
| SaaS-beheerder | Beheert het platform via de Control Plane. Heeft geen automatische toegang tot de inhoud van klantdossiers. |
| Beheerder (tenant) | Beheert de onderneming: gebruikers, modules die zijn toegestaan, instellingen, huisstijl. |
| Trainer | Werkt met klanten, schema's, voeding, voortgang, berichten, planning en facturatie. Bij Coaching by Gerr is dezelfde persoon beheerder en trainer. |
| Klant | Eindgebruiker van de klantenapp; ziet alleen eigen gegevens. |

### 1.3 Identificatie van criteria

Acceptatiecriteria hebben een code (bijvoorbeeld CL-03) en zijn zo geformuleerd dat ze met een test (unit, integratie of end-to-end) of een duidelijke handmatige controle kunnen worden vastgesteld. Het voorvoegsel geeft het domein aan.

| Voorvoegsel | Domein |
|---|---|
| CP | Control Plane |
| XM | Dwarsdoorsnijdend (tenants, modules, autorisatie) |
| CL | Klantenbeheer |
| IN | Intake |
| TR | Training |
| NU | Voeding |
| PR | Voortgang |
| CM | Communicatie |
| PL | Planning |
| FI | Facturatie |
| ST | Instellingen |
| AP | Klantenapp (aanvullend op de domeinen) |

## 2. Overzicht modules en fasering

| Applicatie of domein | Onderdeel | Fase | Status |
|---|---|---|---|
| Control Plane | Ondernemingen, Accounts, Abonnementen, Modules | P1 | MVP |
| Control Plane | Dashboard, Audit | P1 | MVP (omvang zie 3.6) |
| Control Plane | Facturatie aan SaaS-klanten | P7 | Open (zie 3.7) |
| Control Plane | Integraties, Monitoring | P9 | MVP (operationeel) |
| Trainer Web | Instellingen, gebruikersbeheer, huisstijl, modules | P1 | MVP |
| Trainer Web | Klantenbeheer, klantdossier, notities, documenten | P2 | MVP |
| Trainer Web | Pakketten (definiëren en aan klanten koppelen, D-117) | P2 | MVP |
| Trainer Web | Intake | P2 | MVP |
| Trainer Web | Trainingen | P3 | MVP |
| Trainer Web | Voeding | P4 | MVP |
| Trainer Web | Voortgang | P5 | MVP |
| Trainer Web | Dashboard | Open | Open (zie 4.11) |
| Trainer Web | Berichten | P8 | Na kern-MVP |
| Trainer Web | Planning en afspraken (D-114) | P2 | MVP |
| Trainer Web | Facturatie (D-075) | P7 | MVP |
| Klantenapp | Authenticatie, tenantkeuze, tabs met kernfunctionaliteit (native iOS- en Android-app, D-080) | P6 | MVP |
| Klantenapp | Berichten (chat), pushmeldingen en afspraakherinneringen | P8 | Na kern-MVP |
| Klantenapp | Afspraken, documenten, profiel, facturen (aanvullende schermen) | P6 (afhankelijk van de onderliggende module) | MVP waar de module MVP is |
| Integraties | Moneybird | P9 | Na kern-MVP |

## 3. Control Plane

De Control Plane is de beheeromgeving voor de SaaS-beheerder (`apps/admin`). Platformbeheerders hebben eigen accounts en sessies, los van de tenant-gebonden gebruikers (zie [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md)). Een SaaS-beheerder kan een onderneming beheren zonder automatisch toegang te krijgen tot de inhoud van persoonlijke klantdossiers.

### 3.1 Ondernemingen (tenants)

Fase P1, MVP. Rol: SaaS-beheerder.

Workflow aanmaken: de SaaS-beheerder legt naam en slug vast, kiest een abonnementsplan, stelt de beginmodules in en maakt het eerste beheerdersaccount van de onderneming aan (uitnodiging per e-mail). De onderneming krijgt de status actief.

Schermen: lijst van ondernemingen (met status, plan, aantal gebruikers), detail van een onderneming, aanmaakformulier, statuswijziging.

Bedrijfsregels:

- Een onderneming heeft een status (minimaal actief en geblokkeerd; de volledige statusset staat in [DATABASE_DESIGN.md](DATABASE_DESIGN.md)).
- Een geblokkeerde onderneming kan niet inloggen en de API weigert alle verzoeken voor die tenant; de gegevens blijven bewaard.
- De slug is uniek en wordt gebruikt voor tenantidentificatie (zie [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md)).
- Het aanmaken, activeren en blokkeren van een onderneming wordt in het auditlog vastgelegd.

Acceptatiecriteria:

| Code | Criterium |
|---|---|
| CP-01 | De SaaS-beheerder kan een onderneming aanmaken met naam, slug, plan en een eerste beheerder; de beheerder ontvangt een uitnodiging. |
| CP-02 | Een tweede onderneming met dezelfde slug wordt geweigerd. |
| CP-03 | Na blokkeren van een onderneming krijgen alle gebruikers van die onderneming bij inloggen en bij API-aanroepen een afwijzing; na activeren werkt toegang weer zonder gegevensverlies. |
| CP-04 | Aanmaken, activeren en blokkeren leidt tot een auditregel met actor, tijdstip en onderneming. |

### 3.2 Accounts

Fase P1, MVP. Rol: SaaS-beheerder.

De SaaS-beheerder beheert platformbeheerders en kan per onderneming de beheerdersaccounts beheren (uitnodigen, deactiveren, wachtwoordherstel starten). Het beheren van klantaccounts en het inzien van klantdossiers valt buiten de Control Plane.

Acceptatiecriteria:

| Code | Criterium |
|---|---|
| CP-05 | Een platformbeheerder kan een beheerdersaccount van een onderneming uitnodigen en deactiveren. |
| CP-06 | Een platformbeheerder kan via de Control Plane geen klantdossier, voortgangsfoto, intakeantwoord of bericht van een onderneming openen. Een poging via de API levert een autorisatiefout op en wordt vastgelegd. |

### 3.3 Abonnementen

Fase P1, MVP. Rol: SaaS-beheerder.

Beheer van abonnementsplannen (naam, prijs, factureringsperiode, limieten) en de toewijzing van een plan aan een onderneming (status van het abonnement). Concrete prijzen zijn een open punt "voor commerciële lancering".

Bedrijfsregels:

- Een limiet uit het plan (bijvoorbeeld aantal actieve klanten) wordt server-side afgedwongen. Welke limieten bestaan, is een open punt (zie hoofdstuk 8).
- Een abonnementswijziging heeft effect op de beschikbare modules volgens de planinstellingen.

Acceptatiecriteria:

| Code | Criterium |
|---|---|
| CP-07 | Een plan kan worden aangemaakt, gewijzigd en aan een onderneming gekoppeld. |
| CP-08 | Wanneer een onderneming een planlimiet overschrijdt, weigert de backend de overschrijdende actie met een duidelijke foutmelding; de actie wordt niet alleen in de frontend geblokkeerd. |

### 3.4 Modules

Fase P1, MVP. Rol: SaaS-beheerder (platformniveau) en beheerder (tenantniveau, binnen wat het plan toestaat).

De SaaS-beheerder bepaalt welke modules voor een onderneming beschikbaar zijn (`module_entitlements`). De beheerder van de onderneming kan beschikbare modules die niet worden gebruikt uitschakelen (zie 4.10 en 5.3 voor het gedrag).

Modulesleutels sluiten aan op de backenddomeinen: Identity, Tenants, Subscriptions, Access Control, CRM, Training, Nutrition, Progress, Communication, Scheduling, Finance, Integrations, Notifications, Reporting, Files. Welke daarvan uitschakelbaar zijn en welke altijd actief zijn (zoals Identity, Tenants, Access Control, Files), is een open punt (zie hoofdstuk 8).

Acceptatiecriteria: zie XM-05 tot en met XM-08 in hoofdstuk 5.

### 3.5 Integraties

Fase P9. Status: MVP voor het beheer van beschikbare diensten; de Moneybird-integratie zelf is na kern-MVP.

De SaaS-beheerder bepaalt welke externe diensten (Moneybird, externe voedingsbronnen, e-mail, pushdiensten) beschikbaar zijn. Elke externe integratie verloopt via een adapter met foutafhandeling.

Acceptatiecriteria:

| Code | Criterium |
|---|---|
| CP-09 | Een niet-beschikbaar gestelde integratie kan door een onderneming niet worden geactiveerd; de API weigert de activering. |

### 3.6 Dashboard

Fase P1 (basis), uitbreiding in latere fases. Status: MVP.

Toont SaaS-statistieken (aantal ondernemingen per status, aantal actieve gebruikers, planverdeling) en de systeemstatus. De concrete statistieken zijn een open punt. Het dashboard toont uitsluitend aggregaten en geen klantinhoud.

Acceptatiecriteria:

| Code | Criterium |
|---|---|
| CP-10 | Het dashboard toont aantallen per ondernemingsstatus en per plan en bevat geen persoonsgegevens van klanten. |

### 3.7 Facturatie aan SaaS-klanten

Fase: Open. Het productfundament noemt de module "Facturatie: facturen aan SaaS-klanten" in de Control Plane, maar de roadmap plaatst de facturatiemodule in P7 (D-075) en beschrijft de eigen facturatie voor trainers. Open punt: of SaaS-facturatie dezelfde module (met de platformeigenaar als uitgever) gebruikt. Zie [FINANCE_ARCHITECTURE.md](FINANCE_ARCHITECTURE.md).

### 3.8 Monitoring en Audit

Fase P9 (monitoring), P1 (audit). Status: MVP.

Monitoring toont technische gezondheid (Prometheus, Grafana, Loki; zie [INFRASTRUCTURE.md](INFRASTRUCTURE.md)). Audit toont beheeracties en beveiligingsgebeurtenissen (`audit_logs`, `security_events`); het auditlog is voor beheerders alleen-lezen.

Acceptatiecriteria:

| Code | Criterium |
|---|---|
| CP-11 | Beheeracties in de Control Plane en beveiligingsgebeurtenissen (mislukte aanmeldingen, geweigerde toegang) zijn terug te vinden in het auditoverzicht met actor, actie, doel en tijdstip. |
| CP-12 | Auditregels kunnen via de applicatie niet worden gewijzigd of verwijderd. |

## 4. Trainer Web

Trainer Web (`apps/web`) heeft de navigatie: Dashboard, Klanten, Trainingen, Voeding, Voortgang, Berichten, Planning en afspraken, Facturatie, Instellingen. De navigatie wordt per onderneming samengesteld uit de geactiveerde modules en de rechten van de ingelogde gebruiker.

### 4.1 Klantenbeheer

Fase P2, MVP. Rollen: trainer, beheerder.

Schermen: klantenlijst (zoeken, filteren op status), klantdossier met tabbladen voor profiel, doelen, intake, notities, documenten, voorkeuren, toestemmingen en statusgeschiedenis; formulier nieuwe klant; uitnodiging versturen; pakketten beheren en aan de klant koppelen (zie Pakketten hieronder).

Workflow nieuwe klant:

1. Na persoonlijk contact maakt de trainer een klantdossier aan (naam, e-mailadres, basisprofiel).
2. De trainer stelt een intake beschikbaar of vult die samen met de klant in (zie 4.2).
3. De trainer legt toestemmingen vast en zet de klantstatus.
4. De trainer nodigt de klant uit voor de app; de klant maakt een account aan via de uitnodiging (zie [MOBILE_APP.md](MOBILE_APP.md)).
5. De trainer koppelt een pakket aan de klant (zie Pakketten hieronder) en stelt desgewenst de zichtbaarheid van voortgang en facturen in. Zolang de trainer dat niet doet, ziet de nieuwe klant niets daarvan (D-121).

Bedrijfsregels:

- Een klant heeft één centraal dossier binnen de onderneming; training, voeding, voortgang, communicatie en facturatie verwijzen daarnaar.
- Klantaccounts ontstaan alleen na uitnodiging door de trainer. Er is geen zelfregistratie en klanten sluiten nooit zelf een pakket af (D-008, D-117); het commerciële contact verloopt buiten het systeem en de trainer legt het resultaat vast als pakketkoppeling.
- Het e-mailadres van een klant is uniek binnen de onderneming (genormaliseerd). Hetzelfde e-mailadres mag bij een andere onderneming bestaan als aparte klant en account.
- Statuswijzigingen (bijvoorbeeld prospect, actief, gepauzeerd, beëindigd) worden vastgelegd in `client_status_history`. De exacte statusset is een open punt.
- Notities van de trainer (`client_notes`) zijn niet zichtbaar voor de klant.
- Documenten worden privé opgeslagen; toegang verloopt via geautoriseerde, tijdelijke toegang (zie [SECURITY_PRIVACY.md](SECURITY_PRIVACY.md)).
- Toestemmingen (`client_consents`) worden per soort vastgelegd met tijdstip; verwerking van bijzondere persoonsgegevens vereist een geregistreerde toestemming of andere vastgelegde grondslag (zie [SECURITY_PRIVACY.md](SECURITY_PRIVACY.md)).
- Beëindigen van een klant verwijdert geen historische gegevens; verwijdering verloopt via het verwijderproces uit [SECURITY_PRIVACY.md](SECURITY_PRIVACY.md).
- Standaardzichtbaarheid (D-121): een nieuwe klant ziet geen voortgang en geen facturen totdat de trainer de zichtbaarheid instelt.

Pakketten (D-117, fase P2):

- Het pakket is een entiteit. De trainer definieert pakketten met naam, prijs, looptijd en omschrijving (`coaching_packages`) en koppelt een pakket aan een klant (`client_packages`). De tabelontwerpen staan in [DATABASE_DESIGN.md](DATABASE_DESIGN.md).
- Alleen de trainer (volgens rechten) definieert en koppelt pakketten. Een klant sluit nooit zelf een pakket af en kan pakketten niet wijzigen.
- Het factureren op basis van een pakket volgt in de facturatiefase (P7, zie 4.9). Terugkerende facturen zijn een apart open punt (D-125).

Workflow pakket:

1. De trainer definieert een pakket (naam, prijs, looptijd, omschrijving).
2. De trainer koppelt het pakket aan een klant.
3. De koppeling is zichtbaar in het klantdossier; vanaf P7 kan de trainer op basis van het gekoppelde pakket een factuur opstellen.

Acceptatiecriteria:

| Code | Criterium |
|---|---|
| CL-01 | Een trainer kan een klantdossier aanmaken, wijzigen en de status wijzigen; elke statuswijziging staat met tijdstip en gebruiker in de statusgeschiedenis. |
| CL-02 | Een tweede klant met hetzelfde genormaliseerde e-mailadres binnen dezelfde onderneming wordt geweigerd; bij een andere onderneming is dat toegestaan. |
| CL-03 | Een klant kan zichzelf niet registreren; zonder uitnodiging van de trainer kan geen klantaccount worden aangemaakt. |
| CL-04 | Notities van de trainer zijn voor de klant niet zichtbaar, ook niet via de API. |
| CL-05 | Een geüpload document is alleen bereikbaar via een geautoriseerde aanvraag; de directe opslaglocatie is niet publiek. |
| CL-06 | Een trainer van onderneming A kan geen klant, document of notitie van onderneming B opvragen (zie XM-01). |
| CL-07 | Het klantdossier toont alle gekoppelde onderdelen (intake, doelen, training, voeding, voortgang, facturen, pakket) vanuit één dossier. |
| CL-09 | Een trainer kan een pakket definiëren met naam, prijs, looptijd en omschrijving en dit wijzigen. |
| CL-10 | Een trainer kan een pakket aan een klant van de eigen onderneming koppelen; de koppeling is zichtbaar in het klantdossier. |
| CL-11 | Een klant kan geen pakket definiëren, afsluiten of koppelen; een poging via de API levert een autorisatiefout (D-008, D-117). |
| CL-12 | Een pakket kan niet worden gekoppeld aan een klant van een andere onderneming en een trainer van onderneming A kan geen pakket van onderneming B opvragen (zie XM-01). |

### 4.2 Intake

Fase P2, MVP. Rollen: trainer (opstellen en beoordelen), klant (invullen indien de trainer dat openzet).

Schermen: intakesjabloon beheren (vragen, volgorde, antwoordtypen), intake koppelen aan een klant, intake beoordelen en vastleggen, intake in de klantapp invullen.

Workflow:

1. De trainer kiest of stelt een intakeformulier samen (`client_intakes`) en koppelt het aan een klant.
2. De klant of de trainer vult de antwoorden in (`intake_answers`).
3. De trainer beoordeelt de intake, legt doelen vast (`client_goals`) en markeert de intake als afgerond.

Bedrijfsregels:

- Een ingediende intake blijft als historisch gegeven bewaard; een latere herintake maakt een nieuwe intake en overschrijft de eerdere niet.
- Intakegegevens bevatten bijzondere persoonsgegevens (gezondheid) en vallen onder de regels uit [SECURITY_PRIVACY.md](SECURITY_PRIVACY.md).
- Of klanten de intake zelf in de app invullen, is een keuze van de trainer per klant.
- De vraagsets van het intakeformulier zijn configureerbaar per onderneming; er is geen vaste, voor Coaching by Gerr specifieke vragenlijst in de code. De inhoud van de eerste intake van Gerr wordt als startsjabloon ingericht (open punt: aanlevering van de vragenlijst).

Acceptatiecriteria:

| Code | Criterium |
|---|---|
| IN-01 | Een trainer kan een intakeformulier samenstellen uit vragen met verschillende antwoordtypen en aan een klant koppelen. |
| IN-02 | Antwoorden worden opgeslagen per vraag en per intake; een afgeronde intake kan niet stilzwijgend worden overschreven. |
| IN-03 | Een herintake creëert een nieuwe intake; de eerdere blijft raadpleegbaar. |
| IN-04 | Een klant ziet alleen de eigen intake, en alleen wanneer de trainer die voor de klant heeft opengezet. |
| IN-05 | Toegang tot intakeantwoorden wordt vastgelegd in het auditlog (leesacties op bijzondere persoonsgegevens; omvang zie [SECURITY_PRIVACY.md](SECURITY_PRIVACY.md)). |

### 4.3 Training

Fase P3, MVP. Rollen: trainer (opstellen, toewijzen, inzien), klant (volgen en registreren).

Schermen: oefeningendatabase (zoeken, filteren op spiergroep en materiaal, media), oefening bewerken (met alternatieve oefeningen), template beheren, trainingsschema bouwen (dagen, oefeningen, sets, reps, gewicht), schema toewijzen aan klant, versiehistorie van een schema, overzicht uitgevoerde trainingen per klant.

Workflow:

1. De trainer beheert oefeningen (`exercises`, media, spiergroepen, materiaal, alternatieven).
2. De trainer bouwt een schema (`workout_plans`) met dagen, oefeningen en sets, optioneel vanuit een template (`workout_templates`).
3. De trainer wijst het schema toe aan een klant (`assigned_workout_plans`).
4. De klant voert de training uit in de app en registreert de werkelijke sets (`workout_sessions`, `workout_set_logs`).
5. De trainer bekijkt de uitgevoerde trainingen en past zo nodig het schema aan; een wijziging maakt een nieuwe versie (`workout_plan_versions`).

Bedrijfsregels:

- Een trainingsschema en een uitgevoerde training zijn twee verschillende gegevensstructuren. Wijzigingen aan een schema veranderen geen historische trainingen.
- Een uitgevoerde training verwijst naar de schemaversie waarop deze is gebaseerd.
- Een trainingsregistratie van de klant wordt idempotent verwerkt: een dubbele inzending leidt niet tot een dubbele registratie (zie [MOBILE_APP.md](MOBILE_APP.md) voor het gedrag van de app).
- De klant mag afwijken van het voorgeschreven aantal sets, herhalingen en gewicht bij het registreren; de afwijking wordt vastgelegd als werkelijk uitgevoerd, het voorschrift blijft ongewijzigd.
- Een klant wijzigt het schema zelf niet. Bij het registreren kan de klant een alternatieve oefening kiezen, maar alleen uit de alternatieven die bij die oefening zijn vastgelegd; de registratie bewaart welke oefening werkelijk is uitgevoerd en het voorschrift blijft ongewijzigd (D-138).
- De oefeningtabellen zijn gemengd (D-065), maar P3 levert geen platformbasisset: elke onderneming legt eigen oefeningen aan (D-137).

Acceptatiecriteria:

| Code | Criterium |
|---|---|
| TR-01 | Een trainer kan een schema bouwen met dagen, oefeningen en sets en dit als template opslaan. |
| TR-02 | Een schema kan aan een klant worden toegewezen; de klant ziet het in de app. |
| TR-03 | Na het wijzigen van een schema blijven eerder uitgevoerde trainingen ongewijzigd, inclusief de oorspronkelijk voorgeschreven waarden waarop ze waren gebaseerd. |
| TR-04 | Een wijziging van een schema maakt een nieuwe versie; eerdere versies blijven raadpleegbaar. |
| TR-05 | Het tweemaal inzenden van dezelfde trainingsregistratie (zelfde idempotentiesleutel) leidt tot precies één registratie. |
| TR-06 | Een registratie die offline is gemaakt blijft na synchronisatie behouden en wordt niet overschreven door serverdata. |
| TR-07 | De klant kan alleen eigen trainingen registreren en inzien; de trainer kan alle trainingen van eigen klanten inzien. |
| TR-08 | Het afwijken van het voorschrift bij registratie verandert het schema niet. |
| TR-09 | Een trainer kan een oefening aanmaken, wijzigen, archiveren en terugzetten, met naam, instructies, spiergroepen (primair of secundair) en materiaal (P3.1; zie §12). Een oefening wordt nooit verwijderd. |
| TR-10 | De oefeningenlijst is te doorzoeken op naam en te filteren op spiergroep en materiaal, en is gepagineerd; gearchiveerde oefeningen staan er standaard niet in. |
| TR-11 | Twee actieve oefeningen van dezelfde onderneming hebben niet dezelfde naam (hoofdletterongevoelig); een andere onderneming mag dezelfde naam gebruiken. |
| TR-12 | Een trainer kan per oefening alternatieven vastleggen (hoogstens 10, in volgorde). Een alternatief is een andere, actieve oefening van dezelfde onderneming; een oefening kan niet haar eigen alternatief zijn en een alternatief van een andere onderneming is niet mogelijk. |
| TR-13 | Een trainer kan afbeeldingen en korte video's bij een oefening plaatsen (hoogstens 10). Een bestand is pas zichtbaar na de virusscan; een afgekeurd bestand wordt niet getoond en geeft een duidelijke reden. Media zijn alleen via een geautoriseerde aanvraag met een ondertekende URL bereikbaar. Een mediaregel met een afgewezen of nooit afgeronde upload telt mee voor de grens van 10 tot de trainer hem verwijdert. |
| TR-14 | Een gearchiveerde oefening is alleen-lezen (ook media, spiergroepen, materiaal en alternatieven), komt niet in standaardlijsten en wordt niet meer aangeboden als alternatief; terugzetten maakt haar weer bewerkbaar. |
| TR-15 | Een trainer van onderneming A kan geen oefening, mediabestand of alternatief van onderneming B zien of wijzigen, ook niet met een gemanipuleerde identifier (404); zonder tenantcontext levert de database geen rijen (zie XM-01). |
| TR-16 | Zonder recht `training.exercises.read` of `.write`, met de module `training` uitgeschakeld, of als klantaccount is de oefeningendatabase niet bereikbaar (403). |
| TR-17 | Een oefening met een platformrij (`tenant_id` leeg) is voor een onderneming alleen-lezen; P3 levert geen platformrijen (D-137), maar de database bewijst het gedrag in een test. |

Criteria van P3.2 (schema's en templates; ontwerp, zie §13; D-143 tot en met D-148 zijn vastgesteld door de opdrachtgever op 2026-12-11):

| Code | Criterium |
|---|---|
| TR-18 | Een trainer kan een schema bouwen met dagen, oefeningen uit de eigen bibliotheek en sets met voorschrift (herhalingen of tijd, gewicht, RPE, rust) en notities, en dat in zijn geheel opslaan als concept. Ongeldig voorschrift (herhalingen en tijd tegelijk of geen van beide, bereik, grenzen van 14 dagen, 30 oefeningen en 20 sets) wordt geweigerd (422). (D-145) |
| TR-19 | Een concept wordt gepubliceerd; daarbij krijgt het een aaneengesloten versienummer (1, 2, 3). Een lege versie, een dag zonder oefeningen of een oefening zonder sets is niet te publiceren (422). Een gepubliceerde versie is onveranderlijk: geen wijziging, toevoeging of verwijdering van versie, dagen, oefeningen of sets, ook niet buiten de API om (databasetest). (D-146) |
| TR-20 | Wijzigen van een gepubliceerd schema maakt een nieuw concept als kopie van de huidige versie; er is hoogstens één concept tegelijk (409 `draft_exists`); eerdere versies blijven raadpleegbaar met hun inhoud; een concept kan worden weggegooid, een gepubliceerde versie nooit. (TR-04, D-146) |
| TR-21 | Een template werkt als een schema (concept, versies, publiceren) en is los van elk schema. Een template kopieert naar een nieuw schema (concept) en een schema naar een nieuwe template; de kopie heeft dezelfde inhoud en nieuwe id's, en een latere wijziging van de bron verandert de kopie niet en omgekeerd. Zonder gepubliceerde versie is er niets te kopiëren (409). (TR-01, D-143) |
| TR-22 | Een schemaregel bewaart de naam van de oefening op het moment van publiceren. Hernoemen of archiveren van de oefening verandert gepubliceerde versies niet; een nieuw concept toont de nieuwe naam. Een oefening met schemaregels is nooit verwijderbaar. (D-142) |
| TR-23 | Een gearchiveerde oefening is niet aan een concept toe te voegen (409 `exercise_archived`); in een kopie blijft een bestaande regel staan en is gemarkeerd; publiceren met een gearchiveerde oefening wordt geweigerd tot de regel is vervangen, verwijderd of de oefening is teruggezet. (D-147) |
| TR-24 | Wijzigingen aan een schema of template raken geen historische trainingen: de inhoud van versie N is vóór en na het publiceren van versie N+1 identiek (hash-controle); in P3.3 verwijzen toewijzing en registratie naar die versie. (D-014; verplichte acceptatietest Training) |
| TR-25 | Twee trainers die hetzelfde concept bewerken overschrijven elkaar niet stilzwijgend: de tweede krijgt 409 `revision_conflict`. Gelijktijdig publiceren van hetzelfde concept geeft één versie; gelijktijdig een concept aanmaken geeft één concept. (D-146) |
| TR-26 | Een schema of template wordt gearchiveerd en teruggezet, nooit verwijderd; een gearchiveerd schema is alleen-lezen en komt niet in standaardlijsten; bestaande versies blijven. Namen hoeven niet uniek te zijn. (D-148) |
| TR-27 | Een trainer van onderneming A kan geen schema, template, versie of regel van onderneming B zien of wijzigen, ook niet met een gemanipuleerde identifier (404), en een oefening van B is niet in een schema van A te gebruiken (422 `invalid_exercise`); zonder tenantcontext levert de database geen rijen (XM-01). |
| TR-28 | Zonder recht `training.plans.read` of `.write`, met de module `training` uitgeschakeld, of als klantaccount zijn schema's en templates niet bereikbaar (403). Een klant ziet in P3.2 niets; toewijzing en inzage volgen in P3.3. |
| TR-29 | Het publiceren en kopiëren zijn herhaalbaar: dezelfde aanvraag met dezelfde `Idempotency-Key` maakt geen tweede schema, template of concept; publiceren van een al gepubliceerde versie geeft dezelfde versie zonder tweede auditregel. |

### 4.4 Voeding

Fase P4, MVP. Rollen: trainer (opstellen, goedkeuren, toewijzen), klant (volgen, voorkeuren voorstellen, dagboek bijhouden).

Schermen: voedingsdatabase (producten, merken, categorieën, allergenen; centraal, extern en eigen product), receptenbeheer, maaltijden en maaltijdalternatieven bewerken (met berekende waarden en toleranties), voedingsschema bouwen en toewijzen, goedkeuringsoverzicht (voorkeuren en alternatieven), voedingsdagboek en waterregistratie per klant.

Workflow voedingsschema:

1. De trainer bouwt een voedingsschema (`nutrition_plans`, `nutrition_plan_days`) met maaltijden (`meals`) op basis van producten en recepten.
2. De trainer stelt per maaltijd de doelwaarden vast en kan alternatieven (`meal_options`) toevoegen.
3. Het systeem berekent voedingswaarden uit ingrediënten en hoeveelheden en toetst alternatieven aan de toleranties.
4. De trainer keurt alternatieven goed en wijst het schema toe aan de klant (`nutrition_plan_assignments`). Een klant kan meerdere voedingsschema's hebben.

Workflow voedingsvoorkeuren:

1. De klant voert in de app een voedingsvoorkeur in (bijvoorbeeld een allergie of een niet-gewenst product).
2. De voorkeur krijgt de status "wacht op goedkeuring" (`nutrition_preferences`).
3. De trainer keurt goed of wijst af (`nutrition_preference_approvals`), met optionele toelichting.
4. Alleen een goedgekeurde voorkeur werkt door in het schema en de zichtbare opties.

Workflow maaltijdalternatieven:

1. De trainer voegt een alternatief toe aan een maaltijd.
2. Het systeem vergelijkt het alternatief met de doelwaarde per voedingswaarde (calorieën, eiwitten, koolhydraten, vetten, vezels) met de formule Δ = |A − B| / B × 100, waarbij A de waarde van het alternatief is en B de doelwaarde.
3. Het alternatief blijft binnen de door de trainer ingestelde toleranties, anders wordt het gemarkeerd als niet conform en kan het niet worden goedgekeurd (D-120).
4. Alleen na expliciete goedkeuring door de trainer is het alternatief beschikbaar voor de klant.

Bedrijfsregels:

- Alle voedingswaarden worden berekend vanuit ingrediënten (waarden per 100 gram) en hoeveelheden; recepten berekenen hun waarden uit alle ingrediënten.
- Voedingswaarden worden opgeslagen met bron, datum en versie. Externe updates van een productdatabase wijzigen een reeds toegewezen schema niet.
- Een voedingsvoorkeur van de klant is een voorstel en werkt pas na goedkeuring door de trainer. Zolang die ontbreekt, is er geen wijziging van het schema of de opties.
- Maaltijdalternatieven moeten binnen de ingestelde toleranties blijven en moeten door de trainer zijn goedgekeurd voordat ze voor klanten zichtbaar zijn. Harde blokkade (D-120): het systeem laat geen goedkeuring toe van een alternatief dat buiten de tolerantie valt, en er is geen overrule. De trainer past de tolerantie of het alternatief aan.
- De klant kan zelf geen producten aan een schema toevoegen of doelwaarden wijzigen; het voedingsdagboek (wat de klant werkelijk at) staat los van het schema.
- Ongeautoriseerde voedingswijzigingen worden server-side geblokkeerd.
- Het gebruik van een externe databron is pas toegestaan na controle van de licentievoorwaarden (commercieel hergebruik, opslag, afbeeldingen, barcodegegevens); de concrete bron wordt voor P4 vastgesteld.
- Barcodescanner, gezondere productalternatieven en een uitgebreide externe productdatabase zijn uitgesteld (voedingsuitbreiding).

Acceptatiecriteria:

| Code | Criterium |
|---|---|
| NU-01 | De berekende voedingswaarden van een product, recept en maaltijd komen overeen met de handmatig berekende waarden op basis van ingrediënten en porties (referentietestset). |
| NU-02 | De tolerantiecontrole berekent Δ afzonderlijk voor calorieën, eiwitten, koolhydraten, vetten en vezels; een alternatief wordt alleen als conform gemarkeerd als alle vijf binnen de tolerantie vallen. |
| NU-03 | Een alternatief is voor de klant niet zichtbaar zolang de trainer het niet heeft goedgekeurd. |
| NU-04 | Een door de klant ingevoerde voedingsvoorkeur heeft de status "wacht op goedkeuring" en heeft geen effect op het schema tot de trainer goedkeurt. |
| NU-05 | Een afgewezen voorkeur blijft met de beslissing en de beslisser bewaard. |
| NU-06 | Een klant die rechtstreeks de API aanroept om een schema, doelwaarde of goedgekeurd alternatief te wijzigen, krijgt een autorisatiefout (ongeautoriseerde voedingswijziging geblokkeerd). |
| NU-07 | Na een update van een externe voedingsbron zijn de waarden in reeds toegewezen voedingsschema's ongewijzigd; een nieuwe versie is alleen beschikbaar voor nieuwe of bewust bijgewerkte schema's. |
| NU-08 | Een klant kan meerdere voedingsschema's tegelijk toegewezen hebben. |
| NU-09 | Elke voedingswaarde bevat bron, datum en versie. |
| NU-10 | Voedingsdagboek en waterregistratie worden per klant opgeslagen en zijn alleen zichtbaar voor die klant en de trainer van de onderneming. |
| NU-11 | Het goedkeuren van een alternatief dat voor minstens één voedingswaarde buiten de ingestelde tolerantie valt, wordt server-side geweigerd, voor elke rol en ook via de API; het alternatief blijft niet-goedgekeurd en dus onzichtbaar voor de klant (D-120). Na aanpassing van de tolerantie of het alternatief is goedkeuring wel mogelijk. |

### 4.5 Voortgang

Fase P5, MVP. Rollen: trainer (vastleggen, beheren, zichtbaarheid bepalen), klant (eigen metingen invoeren en bekijken wat de trainer toestaat).

Schermen: metingen per klant (tijdlijn en grafieken), meetmomenten vastleggen, voortgangsfoto's (vergelijken per datum), doelen en tussendoelen, coachnotities, instelling "wat ziet de klant", rapportages.

Bedrijfsregels:

- De trainer bepaalt per klant welke voortgangsinformatie zichtbaar is voor de klant (`progress_visibility`). De standaardinstelling voor een nieuwe klant is dat niets zichtbaar is totdat de trainer de zichtbaarheid instelt (D-121).
- De zichtbaarheid geldt voor alle toegangswegen: app, web en API.
- Metingen en foto's zijn bijzondere persoonsgegevens; foto's worden privé opgeslagen.
- Coachnotities (`progress_notes`) zijn niet zichtbaar voor de klant.
- Metingen worden niet overschreven; een correctie maakt een nieuwe meting of een gemarkeerde correctie, zodat de historie inzichtelijk blijft. De exacte correctieaanpak staat in [DATABASE_DESIGN.md](DATABASE_DESIGN.md).
- Doelen kunnen tussendoelen hebben (`goal_milestones`) en een status.
- Of klanten zelf metingen en foto's mogen invoeren, is een keuze van de trainer; open punt welke metingen de klant zelf mag toevoegen (zie hoofdstuk 8).

Acceptatiecriteria:

| Code | Criterium |
|---|---|
| PR-01 | De trainer kan metingen en meetmomenten vastleggen per meettype en de historie als tijdlijn bekijken. |
| PR-02 | De trainer kan per klant instellen welke voortgangsinformatie (bijvoorbeeld metingen, foto's, doelen) zichtbaar is; de klant ziet in app en API uitsluitend wat is toegestaan. |
| PR-03 | Een wijziging van de zichtbaarheid werkt direct door; een eerder zichtbare maar nu verborgen meting wordt niet meer geleverd. |
| PR-04 | Voortgangsfoto's zijn alleen toegankelijk voor de betreffende klant (indien zichtbaar) en de trainer van de onderneming; de bestandslocatie is niet publiek. |
| PR-05 | Coachnotities zijn voor de klant niet zichtbaar. |
| PR-06 | Historische resultaten zijn per klant inzichtelijk in de tijd (grafiek of tabel) zonder dat eerdere metingen verloren gaan. |
| PR-07 | Een doel kan tussendoelen en een status bevatten; de voortgang naar het doel is raadpleegbaar. |
| PR-08 | Een nieuwe klant ziet in app, web en API geen voortgangsinformatie totdat de trainer de zichtbaarheid heeft ingesteld (D-121). |

### 4.6 Communicatie (Berichten)

Fase P8, Na kern-MVP. Rollen: trainer, klant.

Schermen: gesprekkenlijst, gesprek met berichten en bijlagen, meldingsinstellingen (`notification_preferences`).

Bedrijfsregels:

- Chat tussen trainer en klant verloopt via `conversations`, `conversation_participants` en `messages`, met bijlagen (`message_attachments`) die privé worden opgeslagen.
- Een klant kan alleen gesprekken voeren met de trainer(s) van de eigen onderneming.
- Realtimebezorging verloopt via WebSocket; bij het ontbreken van een verbinding worden berichten bij het volgende contact afgeleverd.
- Pushmeldingen en e-mailmeldingen (`notification_templates`, `notification_deliveries`) volgen de instellingen van de gebruiker; belangrijke systeemmeldingen mogen niet volledig worden uitgeschakeld (welke, is een open punt).
- De tab Berichten in de klantenapp is verborgen zolang de communicatiemodule niet bestaat of is uitgeschakeld; er is geen lege staat (D-118). Zie [MOBILE_APP.md](MOBILE_APP.md).

Acceptatiecriteria:

| Code | Criterium |
|---|---|
| CM-01 | Een trainer en een klant van dezelfde onderneming kunnen berichten en bijlagen uitwisselen; een bericht wordt betrouwbaar afgeleverd, ook na een verbindingsonderbreking. |
| CM-02 | Een gebruiker kan geen gesprek openen of berichten lezen van een andere onderneming, noch van een gesprek waaraan die niet deelneemt. |
| CM-03 | Een dubbel verzonden bericht (zelfde idempotentiesleutel) leidt tot één bericht. |
| CM-04 | Bij een nieuw bericht wordt een melding verstuurd volgens de meldingsvoorkeuren van de ontvanger en wordt de bezorging vastgelegd. |
| CM-05 | Bijlagen zijn alleen via geautoriseerde toegang beschikbaar. |

### 4.7 Documenten

Fase P2 (opslag en verstrekking), MVP. Documenten horen bij het klantdossier (4.1). De klant ziet in de app alleen documenten die de trainer voor de klant beschikbaar heeft gemaakt.

Acceptatiecriteria:

| Code | Criterium |
|---|---|
| CL-08 | De trainer kan een document aan een klantdossier toevoegen en kiezen of de klant het ziet; een voor de klant verborgen document is voor de klant niet bereikbaar, ook niet via de API. |

### 4.8 Planning en afspraken

Fase P2, MVP (D-114). Rol: trainer plant; klant bekijkt eigen afspraken.

Het fundament omschrijft een interne planning voor de trainer en geen openbare boekingsagenda. Planning en afspraken (`appointments`) zijn onderdeel van de MVP in fase P2 (klantenbeheer). Herinneringen via pushmeldingen (`appointment_reminders`) volgen met de communicatiefase (P8); tot dan worden geen herinneringen verstuurd. Zie [ROADMAP.md](ROADMAP.md).

Schermen: weekoverzicht en lijst voor de trainer, afspraak aanmaken en wijzigen (klant, datum, tijd, duur, locatie of online, notitie), vanaf P8 herinneringen instellen. In de klantenapp: een aanvullend scherm "Afspraken" met de eigen aankomende en afgelopen afspraken (alleen-lezen).

Bedrijfsregels:

- Alleen de trainer maakt, wijzigt en annuleert afspraken. Klanten plannen niet zelf en kunnen geen afspraak boeken, verzetten of annuleren via het systeem.
- Er is geen agenda-functionaliteit voor klanten: geen beschikbaarheidsoverzicht, geen tijdsloten en geen boekingsknop.
- Een afspraak is gekoppeld aan een klantdossier. De klant ziet alleen eigen afspraken.
- Herinneringen (`appointment_reminders`) worden vanaf P8 als pushmelding verstuurd; de timing is instelbaar door de trainer.
- Of de klant een afspraakverzoek of een wijzigingsverzoek kan indienen via de chat, valt buiten de functionaliteit: dat verloopt via gewone berichten.

Acceptatiecriteria:

| Code | Criterium |
|---|---|
| PL-01 | Een trainer kan een afspraak aanmaken, wijzigen en annuleren voor een eigen klant. |
| PL-02 | Er bestaat geen API-route of scherm waarmee een klant een afspraak kan aanmaken, wijzigen of annuleren; een poging via de API levert een autorisatiefout. |
| PL-03 | Een klant ziet in de app uitsluitend de eigen afspraken, zonder beschikbaarheid van de trainer. |
| PL-04 | Een afspraak kan niet worden gekoppeld aan een klant van een andere onderneming. |
| PL-05 | Vanaf P8: een ingestelde herinnering leidt op het ingestelde moment tot precies één melding aan de klant. |

### 4.9 Facturatie

Fase P7, MVP (D-075). Rollen: trainer en beheerder (volgens rechten). Het ontwerp staat in [FINANCE_ARCHITECTURE.md](FINANCE_ARCHITECTURE.md).

Schermen: factuurlijst en filter op status, factuur opstellen (concept, ook vanuit een aan de klant gekoppeld pakket), factuur uitgeven, factuurdetail met PDF, betalingen registreren en toewijzen, creditnota aanmaken, factuurgegevens van de klant (`customer_billing_profiles`), financiële instellingen (nummering, btw, betaalmethoden), boekhoudkoppelingen (na kern-MVP: Moneybird).

Bedrijfsregels:

- De factuur is eigendom van de eigen financiële module. Externe boekhoudkoppelingen synchroniseren deze, zij zijn niet de bron.
- Facturen worden als concept opgesteld en bij definitieve uitgifte onveranderlijk. Correcties verlopen via creditnota's en nieuwe facturen, niet via het wijzigen van een uitgegeven factuur.
- Factuurnummers zijn uniek per onderneming, doorlopend en worden toegekend bij definitieve uitgifte (zie [FINANCE_ARCHITECTURE.md](FINANCE_ARCHITECTURE.md)).
- Financiële berekeningen (bedragen, btw) worden uitsluitend in de backend uitgevoerd.
- Betalingsregistraties zijn idempotent: een dubbele betaalmelding leidt niet tot dubbele verwerking.
- Een creditnota verwijst naar de oorspronkelijke factuur.
- Factureren kan op basis van een aan de klant gekoppeld pakket (D-117, `client_packages`). Terugkerende facturen zijn een open punt (D-125).
- Een klant kan facturen inzien via een aanvullend scherm in de app als de trainer die zichtbaar maakt; een nieuwe klant ziet standaard geen facturen (D-121). Klanten betalen of sluiten via de app niets af; er is geen betaalstroom voor klanten in de MVP (de betaalprovider is een open punt, D-102).
- De uitgeschakelde module Facturatie blokkeert ook de bijbehorende API en gegevens (zie XM-05).
- Nederlandse btw- en factuurvalidatie wordt voor P7 vastgesteld (D-103).

Acceptatiecriteria:

| Code | Criterium |
|---|---|
| FI-01 | Factuurnummers zijn uniek per onderneming; twee gelijktijdig uitgegeven facturen krijgen nooit hetzelfde nummer. |
| FI-02 | Een uitgegeven factuur kan niet meer worden gewijzigd; een wijzigingspoging via de API wordt geweigerd. |
| FI-03 | Een correctie van een uitgegeven factuur verloopt via een creditnota die aan de oorspronkelijke factuur is gekoppeld. |
| FI-04 | Een dubbele betaalmelding (zelfde idempotentiesleutel of externe referentie) veroorzaakt geen dubbele verwerking. |
| FI-05 | Een gegenereerde factuur-PDF komt inhoudelijk overeen met de vastgelegde factuur en blijft bewaard. |
| FI-06 | Bedragen en btw zijn in de backend berekend; de frontend toont ze alleen. |
| FI-07 | Een trainer kan geen factuur van een andere onderneming zien of aanmaken (zie XM-01). |
| FI-08 | Een klant ziet uitsluitend eigen facturen en alleen wanneer de trainer deze zichtbaar maakt; voor een nieuwe klant zijn facturen standaard niet zichtbaar (D-121). |
| FI-09 | De trainer kan een factuur opstellen op basis van een aan de klant gekoppeld pakket; bedragen worden in de backend berekend. |

### 4.10 Instellingen

Fase P1, MVP. Rollen: beheerder (alles), trainer (beperkt, volgens rechten).

Schermen: bedrijfsprofiel, huisstijl (logo, kleuren, afbeeldingen; zie [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md)), gebruikers en rollen, modules in- en uitschakelen, financiële instellingen (vanaf P7), tolerantie-instellingen voor voeding (vanaf P4), meldingsinstellingen, integraties.

Bedrijfsregels:

- De trainer kan niet-gebruikte modules uitschakelen, binnen wat de SaaS-beheerder heeft toegestaan (`module_entitlements`).
- Het uitschakelen van een module verbergt het menu-item én blokkeert de API en de toegang tot de gegevens van die module (zie XM-05 tot XM-08).
- Het uitschakelen van een module verwijdert geen gegevens; opnieuw inschakelen herstelt de toegang.
- Het wijzigen van huisstijl is beperkt tot wat [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) toestaat.
- Een tenantbeheerder kan zichzelf niet de laatste beheerder ontnemen (er blijft minimaal één beheerder).

Acceptatiecriteria:

| Code | Criterium |
|---|---|
| ST-01 | De beheerder kan logo, primaire kleur en afbeeldingen instellen; ongeldige of onvoldoende toegankelijke kleuren worden volgens DESIGN_SYSTEM.md afgehandeld. |
| ST-02 | De beheerder kan gebruikers uitnodigen, deactiveren en rollen toewijzen binnen de eigen onderneming. |
| ST-03 | De laatste beheerder van een onderneming kan niet worden gedeactiveerd of van de rol worden ontdaan. |
| ST-04 | Instellingen van onderneming A zijn niet zichtbaar of wijzigbaar door gebruikers van onderneming B. |

### 4.11 Dashboard (Trainer Web)

Fase: Open. Het fundament noemt het dashboard in de navigatie zonder inhoud of fase. Aanname: een eenvoudig dashboard komt mee in P2 en groeit met de modules; inhoud (aantal actieve klanten, openstaande goedkeuringen, recente trainingen, openstaande facturen) is een voorstel dat in de planning moet worden bevestigd. Het dashboard toont alleen gegevens van modules die zijn ingeschakeld.

Acceptatiecriteria:

| Code | Criterium |
|---|---|
| ST-05 | Het dashboard toont alleen blokken van ingeschakelde modules en alleen gegevens van de eigen onderneming. |

## 5. Dwarsdoorsnijdende regels

### 5.1 Tenantisolatie

| Code | Criterium |
|---|---|
| XM-01 | Gebruiker A van onderneming A kan geen klant van onderneming B opvragen. |
| XM-02 | Gebruiker A kan geen bestanden van onderneming B openen. |
| XM-03 | API-aanroepen met gemanipuleerde identifiers (ID's van een andere onderneming) leveren geen toegang en geen informatie over het bestaan van het object. |
| XM-04 | De database-RLS voorkomt ongeautoriseerde toegang ook wanneer de applicatielaag een fout bevat (getest op databaseniveau). |

De uitwerking staat in [DATABASE_DESIGN.md](DATABASE_DESIGN.md) en [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md).

### 5.2 Rollen en autorisatie

- Autorisatie verloopt per endpoint server-side (RBAC plus tenantpolicies). Een verborgen knop in de frontend is nooit de enige beveiliging.
- De klant heeft alleen toegang tot eigen gegevens.
- Een account is gebonden aan één onderneming en kan niet zelfstandig wisselen; er is geen centrale klantidentiteit.

### 5.3 Uitschakelbare modules

De trainer moet niet-gebruikte functionaliteit kunnen uitschakelen. De configuratie regelt niet alleen de zichtbaarheid van menu-items, maar ook de toegang tot de bijbehorende API's en gegevens.

| Code | Criterium |
|---|---|
| XM-05 | Na het uitschakelen van een module verdwijnt het menu-item in Trainer Web en het bijbehorende onderdeel in de klantenapp. |
| XM-06 | Na het uitschakelen van een module geeft elke API-route van die module een geweigerde toegang (bijvoorbeeld 403) voor alle rollen van de onderneming, ook met een geldige sessie en met rechtstreeks aangeroepen URL. |
| XM-07 | Gegevens van een uitgeschakelde module worden niet geleverd via andere routes (bijvoorbeeld zoekopdrachten, exports, dashboards of bijgesloten objecten in antwoorden van andere modules). |
| XM-08 | Gegevens van een uitgeschakelde module blijven bewaard; na inschakelen is alles weer beschikbaar. |
| XM-09 | Een module die de SaaS-beheerder niet beschikbaar heeft gesteld, kan niet door de onderneming worden ingeschakeld. |

Bij samenhangende modules (bijvoorbeeld voeding als de module Training uitgeschakeld is) geldt dat afhankelijkheden tussen modules expliciet zijn vastgelegd; het afhankelijkheidsmodel is een open punt (zie hoofdstuk 8).

### 5.4 Idempotentie en historie

- Financiële acties en synchronisatieacties (waaronder trainingsregistraties vanuit de app) zijn idempotent.
- Historische trainings-, voedings- en factuurgegevens veranderen niet door latere wijzigingen aan schema's, productdatabases of instellingen.

## 6. Klantenapp

De klantenapp bestaat uit één gedeelde native iOS-app en één gedeelde native Android-app (fase P6, D-080). Beide apps hebben dezelfde functionele scope en dezelfde acceptatiecriteria. De navigatie en het gedrag staan in [MOBILE_APP.md](MOBILE_APP.md); dit hoofdstuk beschrijft de functionele inhoud per scherm. Alle bedrijfslogica draait in de backend; de app toont en verzendt.

| Onderdeel | Inhoud | Fase | Status |
|---|---|---|---|
| Aanmelden en tenantkeuze | Uitnodigingslink of ondernemingscode, account aanmaken, inloggen | P6 (accounts in P1) | MVP |
| Home | Samenvatting: training van vandaag, volgende afspraak, open acties | P6 | MVP |
| Training | Toegewezen schema, trainingsuitvoering en registratie, historie | P6 (functie uit P3) | MVP |
| Voeding | Toegewezen voedingsschema's, maaltijdalternatieven (goedgekeurd), voorkeuren indienen, dagboek, water | P6 (functie uit P4) | MVP |
| Voortgang | Metingen en foto's die de trainer zichtbaar maakt, eigen invoer waar toegestaan | P6 (functie uit P5) | MVP |
| Berichten | Gesprekken met de trainer. De tab is verborgen zolang de communicatiemodule niet bestaat of is uitgeschakeld (D-118). | P8 | Na kern-MVP |
| Afspraken (aanvullend scherm) | Eigen afspraken, alleen-lezen (D-114) | P6 (gegevens uit P2, zie 4.8) | MVP |
| Documenten (aanvullend scherm) | Documenten die de trainer deelt | P6 | MVP |
| Profiel (aanvullend scherm) | Eigen gegevens, toestemmingen inzien, uitloggen | P6 | MVP |
| Facturen (aanvullend scherm) | Eigen facturen, indien zichtbaar gemaakt | P7 | MVP waar facturatie MVP is |

Bedrijfsregels voor de klant:

- De klant sluit nooit zelf een pakket af (D-117) en kan geen afspraak inplannen of boeken; afspraken zijn voor de klant alleen-lezen (D-114).
- De klant kan een voedingsvoorkeur voorstellen; deze werkt pas na goedkeuring door de trainer.
- De klant ziet maaltijdalternatieven alleen nadat de trainer ze heeft goedgekeurd en ze binnen de tolerantie vallen.
- De klant ziet uitsluitend de voortgangsinformatie en facturen die de trainer voor die klant zichtbaar heeft gemaakt; een nieuwe klant ziet standaard niets (D-121).
- Onderdelen van uitgeschakelde modules zijn niet zichtbaar en niet bereikbaar.

Acceptatiecriteria:

| Code | Criterium |
|---|---|
| AP-01 | De klant kan zich alleen aanmelden via een uitnodiging van de trainer en komt in de omgeving van die onderneming terecht. |
| AP-02 | De klant ziet alleen eigen gegevens en kan niet van onderneming wisselen met hetzelfde account. |
| AP-03 | Een trainingsregistratie die zonder verbinding is gemaakt wordt bij herstel van de verbinding precies één keer verwerkt. |
| AP-04 | Een voedingsvoorkeur van de klant is voor de klant zichtbaar met de status "wacht op goedkeuring" tot de trainer beslist. |
| AP-05 | De app bevat geen eigen berekeningen van voedingswaarden, tolerantiecontroles of bedragen; die komen uit de API. |
| AP-06 | Een tenant met uitgeschakelde module toont het bijbehorende onderdeel niet en de API weigert verzoeken. |
| AP-07 | De app toont het logo en de kleuren van de onderneming na het koppelen van de tenant (zie [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md)). |
| AP-08 | Zolang de communicatiemodule niet bestaat of voor de onderneming is uitgeschakeld, toont de app geen tab Berichten en ook geen lege staat daarvoor (D-118). |
| AP-09 | De iOS-app en de Android-app voldoen aan dezelfde acceptatiecriteria in dit hoofdstuk; er is geen functie die slechts op één platform bestaat (D-080). |
| AP-10 | Een nieuwe klant ziet in de app geen voortgang en geen facturen totdat de trainer de zichtbaarheid heeft ingesteld (D-121). |

## 7. Koppeling met de verplichte acceptatietests

De verplichte acceptatietests uit het productfundament (hoofdstuk 7.1) sluiten aan op deze criteria.

| Testgebied | Fundamenttest | Criteria in dit document |
|---|---|---|
| Tenantisolatie | Gebruiker A kan geen klant van B opvragen; geen bestanden van B; gemanipuleerde identifiers; RLS | XM-01 tot en met XM-04, CL-06 |
| Training | Schemawijziging verandert geen historie; registraties blijven bij synchronisatie; geen dubbele registraties | TR-03, TR-05, TR-06 |
| Voeding | Berekeningen kloppen; alternatieven binnen toleranties; ongeautoriseerde wijzigingen geblokkeerd; externe updates veranderen geen historie | NU-01, NU-02, NU-06, NU-07 |
| Facturatie | Unieke nummers; onveranderlijkheid; geen dubbele betalingsverwerking; creditnota's gekoppeld | FI-01 tot en met FI-04 |
| Infrastructuur | Backups terugzetbaar; database niet publiek; netwerkpolicies; herontplooiing zonder verlies | Buiten het functionele ontwerp; zie [INFRASTRUCTURE.md](INFRASTRUCTURE.md) en [ROADMAP.md](ROADMAP.md) |

## 8. Open punten

| Nr. | Onderwerp | Toelichting en gehanteerde aanname |
|---|---|---|
| 1 | Fase en inhoud van het trainer-dashboard (D-115) | Geen fase of inhoud in het fundament. Aanname: basis vanaf P2. |
| 2 | Facturatie in de Control Plane (SaaS-facturen) | Zelfde module of apart? Zie [FINANCE_ARCHITECTURE.md](FINANCE_ARCHITECTURE.md). |
| 3 | Welke modules zijn uitschakelbaar en welke afhankelijkheden bestaan er | Identity, Tenants, Access Control en Files zijn waarschijnlijk altijd actief; vast te leggen in [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md) of [SAAS_ARCHITECTURE.md](SAAS_ARCHITECTURE.md). |
| 4 | Klantstatusset | Welke statussen bestaan er voor `client_status_history`? |
| 5 | Mogen klanten zelf metingen en foto's invoeren, en welke | Trainer kiest per klant; welke typen is niet vastgelegd. |
| 6 | Kiest de klant zelf een alternatieve oefening? | Besloten in D-138: ja, alleen uit de vastgelegde alternatieven. |
| 7 | Planlimieten van abonnementen | Welke limieten bestaan (klanten, opslag, modules)? |
| 8 | Startsjabloon voor de intake | Inhoud van de intake van Coaching by Gerr moet worden aangeleverd. |
| 9 | Welke meldingen zijn niet uitschakelbaar | Voor [SECURITY_PRIVACY.md](SECURITY_PRIVACY.md) en de communicatiemodule. |
| 10 | Betaalprovider (D-102) | Open; bepaalt of en hoe klanten kunnen betalen. Tot dan geen betaalstroom voor klanten. Uiterlijk vóór P7. |
| 11 | Terugkerende facturen (D-125) | Mogelijk door pakketten (D-117): automatisch periodiek factureren of handmatig per periode. Uiterlijk vóór P7. |

## 9. Zoals gebouwd (P2.2)

Gebouwd in de API (module `crm`): CL-01 tot en met CL-06 en CL-08, IN-01 tot en met IN-05, toestemmingen, klantuitnodiging en een export-/wisinterface voor Privacy (D-124). Zoeken op naam (alle woorden moeten voorkomen), statusfilter, archiveren en cursorpaginering. Statussen: prospect, active, paused, ended. Intake: sjabloon met versies (concept of gepubliceerd), antwoordtypen tekst, lange tekst, getal, ja/nee, enkele en meervoudige keuze, datum; herintake is een nieuwe intake. Nog niet: CL-07 (dossieroverzicht met training, voeding en facturen, volgt met die modules), CL-09 en pakketten (P2.3), afspraken (P2.3), de Trainer Web UI (P2.4), export- en wisjobs (P2.5), voortgangsfoto's.

## 10. Zoals gebouwd (P2.3): pakketten en planning

Gebouwd in de API: CL-09 tot en met CL-12 (module `crm`) en PL-01 tot en met PL-04 (module `scheduling`). Pakketten: definiëren, wijzigen, archiveren, koppelen aan een klant met een momentopname van naam, omschrijving, prijs (centen plus valuta) en looptijd; een einddatum volgt uit de looptijd als de trainer er geen opgeeft; een koppeling sluit eenmalig af (ended of cancelled). De klant ziet de eigen koppelingen alleen-lezen. Afspraken: aanmaken, wijzigen, annuleren en afronden (alleen na het begintijdstip) door de trainer, met filters op periode, klant, trainer en status, gepagineerd op begintijd; de klant ziet de eigen afspraken zonder interne notitie en zonder trainer-id. Eén klant kan niet twee afspraken tegelijk hebben (409 `appointment_overlap`, D-135). Een trainer mag wel overlappen (duo- en groepstraining; migratie `20261210090000_appointments_trainer_overlap`). Nog niet: herinneringen (`appointment_reminders`, P8), facturatie op basis van een pakket (P7, D-125 blijft open), de Trainer Web UI (P2.4), export- en wisjobs (P2.5). PL-05 volgt in P8.

## 11. Zoals gebouwd (P2.4): Trainer Web

Gebouwd in `apps/web` (Next.js, Nederlands, responsief tot tablet, toetsenbordbedienbaar met zichtbare focus en gekoppelde foutmeldingen). Alle logica zit in de API; de frontend toont, valideert alleen de vorm en stuurt door (regel 5 en 6). Bedragen zijn gehele centen en worden alleen opgemaakt (nl-NL).

- **Inloggen en herstel**: aanmelden, wachtwoord vergeten, wachtwoord herstellen, medewerkersuitnodiging accepteren. Een klantaccount krijgt een nette melding en wordt direct afgemeld (de klant-app volgt in een latere fase).
- **Dashboard (basis)**: afspraken van vandaag en deze week, laatst aangemaakte klanten en openstaande medewerkersuitnodigingen, uitsluitend uit bestaande endpoints. *Aanname bij D-115, die open blijft:* de inhoud van het dashboard is niet vastgesteld; dit is een bewust minimale invulling zonder nieuwe API.
- **Klanten**: lijst met zoeken, statusfilter en paginering; aanmaken; detail met tabs Profiel, Doelen, Voorkeuren, Notities, Intake, Documenten (upload, scanstatus, downloaden), Toestemmingen en statushistorie, Pakketten; uitnodigen, opnieuw sturen, intrekken; archiveren en status wijzigen.
- **Pakketten**: definiëren, wijzigen, archiveren en aan een klant koppelen.
- **Planning**: week- en dagoverzicht, afspraak aanmaken, wijzigen, annuleren en afronden; API-fouten zoals een overlap van de klant (409, D-135) worden getoond.
- **Instellingen**: modules aan/uit (eigenaar), medewerkers uitnodigen en rollen, sessies intrekken, eigen sessies, wachtwoord wijzigen.
- **Navigatie** (D-127): menu uit de effectieve modules plus de eigen rechten; een uitgeschakelde module geeft geen menu-item en bij een directe URL een 403-pagina. Een klant van een andere onderneming geeft 404.

Niet geautomatiseerd getest: visuele controle van de responsiviteit en een screenreader-doorloop.

**Zoals gebouwd (P2.5): Privacy.** Een eigenaar kan in het klantdossier (tab Privacy) een export aanvragen (ZIP met alle gegevens en documenten, 7 dagen downloadbaar) en, bij een gearchiveerd dossier, na het typen van de volledige naam een verwijdering plannen die na 7 dagen wordt uitgevoerd en tot dan kan worden geannuleerd (D-136).

## 12. Ontwerp (P3.1): oefeningendatabase

Status: gebouwd in P3.1. Criteria TR-09 tot en met TR-17 in §4.3. Datamodel: [DATABASE_DESIGN.md](DATABASE_DESIGN.md) §19; API: [SAAS_ARCHITECTURE.md](SAAS_ARCHITECTURE.md) (Ontwerp P3.1); rechten: [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md) §19.

**Omvang.** Alleen de trainer (of eigenaar) beheert de bibliotheek van de eigen onderneming; er is geen platformbasisset en geen beheer daarvan in de Control Plane (D-137), dus een nieuwe onderneming begint met een lege bibliotheek. De klant heeft in P3.1 geen toegang; in P3.3 ziet de klant een oefening als onderdeel van het eigen toegewezen schema en kiest alleen uit de vastgelegde alternatieven (D-138). De oefeningtabellen zijn wel gemengd gebouwd, zodat een basisset later zonder schemawijziging kan worden toegevoegd.

**Gedrag.**
- *Oefening:* naam (uniek onder de actieve oefeningen van de onderneming, D-142), instructies (platte tekst), spiergroepen met rol primair of secundair en materiaal uit vaste lijsten (D-139), media en alternatieven. Een oefening zonder materiaal vraagt geen apparatuur.
- *Alternatieven:* "oefening A kan worden vervangen door B" is gericht (D-141); de trainer kan er een korte opmerking bij zetten en de volgorde bepalen. De klant krijgt later alleen deze directe alternatieven te zien.
- *Archiveren:* verbergt de oefening voor nieuwe schema's en als alternatief; bestaande schemaversies en registraties blijven ernaar verwijzen en tonen de naam zoals die toen was. Terugzetten kan.
- *Media:* uploaden, scanstatus zien, bijschrift en volgorde wijzigen, verwijderen. Een niet-beschikbaar bestand wordt niet getoond.

**Trainer Web (onderdeel van P3-oplevering).** Scherm "Oefeningen": zoekveld, filters op spiergroep en materiaal, optioneel tonen van gearchiveerde oefeningen, lijst met paginering; scherm "Oefening" met bewerken van de velden, media-uploader met voortgang en scanstatus, en het beheren van alternatieven (zoeken in de eigen bibliotheek, volgorde). De webapp bevat geen businesslogica: validatie, uniekheid en grenzen leven in de API en de database (ontwikkelregel 5).

**Acceptatietests P3.1 (koppeling met §4.3).**

| Test | Criterium |
|---|---|
| Unit (domein) | Normalisatie van de naam; classificatiecodes; grenzen van media (TR-09, TR-11, TR-13) |
| Databasetest (`training.test.ts`) | RLS en grants op alle vijf tabellen, gemengd gedrag met een met de eigenaarsrol aangemaakte platformrij, tenantgelijkheid van kindrijen, geen zelfverwijzing, grens van 10, archiveren, unieke naam, migratie up/down/up (TR-11, TR-12, TR-14, TR-15, TR-17) |
| Integratie (API) | CRUD, filters en paginering, idempotentie van aanmaken, alle foutcodes uit het API-ontwerp, 403 zonder recht, bij uitgeschakelde module en voor een klantaccount, 404 voor een object van een andere onderneming, `GET /classification` (TR-09, TR-10, TR-12, TR-15, TR-16) |
| Integratie (media) | Uploadketen met ClamAV-testbestand (EICAR) wordt `rejected`, een geldig bestand `available`, een verkeerd type of te grote omvang wordt geweigerd, download-URL alleen met recht en alleen voor `available`, geen toegang via de algemene Files-endpoints (TR-13) |
| Grensprobe | `platform-boundary.int.test.ts`: geen platformcontroller hangt van Training af (D-061, D-137) |
| End-to-end (Trainer Web) | Oefening aanmaken, filteren, alternatief koppelen, media uploaden, archiveren en terugzetten; toetsenbord en schermlezer (DESIGN_SYSTEM.md) |

De volledige tenantisolatieset (XM-01 tot en met XM-04) wordt uitgebreid met de oefeningtabellen.

## 13. Ontwerp (P3.2): trainingsschema's en templates

Status: ontwerp, nog niet gebouwd. Criteria TR-18 tot en met TR-29 in §4.3. Datamodel: [DATABASE_DESIGN.md](DATABASE_DESIGN.md) §20; API: [SAAS_ARCHITECTURE.md](SAAS_ARCHITECTURE.md) (Ontwerp P3.2); rechten: [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md) §20. De keuzes D-143 tot en met D-148 zijn vastgesteld door de opdrachtgever op 2026-12-11.

**Omvang.** Alleen de trainer (of eigenaar) bouwt en beheert schema's en templates van de eigen onderneming. P3.2 levert het bouwen, versiebeheer, publiceren en kopiëren; **toewijzen aan een klant, de klantweergave en het registreren van trainingen zijn P3.3**, het scherm "Trainingen" is P3.4. Een schema is daarom in P3.2 werkmateriaal zonder klantverband (D-144): geen klant ziet iets en de gegevens zijn nog niet aan een persoon gekoppeld.

**Gedrag.**
- *Schema:* een naam, een omschrijving en versies. Een versie bestaat uit trainingsdagen (bijvoorbeeld "Dag 1: bovenlichaam"), per dag oefeningregels uit de eigen oefeningenbibliotheek (P3.1), per oefening sets met voorschrift: herhalingen (vast of een bereik) of tijd, gewicht in kilogrammen, RPE en rust, plus notities per dag en per oefening. Het voorschrift is wat de trainer vraagt; wat de klant werkelijk doet, wordt in P3.3 los daarvan vastgelegd (D-014, TR-08).
- *Versies:* een versie is eerst een concept, dat vrij te bewerken is en alleen voor de trainers zichtbaar is, en wordt daarna gepubliceerd; vanaf dat moment verandert ze nooit meer. Wijzigen betekent een nieuw concept, gebaseerd op de huidige versie; publiceren geeft het volgende versienummer. Een korte wijzigingsnotitie legt vast wat er veranderd is. Eerdere versies blijven te raadplegen.
- *Template:* een herbruikbaar schema zonder klant, met dezelfde versies. Een schema ontstaat door een template te kopiëren (de kopie begint als concept); een goed schema is op te slaan als template. Na het kopiëren zijn bron en kopie onafhankelijk.
- *Oefening in een schema:* de regel onthoudt de naam van de oefening op het moment van publiceren (naamsnapshot, D-142). Een oefening die later hernoemd of gearchiveerd wordt, verandert geen gepubliceerde versie; in een concept of kopie wordt een gearchiveerde oefening gemarkeerd en moet vervangen of verwijderd worden vóór het publiceren (D-147).
- *Archiveren:* een schema of template verdwijnt uit de standaardlijsten maar wordt nooit verwijderd; terugzetten kan (D-148).
- *Samen bewerken:* twee personen kunnen niet stilzwijgend elkaars concept overschrijven; de tweede ziet een melding en laadt de nieuwe stand (D-146).

**Trainer Web (P3.4, niet in P3.2).** Het bouwscherm (dagen, oefeningen zoeken, sets invullen, volgorde wijzigen), de versielijst, publiceren met controle op fouten (welke regel is onvolledig of gearchiveerd) en kopiëren komen met P3.4. De webapp bevat geen businesslogica: validatie, grenzen en onveranderlijkheid leven in de API en de database (ontwikkelregel 5).

**Acceptatietests P3.2 (koppeling met §4.3).**

| Test | Criterium |
|---|---|
| Unit (domein) | Normalisatie van de naam; validatie van het voorschrift (herhalingen of tijd, bereiken, RPE-stappen); grenzen per versie; vergelijken van inhoud voor `PUT` zonder wijziging (TR-18, TR-19) |
| Databasetest (`workout-plans.test.ts`) | RLS en grants op alle zes tabellen; samengestelde FK's (oefening, versie, dag); onveranderlijkheid van gepubliceerde versies (ook voor de tabeleigenaar), aaneengesloten versienummers, één concept, `current_version_id` alleen vooruit, geen `TRUNCATE`, snapshot door de trigger, publiceren weigert onvolledig of gearchiveerd, RESTRICT op oefening, inhoudshash van oudere versies ongewijzigd, gelijktijdig publiceren, concept maken en regels toevoegen met twee verbindingen, migratie up/down/up (TR-19 tot en met TR-27) |
| Integratie (API) | Alle routes onder `/training/plans` en `/training/templates`: bouwen via `PUT .../content`, `revision_conflict`, publiceren en herhaald publiceren, nieuw concept uit de huidige versie, kopiëren in beide richtingen met `Idempotency-Key`, archiveren en terugzetten, alle foutcodes uit het API-ontwerp, 403 zonder recht, bij uitgeschakelde module en voor een klantaccount, 404 voor een object van een andere onderneming, paginering van lijsten en versies (TR-18 tot en met TR-29) |
| Integratie (historie) | Een versie bouwen, publiceren, wijzigen en opnieuw publiceren: de gelezen inhoud van versie 1 is ongewijzigd, inclusief de naamsnapshot na het hernoemen van de oefening (TR-22, TR-24). In P3.3 uitgebreid met toewijzing en registratie (verplichte acceptatietest Training) |
| Grensprobe | `platform-boundary.int.test.ts`: geen platformcontroller hangt van Training af; architectuurtest: geen module behalve Training raakt de zes tabellen (D-061) |
| End-to-end | Niet in P3.2 (geen frontend); de Playwright-rooktest volgt in P3.4 |

De volledige tenantisolatieset (XM-01 tot en met XM-04) wordt uitgebreid met de zes tabellen.
