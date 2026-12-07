# Mobiele app LivCoach

Dit document beschrijft de gedeelde native iOS-app (Swift) en Android-app (Kotlin) voor klanten (D-080): de navigatie, de aanvullende schermen, hoe de app de juiste onderneming (tenant) bepaalt, hoe tenantbranding in één app werkt, het offline gedrag en de idempotente inzending van trainingsregistraties, en de pushmeldingen. Het beschrijft ook de native aanpak met twee codebases en legt de keuzes die nog open zijn voor fase P6 vast, met een korte afweging. Het document bevat geen implementatie; de apps worden in P6 gebouwd. De functionele inhoud per scherm staat in [FUNCTIONAL_DESIGN.md](FUNCTIONAL_DESIGN.md), hoofdstuk 6. De accountstructuur staat in [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md), de huisstijl in [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md).

## 1. Uitgangspunten

| Uitgangspunt | Toelichting |
|---|---|
| Eén gedeelde app per platform | Eén iOS-app en één Android-app voor alle ondernemingen (D-005). Aparte branded apps zijn uitgesloten. |
| Dezelfde API als het web | De apps gebruiken de REST API (`/api/v1/...`) met clients die voor Swift en Kotlin uit de OpenAPI-specificatie worden gegenereerd (D-080). `packages/api-client` is alleen voor de TypeScript-applicaties. Er is geen aparte mobiele backend. |
| Geen businesslogica in de apps | Berekeningen (voeding, tolerantie, bedragen), goedkeuringsregels en zichtbaarheid worden in de backend bepaald. De apps tonen, verzamelen invoer en verzenden. Dit blijft gelden na D-026 (vervangen door D-080). |
| Twee native codebases | Swift in `apps/ios` en Kotlin in `apps/android` (D-080), in deze monorepo. Er is geen gedeelde mobiele code; wel een gedeeld contract en gedeelde tokens (hoofdstuk 9). |
| Alleen de klant | De app is voor klanten. Trainers en beheerders werken in Trainer Web. |
| Accounts per onderneming | Een account hoort bij precies één onderneming en kan niet van onderneming wisselen. |
| Modules bepalen de app | Onderdelen van uitgeschakelde modules zijn niet zichtbaar; de API blokkeert ze ook. |

## 2. Navigatie

### 2.1 Vaste tabs

| Tab | Inhoud | Fase |
|---|---|---|
| Home | Samenvatting: training van vandaag, volgende afspraak, openstaande acties | P6 |
| Training | Toegewezen schema, trainingsuitvoering, registratie en historie | P6 (functie uit P3) |
| Voeding | Voedingsschema's, goedgekeurde maaltijdalternatieven, voorkeuren indienen, dagboek en water | P6 (functie uit P4) |
| Voortgang | Metingen, foto's en doelen die de trainer zichtbaar maakt | P6 (functie uit P5) |
| Berichten | Gesprekken met de trainer. Alleen zichtbaar zolang de communicatiemodule bestaat en aan staat (D-118, zie 2.3). | P8 (chat is na kern-MVP) |

Vóór P8, en voor ondernemingen die de communicatiemodule hebben uitgeschakeld, heeft de app dus vier tabs. Wanneer een andere module is uitgeschakeld voor de onderneming, is het onderdeel niet zichtbaar; de overige tabs schuiven dan op (D-127). De API weigert in elk geval alle verzoeken voor die module.

### 2.2 Aanvullende schermen

Afspraken, documenten, profiel en facturen zijn geen hoofdtabs. Ze zijn bereikbaar vanuit Home en vanuit een profielmenu.

| Scherm | Inhoud | Fase | Status |
|---|---|---|---|
| Afspraken | Eigen aankomende en afgelopen afspraken, alleen-lezen. Geen boeken, verzetten of beschikbaarheid. De trainer plant (D-114). | P6 (gegevens uit P2, zie FUNCTIONAL_DESIGN.md 4.8). Herinneringen via push volgen met P8. | MVP |
| Documenten | Documenten die de trainer voor de klant beschikbaar heeft gemaakt | P6 | MVP |
| Profiel | Eigen gegevens, toestemmingen, meldingsvoorkeuren, uitloggen, tenant ontkoppelen | P6 | MVP |
| Facturen | Eigen facturen, indien de trainer die zichtbaar maakt (D-121) | P7 | MVP waar facturatie MVP is |

### 2.3 Gedrag van de Berichten-tab (D-118)

De tab Berichten is verborgen zolang de communicatiemodule niet bestaat of voor de onderneming is uitgeschakeld. De app toont geen tab zonder functie en geen lege staat. Zodra de module bestaat (P8) en aan staat, verschijnt de tab. Of de module aan staat, komt uit de modulegegevens van de API; de app beslist dat niet zelf (hoofdstuk 5).

Acceptatiecriterium:

| Code | Criterium |
|---|---|
| MO-17 | Zolang de communicatiemodule niet bestaat of voor de onderneming is uitgeschakeld, toont de app geen tab Berichten en geen lege staat daarvoor; daarna verschijnt de tab zonder herinstallatie. |

### 2.4 Standaardzichtbaarheid (D-121)

Een nieuwe klant ziet geen voortgang en geen facturen totdat de trainer de zichtbaarheid instelt. De app toont voor die onderdelen niets en maakt zelf geen aanname over wat zichtbaar is; de API levert alleen wat de trainer heeft vrijgegeven (zie FUNCTIONAL_DESIGN.md, PR-02, PR-08 en FI-08).

| Code | Criterium |
|---|---|
| MO-18 | Een nieuwe klant ziet in beide apps geen voortgangsinformatie en geen facturen totdat de trainer de zichtbaarheid heeft ingesteld; na het instellen verschijnen de vrijgegeven onderdelen. |

## 3. Tenantkeuze bij login

### 3.1 Probleem

Een e-mailadres is alleen uniek binnen een onderneming en er is één gedeelde app. Een e-mailadres en wachtwoord zijn daarom niet voldoende om te bepalen welk account wordt bedoeld. De login heeft een tenant-identificatie nodig. Er is geen centrale klantidentiteit en geen automatische koppeling tussen ondernemingen.

### 3.2 Keuze

Dit is ontwerpgat 1 uit het goedgekeurde P0-plan. De werkwijze is vastgesteld in D-060.

| Situatie | Werking |
|---|---|
| Uitnodigingslink (primair) | De trainer nodigt de klant uit. De link bevat een uitnodigingstoken dat de tenant en het klantdossier identificeert. Bij het openen van de link in de app wordt de tenant op het apparaat vastgelegd en start de accountactivering (wachtwoord instellen). |
| Ondernemingscode (terugval) | Als de klant de app zonder link opent (bijvoorbeeld na herinstallatie of op een nieuw toestel), voert de klant een ondernemingscode in. De code wordt via de API omgezet naar de tenant. |
| Slug | De ondernemingscode is een apart, minder raadbaar veld (`tenants.login_code`) en niet gelijk aan de slug; zie [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md) §3 (D-060). De slug wordt gebruikt voor het adres van Trainer Web. |

Na de keuze is de tenant op het apparaat vastgelegd. De loginschermen tonen vanaf dat moment alleen e-mailadres en wachtwoord en sturen de tenant-identificatie bij elk aanmeldverzoek mee. De exacte contractvorm (veldnamen, tokenformaat, geldigheid) wordt vastgelegd in [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md).

### 3.3 Flow

1. Nieuwe klant: de trainer verstuurt een uitnodiging (e-mail met link). De klant opent de link; de app (of eerst de store-pagina indien de app ontbreekt) legt de tenant vast, de klant stelt een wachtwoord in en is ingelogd.
2. Terugkerende klant: de app kent de tenant en toont het loginscherm met de huisstijl van de onderneming.
3. Nieuw toestel of herinstallatie: de klant gebruikt opnieuw de uitnodigingslink (de trainer kan een nieuwe sturen) of voert de ondernemingscode in en logt daarna in met de bestaande inloggegevens.
4. Wachtwoordherstel: verloopt binnen de vastgelegde tenant.

### 3.4 Regels

- De tenant wordt nooit afgeleid uit het e-mailadres. Het systeem onthult niet of een e-mailadres bij een andere onderneming bestaat.
- Een fout in tenantcode of link geeft een neutrale foutmelding zonder informatie over bestaande ondernemingen.
- Een uitnodigingstoken is eenmalig bruikbaar voor activering en verloopt; de geldigheidsduur wordt in [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md) vastgelegd.
- Een ondernemingscode geeft geen toegang op zichzelf; een geldig account blijft vereist. Rate limiting beperkt het raden van codes en inloggegevens.
- Een geblokkeerde of niet-actieve onderneming geeft bij aanmelding een neutrale melding en geen toegang.
- Een account wisselt niet zelfstandig van onderneming. Een klant met begeleiding bij twee coaches heeft twee afzonderlijke accounts.
- Standaard hoort één apparaatinstallatie bij één tenant. Om van tenant te wisselen (bijvoorbeeld bij een klant met twee coaches), kiest de gebruiker expliciet "tenant ontkoppelen" in het profiel; dat logt uit, wist lokale gegevens en vraagt opnieuw om een link of code. Of de app meerdere tenants tegelijk op één toestel ondersteunt, is een open punt (aanname: nee in P6).
- Een uitnodigingslink moet werken via universele links (iOS) en app links (Android) met terugval naar de store-pagina; de implementatie hangt af van het domein: voorlopig `livcoach.knowtech.nl`, het definitieve domein moet vóór publicatie vaststaan (D-101, zie hoofdstuk 11).

### 3.5 Acceptatiecriteria

| Code | Criterium |
|---|---|
| AP-01 | De klant kan zich alleen aanmelden via een uitnodiging van de trainer en komt in de omgeving van die onderneming terecht. |
| MO-01 | Na het openen van een geldige uitnodigingslink is de tenant op het apparaat vastgelegd en vraagt de app niet opnieuw om een onderneming. |
| MO-02 | Zonder link kan de klant via een geldige ondernemingscode de tenant vastleggen; een ongeldige code geeft een neutrale foutmelding. |
| MO-03 | Hetzelfde e-mailadres met hetzelfde wachtwoord bij twee ondernemingen leidt tot twee afzonderlijke accounts; inloggen geeft alleen toegang tot de gekozen tenant. |
| MO-04 | De app toont nooit de naam of het bestaan van een andere onderneming op basis van een e-mailadres. |
| MO-05 | Een verlopen of reeds gebruikt uitnodigingstoken geeft een foutmelding en geen toegang. |

(AP-01 staat ook in FUNCTIONAL_DESIGN.md; MO-codes zijn specifiek voor de mobiele app.)

## 4. Tenantbranding in één gedeelde app

Er is één app met één platformmerk. Na het vastleggen van de tenant past de app de huisstijl van de onderneming toe: logo, kleuren en afbeeldingen. De regels en de tokenstructuur staan in [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md); dit hoofdstuk beschrijft het gedrag in de app.

| Aspect | Gedrag |
|---|---|
| Voor tenantkeuze | De app toont het platformmerk (appnaam, icoon, startscherm en het tenantkeuzescherm). |
| Na tenantkeuze | Loginscherm en hoofdschermen tonen logo, kleuren en afbeeldingen van de onderneming. |
| Ophalen | De branding komt uit de API (afkomstig van `tenant_branding`). Voor het loginscherm is een beperkt, niet-geauthenticeerd brandingverzoek nodig dat uitsluitend publieke huisstijlgegevens van een bekende tenant teruggeeft. Het ontwerp van dat endpoint hoort in [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md) en [SAAS_ARCHITECTURE.md](SAAS_ARCHITECTURE.md). |
| Caching | De app bewaart de laatst bekende branding lokaal en werkt die bij bij start en bij een versieverandering, zodat de app ook offline de juiste huisstijl toont. |
| Toepassing | Via design tokens die uit `packages/design-system` naar Swift en Kotlin worden gegenereerd (zie DESIGN_SYSTEM.md en hoofdstuk 9); componenten gebruiken tokens, nooit vaste kleuren. |
| Beperkingen | App-icoon, appnaam en startscherm van de store-versie zijn altijd die van het platform; ze worden niet per onderneming aangepast (aparte branded apps zijn uitgesloten). |
| Toegankelijkheid | Tenantkleuren worden gecontroleerd op contrast volgens DESIGN_SYSTEM.md; de app gebruikt de afgeleide tokens, zodat tekst leesbaar blijft. |

Acceptatiecriteria:

| Code | Criterium |
|---|---|
| MO-06 | Na tenantkeuze toont elke app logo en primaire kleur van de gekozen onderneming; bij een andere tenant op een ander toestel de eigen huisstijl. |
| MO-07 | Het loginbrandingverzoek geeft uitsluitend huisstijlgegevens terug en geen andere tenantgegevens. |
| MO-08 | Zonder netwerk toont de app de laatst bekende branding. |

## 5. Geen businesslogica in de app

De app mag:

- gegevens tonen die de API levert;
- invoer valideren voor gebruiksgemak (bijvoorbeeld verplicht veld), maar de backend valideert altijd opnieuw en bepaalt de uitkomst;
- invoer lokaal tussenopslaan voor offline gebruik (zie hoofdstuk 6);
- formatteren (datum, getal).

De app mag niet:

- voedingswaarden, tolerantiecontroles of bedragen berekenen;
- bepalen welke alternatieven, voorkeuren of voortgangsinformatie zichtbaar zijn;
- beslissen over goedkeuring, modules of rechten;
- een afspraak, pakket of betaling zelfstandig afhandelen.

Elke regel hiervan wordt in de backend afgedwongen; de app kan de regel niet omzeilen (zie AP-05 in FUNCTIONAL_DESIGN.md). Dit geldt voor beide apps en is ook de reden dat twee codebases geen dubbele businesslogica opleveren.

## 6. Offline gedrag en idempotente inzending

### 6.1 Wat offline werkt

Een klant traint soms zonder goede verbinding (bijvoorbeeld in een sportschool). De app moet daarom het volgende ook zonder netwerk ondersteunen.

| Functie | Offline gedrag |
|---|---|
| Training bekijken | Het toegewezen schema van de actieve periode wordt lokaal bewaard en kan worden geraadpleegd. |
| Training registreren | Sets, herhalingen, gewichten en afronding kunnen worden vastgelegd en worden lokaal in een wachtrij bewaard. |
| Voeding en voortgang bekijken | Alleen-lezen met de laatst gesynchroniseerde gegevens; de weergave toont de datum van de laatste synchronisatie. |
| Voedingsdagboek en water invullen | Kan offline worden vastgelegd en wordt later verzonden (aanname; zie hoofdstuk 11). |
| Voorkeuren indienen, bericht sturen, metingen en foto's toevoegen | Alleen wanneer online, tenzij anders besloten (open punt voor P6; chat is bovendien pas P8). |

Wat precies offline beschikbaar is en hoe lang gegevens lokaal blijven, wordt in P6 vastgelegd; bovenstaande tabel is de minimale verwachting uit het acceptatiecriterium "registraties blijven behouden bij synchronisatie".

Lokale opslag bevat gezondheidsgegevens en wordt zo beperkt mogelijk gehouden; gegevens worden bij uitloggen en tenant ontkoppelen gewist. Elke app gebruikt de lokale opslag en gegevensbescherming van het eigen platform voor de offline wachtrij en de lokale kopie van gegevens. Tokens (toegangs- en verversingstoken) worden bewaard in de Keychain (iOS) en met de Android Keystore (Android), niet in gewone voorkeuren of bestanden. Welke technologie of bibliotheek voor lokale opslag wordt gebruikt, is een keuze voor P6. Versleuteling van lokale opslag en bescherming van tokens volgen [SECURITY_PRIVACY.md](SECURITY_PRIVACY.md).

### 6.2 Idempotente inzending van trainingsregistraties

Een trainingsregistratie (`workout_sessions` met bijbehorende `workout_set_logs`) mag nooit dubbel in het systeem terechtkomen, ook niet bij een afgebroken verbinding, herhaald verzenden of een herstart van de app.

Het mechanisme:

1. De app genereert bij het starten van een training een unieke, door de client bepaalde sleutel (bijvoorbeeld een UUID) voor de sessie en voor elke setregistratie. Deze sleutel wordt lokaal bewaard met de registratie.
2. De app verzendt elke registratie met die sleutel (als idempotentiesleutel in het verzoek, volgens de API-afspraak "idempotency voor financiële en synchronisatieacties").
3. De server dwingt uniekheid van de sleutel af binnen de tenant. Een tweede verzoek met dezelfde sleutel levert dezelfde uitkomst op als het eerste en maakt geen tweede registratie.
4. Pas na bevestiging door de server markeert de app de registratie als gesynchroniseerd. Bij ontbrekende bevestiging blijft de registratie in de wachtrij en wordt opnieuw verzonden met dezelfde sleutel.
5. Een lokale registratie wordt nooit overschreven door een serverantwoord; bij conflict (bijvoorbeeld een schema dat intussen is gewijzigd) behoudt de registratie de verwijzing naar de schemaversie waarop ze is gebaseerd.

Het mechanisme is platformneutraal en identiek in beide apps. De exacte kolomnamen en constraints voor de idempotentiesleutel horen in [DATABASE_DESIGN.md](DATABASE_DESIGN.md); de API-conventie in [SAAS_ARCHITECTURE.md](SAAS_ARCHITECTURE.md). Dit document legt het gedragscontract vast.

Acceptatiecriteria:

| Code | Criterium |
|---|---|
| MO-09 | Een training die offline is geregistreerd, wordt na herstel van de verbinding verzonden en staat daarna precies één keer op de server. |
| MO-10 | Het meermaals verzenden van dezelfde registratie (zelfde sleutel), ook na een afgebroken verzoek of een herstart van de app, leidt tot één registratie. |
| MO-11 | Een lokale registratie gaat niet verloren door synchronisatie, door het uitrollen van een nieuwe schemaversie of door een serverfout; de wachtrij blijft behouden totdat de server bevestigt. |
| MO-12 | Als de tenant of sessie intussen is geblokkeerd, wordt de registratie niet stilzwijgend verwijderd; de gebruiker krijgt een duidelijke melding (het exacte gedrag wordt in P6 vastgelegd). |
| MO-13 | Het wijzigen van het schema door de trainer na de oorspronkelijke toewijzing verandert een lokaal opgeslagen, nog niet gesynchroniseerde registratie niet. |

MO-09 tot en met MO-13 gelden voor beide apps en worden voor elk platform afzonderlijk getest.

Deze criteria sluiten aan op TR-05 en TR-06 in FUNCTIONAL_DESIGN.md en op de verplichte acceptatietests voor training.

## 7. Pushmeldingen (na kern-MVP)

Chat en pushmeldingen zijn na kern-MVP (fase P8). Afspraakherinneringen via push (D-114) volgen met dezelfde fase. De apps bereiden zich in P6 niet voor op meldingen, behalve waar dit later niet tot herbouw leidt.

| Aspect | Besluit of voorstel |
|---|---|
| Fase en status | P8, na kern-MVP. |
| Domeinmodule | Notifications (backend), met `notification_preferences`, `notification_templates` en `notification_deliveries`. |
| Meldingstypen | Nieuw bericht, afspraakherinnering, nieuw schema, goedkeuring of afwijzing van een voorkeur, nieuwe factuur. Definitieve lijst bij P8. |
| Instellingen | De klant stelt meldingsvoorkeuren in per type; welke meldingen niet uitschakelbaar zijn, is open. |
| Inhoud | Pushberichten bevatten geen gezondheidsgegevens of bedragen; ze tonen een neutrale tekst en de inhoud wordt in de app opgehaald. Dit is een voorstel dat bij [SECURITY_PRIVACY.md](SECURITY_PRIVACY.md) hoort. |
| Tenantscope | Een melding wordt alleen verstuurd naar apparaten van het account binnen de tenant; bij uitloggen of tenant ontkoppelen wordt het apparaattoken van het account losgekoppeld. |
| Pushdiensten | APNs (iOS) en FCM (Android); of een tussenlaag wordt gebruikt, is open (zie hoofdstuk 11). Uitgaand verkeer naar pushdiensten moet door de netwerkpolicies worden toegestaan (zie [INFRASTRUCTURE.md](INFRASTRUCTURE.md)). |
| Bezorging | Bezorging wordt vastgelegd (`notification_deliveries`); mislukte bezorging wordt via de achtergrondtaken (BullMQ) opnieuw geprobeerd. |

Acceptatiecriteria (P8):

| Code | Criterium |
|---|---|
| MO-14 | Een melding wordt alleen afgeleverd bij apparaten van het account van de ontvanger en volgt de meldingsvoorkeuren. |
| MO-15 | Na uitloggen of tenant ontkoppelen ontvangt het apparaat geen meldingen meer voor dat account. |
| MO-16 | Een pushmelding bevat geen gezondheidsgegevens. |

## 8. Store-publicatie (open punt)

Voor publicatie in de Apple App Store en Google Play zijn ontwikkelaarsaccounts nodig. Het productfundament noemt "iOS/Android publicatieaccounts" als punt dat voor P6 geregeld moet worden. Er is nog geen besluit genomen.

| Onderwerp | Status |
|---|---|
| Ontwikkelaarsaccounts (Apple, Google) | Open (D-107); regelen voor P6. Op naam van het platform, niet van een onderneming. Het organisatietype is nog te bepalen. |
| Appnaam en bundle-identifier | Afhankelijk van de definitieve productnaam (D-100) en het definitieve domein (D-101, voorlopig `livcoach.knowtech.nl`). Werknaam: LivCoach. Bundle-identifiers zijn na publicatie niet meer te wijzigen. |
| Review en beleid | Er moet worden beoordeeld welke store-richtlijnen gelden voor de verwerking van gezondheidsgegevens, accountverwijdering vanuit de app en tenantkeuze zonder zelfregistratie. Een app waarin alleen mensen met een uitnodiging kunnen inloggen, vraagt om een testaccount en uitleg voor de reviewers. |
| Privacyverklaring en gegevensverklaringen | Nodig voor beide stores; afgeleid van [SECURITY_PRIVACY.md](SECURITY_PRIVACY.md). |
| Distributie tijdens ontwikkeling | Interne testdistributie (TestFlight, interne testtracks) is gewenst vanaf P6; vereist dezelfde accounts. |
| Release-proces | Niet vastgelegd in P0; hoort bij de uitwerking van CI voor native builds in P6 (zie 9.5). |

## 9. Native aanpak (D-080)

De apps zijn volledig native: Swift voor iOS en Kotlin voor Android, in deze monorepo onder `apps/ios` en `apps/android`. Dit vervangt React Native (D-026) en de Expo-afweging (D-109). Dit hoofdstuk legt vast wat daaruit volgt en welke keuzes nog open zijn.

### 9.1 Twee codebases, één product

- Er zijn twee afzonderlijke codebases zonder gedeelde mobiele code. De TypeScript-pakketten `packages/shared-types` en `packages/api-client` zijn niet bruikbaar in de apps.
- Beide apps hebben dezelfde functionele scope en dezelfde acceptatiecriteria (hoofdstukken 2 tot en met 7 en FUNCTIONAL_DESIGN.md, hoofdstuk 6). Een functie is pas opgeleverd als ze op beide platformen voldoet. Platformconventies (navigatie, gebaren, systeemdialogen) mogen verschillen, de functie en het resultaat niet.
- Er blijft één app per platform voor alle ondernemingen (D-005).
- Er is geen businesslogica in de apps (hoofdstuk 5). Dat beperkt het risico dat twee codebases uiteenlopen: wat de apps doen is tonen, invoer verzamelen, lokaal bufferen en verzenden.

### 9.2 Gedeeld contract: OpenAPI

De OpenAPI-specificatie van `apps/api` is het contract voor beide apps. Uit die specificatie worden API-clients voor Swift en Kotlin gegenereerd. De apps bevatten geen handgeschreven requestmodellen die van het contract kunnen afwijken. CI controleert dat de specificatie actueel is en breaking changes zichtbaar maakt (zie [SAAS_ARCHITECTURE.md](SAAS_ARCHITECTURE.md) §4.2); een wijziging die de clients raakt, vraagt dat beide apps bouwen met de opnieuw gegenereerde client.

### 9.3 Design tokens

De tokens in `packages/design-system` zijn de bron en worden naar Swift en Kotlin gegenereerd. Componenten in de apps gebruiken tokens en nooit vaste kleuren. De details staan in [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md).

### 9.4 Acceptatiecriteria voor de native aanpak

| Code | Criterium |
|---|---|
| MO-19 | Beide apps gebruiken een API-client die uit de actuele OpenAPI-specificatie is gegenereerd; er zijn geen handgeschreven afwijkende requestmodellen. |
| MO-20 | De iOS-app en de Android-app voldoen aan dezelfde acceptatiecriteria uit dit document en uit FUNCTIONAL_DESIGN.md, hoofdstuk 6; er is geen functie die op één platform ontbreekt. |
| MO-21 | Kleuren en andere visuele waarden in beide apps komen uit gegenereerde tokens; een brandingwijziging leidt in beide apps tot dezelfde huisstijl. |

### 9.5 Open punten voor P6

Onderstaande keuzes zijn bewust niet genomen. Ze worden voor de start van P6 vastgelegd in [DECISIONS.md](DECISIONS.md). De afwegingen zijn bedoeld om die besluiten voor te bereiden.

| Onderwerp | Afweging |
|---|---|
| UI-frameworks | iOS: een declaratief raamwerk (SwiftUI) is de moderne standaard en vraagt een hogere minimale OS-versie; het oudere UIKit biedt meer controle en ondersteunt oudere versies. Android: Jetpack Compose is de moderne standaard; het klassieke viewsysteem is bewezen maar legacy. De keuze hangt samen met de minimale OS-versies. |
| Generatortools voor API-clients | Voor Swift en Kotlin bestaan meerdere OpenAPI-generatoren. Criteria: licentie, onderhoudsstatus, kwaliteit van de gegenereerde code (typering, foutafhandeling, idempotency-header), ondersteuning van de gebruikte OpenAPI-versie en de mogelijkheid om de uitvoer reproduceerbaar in CI te genereren. |
| Generator voor design tokens | Een bestaande tokentool met Swift- en Kotlin-uitvoer of een eigen kleine generator uit het tokenformaat van `packages/design-system`. Een eigen generator geeft controle over tenantthema's en contrastregels maar vraagt onderhoud (zie ook DESIGN_SYSTEM.md, open punt 11). |
| Minimale OS-versies | Een lage ondergrens bereikt meer toestellen maar beperkt de beschikbare platformfuncties en vergroot het testwerk; een hogere ondergrens vereenvoudigt de code. Beslis op basis van de beoogde doelgroep en de gekozen UI-frameworks. |
| Opzet van CI voor native builds | iOS-builds vragen macOS-runners; Android-builds draaien op gewone Linux-runners. GitHub-hosted runners volgens D-076 bieden beide; een self-hosted runner vraagt een wijziging in de deploymentrepository en volgt alleen op verzoek (D-076). Ook te bepalen: signing en geheimenbeheer, testdistributie (TestFlight, interne testtracks) en of de pijplijn per platform alleen draait bij wijzigingen in de eigen map en in het contract. |
| Lokale opslag en offline wachtrij | Technologie per platform (platformeigen databasetechnologie of een bibliotheek). Moet de wachtrij uit 6.2 betrouwbaar bewaren, ook bij herstart. |
| Pushdiensten (P8) | APNs en FCM zijn de platformdiensten; of een tussenlaag nodig is, is open. |

## 10. Technische afstemming

| Onderwerp | Verwijzing |
|---|---|
| API-conventies, idempotentie, foutformaat | [SAAS_ARCHITECTURE.md](SAAS_ARCHITECTURE.md) |
| Authenticatie, sessies, uitnodigingstokens | [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md) |
| Tabellen voor sessies, registraties, branding | [DATABASE_DESIGN.md](DATABASE_DESIGN.md) |
| Beveiliging van lokale opslag en tokens | [SECURITY_PRIVACY.md](SECURITY_PRIVACY.md) |
| API-contract en gegenereerde clients | [SAAS_ARCHITECTURE.md](SAAS_ARCHITECTURE.md) §4.2 |
| Design tokens en tenantbranding | [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) |
| Fasering | [ROADMAP.md](ROADMAP.md) |

## 11. Open punten

Besloten onderwerpen staan niet meer in deze lijst: de native aanpak (D-080), planning (D-114), de tab Berichten (D-118) en de standaardzichtbaarheid (D-121).

| Nr. | Onderwerp | Toelichting en gehanteerde aanname |
|---|---|---|
| 1 | Keuzes voor P6 bij de native aanpak | UI-frameworks, generatortools, minimale OS-versies en CI voor native builds; zie 9.5. |
| 2 | Contract voor tenantkeuze | Vastgesteld in D-060 ([IDENTITY_ACCESS.md](IDENTITY_ACCESS.md) §3). Nog vast te stellen in P1: geldigheidsduur van uitnodigingstokens. |
| 3 | Meerdere tenants op één toestel | Aanname: één tenant per installatie; wisselen via "tenant ontkoppelen". |
| 4 | Niet-geauthenticeerd brandingverzoek | Welke gegevens, welk endpoint, welke beperking tegen misbruik. |
| 5 | Gedrag bij andere uitgeschakelde modules | Besloten (D-127): de tab verdwijnt en de overige tabs schuiven op. |
| 6 | Reikwijdte van offline gebruik | Welke functies offline schrijven mogen (dagboek, water, voorkeuren, metingen). |
| 7 | Store-publicatie | Accounts (D-107), appnaam en bundle-id (D-100), domein voor deeplinks (D-101), storebeleid voor gezondheidsgegevens. |
| 8 | Pushdiensten en meldingstypen | Directe APNs/FCM of tussenlaag; lijst van meldingen; welke niet uitschakelbaar zijn (P8). |
| 9 | Beleid voor oudere appversies | Hoe lang oudere versies van beide apps worden ondersteund en hoe een verplichte update werkt (zie [SAAS_ARCHITECTURE.md](SAAS_ARCHITECTURE.md) §4.2). |
