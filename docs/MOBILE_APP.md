# Mobiele app LivCoach

Dit document beschrijft de gedeelde iOS- en Android-app voor klanten: de navigatie, de aanvullende schermen, hoe de app de juiste onderneming (tenant) bepaalt, hoe tenantbranding in één app werkt, het offline gedrag en de idempotente inzending van trainingsregistraties, en de pushmeldingen. Het legt ook de afweging tussen Expo en bare React Native vast als open beslissing voor fase P6. Het document bevat geen implementatie; de app wordt in P6 gebouwd. De functionele inhoud per scherm staat in [FUNCTIONAL_DESIGN.md](FUNCTIONAL_DESIGN.md), hoofdstuk 6. De accountstructuur staat in [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md), de huisstijl in [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md).

## 1. Uitgangspunten

| Uitgangspunt | Toelichting |
|---|---|
| Eén gedeelde app | Eén iOS- en één Android-app voor alle ondernemingen. Aparte branded apps zijn uitgesloten. |
| Dezelfde API als het web | De app gebruikt de REST API (`/api/v1/...`) en de gegenereerde client uit `packages/api-client`. Er is geen aparte mobiele backend. |
| Geen businesslogica in de app | Berekeningen (voeding, tolerantie, bedragen), goedkeuringsregels en zichtbaarheid worden in de backend bepaald. De app toont, verzamelt invoer en verzendt. |
| Eén mobiele codebase | React Native, in `apps/mobile`, delend met `packages/shared-types`, `packages/api-client` en `packages/design-system`. |
| Alleen de klant | De app is voor klanten. Trainers en beheerders werken in Trainer Web. |
| Accounts per onderneming | Een account hoort bij precies één onderneming en kan niet van onderneming wisselen. |
| Modules bepalen de app | Onderdelen van uitgeschakelde modules zijn niet zichtbaar; de API blokkeert ze ook. |

## 2. Navigatie

### 2.1 Vijf vaste tabs

| Tab | Inhoud | Fase |
|---|---|---|
| Home | Samenvatting: training van vandaag, volgende afspraak, openstaande acties | P6 |
| Training | Toegewezen schema, trainingsuitvoering, registratie en historie | P6 (functie uit P3) |
| Voeding | Voedingsschema's, goedgekeurde maaltijdalternatieven, voorkeuren indienen, dagboek en water | P6 (functie uit P4) |
| Voortgang | Metingen, foto's en doelen die de trainer zichtbaar maakt | P6 (functie uit P5) |
| Berichten | Gesprekken met de trainer | P7 (chat is na kern-MVP) |

Wanneer een module is uitgeschakeld voor de onderneming, verdwijnt de bijbehorende tab niet stilzwijgend uit het patroon van vijf: of de tab dan wegvalt of de overige tabs herschikken, is een open punt (zie hoofdstuk 11). De API weigert in elk geval alle verzoeken voor die module.

### 2.2 Aanvullende schermen

Afspraken, documenten, profiel en facturen zijn geen hoofdtabs. Ze zijn bereikbaar vanuit Home en vanuit een profielmenu.

| Scherm | Inhoud | Fase | Status |
|---|---|---|---|
| Afspraken | Eigen aankomende en afgelopen afspraken, alleen-lezen. Geen boeken, verzetten of beschikbaarheid. | Open (aanname P7, zie FUNCTIONAL_DESIGN.md 4.8) | Open |
| Documenten | Documenten die de trainer voor de klant beschikbaar heeft gemaakt | P6 | MVP |
| Profiel | Eigen gegevens, toestemmingen, meldingsvoorkeuren, uitloggen, tenant ontkoppelen | P6 | MVP |
| Facturen | Eigen facturen, indien de trainer die zichtbaar maakt | P8 | MVP waar facturatie MVP is |

### 2.3 Gedrag van de Berichten-tab voor P7

De Berichten-tab is een vaste tab, maar de chat is na kern-MVP. Zolang de communicatiemodule nog niet is opgeleverd (of is uitgeschakeld), toont de tab een lege-staatscherm met uitleg. Dit is een voorstel; de definitieve keuze (tab verbergen of lege staat tonen) is een open punt voor P6 (zie hoofdstuk 11).

## 3. Tenantkeuze bij login

### 3.1 Probleem

Een e-mailadres is alleen uniek binnen een onderneming en er is één gedeelde app. Een e-mailadres en wachtwoord zijn daarom niet voldoende om te bepalen welk account wordt bedoeld. De login heeft een tenant-identificatie nodig. Er is geen centrale klantidentiteit en geen automatische koppeling tussen ondernemingen.

### 3.2 Keuze

Dit is ontwerpgat 1 uit het goedgekeurde P0-plan. De volgende werkwijze is het voorstel uit het plan.

| Situatie | Werking |
|---|---|
| Uitnodigingslink (primair) | De trainer nodigt de klant uit. De link bevat een uitnodigingstoken dat de tenant en het klantdossier identificeert. Bij het openen van de link in de app wordt de tenant op het apparaat vastgelegd en start de accountactivering (wachtwoord instellen). |
| Ondernemingscode (terugval) | Als de klant de app zonder link opent (bijvoorbeeld na herinstallatie of op een nieuw toestel), voert de klant een ondernemingscode in. De code wordt via de API omgezet naar de tenant. |
| Slug | De ondernemingscode is een apart, minder raadbaar veld (`tenants.login_code`) en niet gelijk aan de slug; zie [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md) §3 (voorstel D-060). De slug wordt gebruikt voor het adres van Trainer Web. |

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
- Een uitnodigingslink moet werken via universele links (iOS) en app links (Android) met terugval naar de store-pagina; de implementatie hangt af van het domein, dat nog open is (zie hoofdstuk 11).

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
| Toepassing | Via design tokens uit `packages/design-system` (zie DESIGN_SYSTEM.md); componenten gebruiken tokens, nooit vaste kleuren. |
| Beperkingen | App-icoon, appnaam en startscherm van de store-versie zijn altijd die van het platform; ze worden niet per onderneming aangepast (aparte branded apps zijn uitgesloten). |
| Toegankelijkheid | Tenantkleuren worden gecontroleerd op contrast volgens DESIGN_SYSTEM.md; de app gebruikt de afgeleide tokens, zodat tekst leesbaar blijft. |

Acceptatiecriteria:

| Code | Criterium |
|---|---|
| MO-06 | Na tenantkeuze toont de app logo en primaire kleur van de gekozen onderneming; bij een andere tenant op een ander toestel de eigen huisstijl. |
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

Elke regel hiervan wordt in de backend afgedwongen; de app kan de regel niet omzeilen (zie AP-05 in FUNCTIONAL_DESIGN.md).

## 6. Offline gedrag en idempotente inzending

### 6.1 Wat offline werkt

Een klant traint soms zonder goede verbinding (bijvoorbeeld in een sportschool). De app moet daarom het volgende ook zonder netwerk ondersteunen.

| Functie | Offline gedrag |
|---|---|
| Training bekijken | Het toegewezen schema van de actieve periode wordt lokaal bewaard en kan worden geraadpleegd. |
| Training registreren | Sets, herhalingen, gewichten en afronding kunnen worden vastgelegd en worden lokaal in een wachtrij bewaard. |
| Voeding en voortgang bekijken | Alleen-lezen met de laatst gesynchroniseerde gegevens; de weergave toont de datum van de laatste synchronisatie. |
| Voedingsdagboek en water invullen | Kan offline worden vastgelegd en wordt later verzonden (aanname; zie hoofdstuk 11). |
| Voorkeuren indienen, bericht sturen, metingen en foto's toevoegen | Alleen wanneer online, tenzij anders besloten (open punt voor P6; chat is bovendien pas P7). |

Wat precies offline beschikbaar is en hoe lang gegevens lokaal blijven, wordt in P6 vastgelegd; bovenstaande tabel is de minimale verwachting uit het acceptatiecriterium "registraties blijven behouden bij synchronisatie".

Lokale opslag bevat gezondheidsgegevens en wordt zo beperkt mogelijk gehouden; gegevens worden bij uitloggen en tenant ontkoppelen gewist. Versleuteling van lokale opslag en bescherming van tokens (beveiligde opslag van het besturingssysteem) volgen [SECURITY_PRIVACY.md](SECURITY_PRIVACY.md).

### 6.2 Idempotente inzending van trainingsregistraties

Een trainingsregistratie (`workout_sessions` met bijbehorende `workout_set_logs`) mag nooit dubbel in het systeem terechtkomen, ook niet bij een afgebroken verbinding, herhaald verzenden of een herstart van de app.

Het mechanisme:

1. De app genereert bij het starten van een training een unieke, door de client bepaalde sleutel (bijvoorbeeld een UUID) voor de sessie en voor elke setregistratie. Deze sleutel wordt lokaal bewaard met de registratie.
2. De app verzendt elke registratie met die sleutel (als idempotentiesleutel in het verzoek, volgens de API-afspraak "idempotency voor financiële en synchronisatieacties").
3. De server dwingt uniekheid van de sleutel af binnen de tenant. Een tweede verzoek met dezelfde sleutel levert dezelfde uitkomst op als het eerste en maakt geen tweede registratie.
4. Pas na bevestiging door de server markeert de app de registratie als gesynchroniseerd. Bij ontbrekende bevestiging blijft de registratie in de wachtrij en wordt opnieuw verzonden met dezelfde sleutel.
5. Een lokale registratie wordt nooit overschreven door een serverantwoord; bij conflict (bijvoorbeeld een schema dat intussen is gewijzigd) behoudt de registratie de verwijzing naar de schemaversie waarop ze is gebaseerd.

De exacte kolomnamen en constraints voor de idempotentiesleutel horen in [DATABASE_DESIGN.md](DATABASE_DESIGN.md); de API-conventie in [SAAS_ARCHITECTURE.md](SAAS_ARCHITECTURE.md). Dit document legt het gedragscontract vast.

Acceptatiecriteria:

| Code | Criterium |
|---|---|
| MO-09 | Een training die offline is geregistreerd, wordt na herstel van de verbinding verzonden en staat daarna precies één keer op de server. |
| MO-10 | Het meermaals verzenden van dezelfde registratie (zelfde sleutel), ook na een afgebroken verzoek of een herstart van de app, leidt tot één registratie. |
| MO-11 | Een lokale registratie gaat niet verloren door synchronisatie, door het uitrollen van een nieuwe schemaversie of door een serverfout; de wachtrij blijft behouden totdat de server bevestigt. |
| MO-12 | Als de tenant of sessie intussen is geblokkeerd, wordt de registratie niet stilzwijgend verwijderd; de gebruiker krijgt een duidelijke melding (het exacte gedrag wordt in P6 vastgelegd). |
| MO-13 | Het wijzigen van het schema door de trainer na de oorspronkelijke toewijzing verandert een lokaal opgeslagen, nog niet gesynchroniseerde registratie niet. |

Deze criteria sluiten aan op TR-05 en TR-06 in FUNCTIONAL_DESIGN.md en op de verplichte acceptatietests voor training.

## 7. Pushmeldingen (na kern-MVP)

Chat en pushmeldingen zijn na kern-MVP (fase P7). De app bereidt zich in P6 niet voor op meldingen, behalve waar dit later niet tot herbouw leidt.

| Aspect | Besluit of voorstel |
|---|---|
| Fase en status | P7, na kern-MVP. |
| Domeinmodule | Notifications (backend), met `notification_preferences`, `notification_templates` en `notification_deliveries`. |
| Meldingstypen | Nieuw bericht, afspraakherinnering, nieuw schema, goedkeuring of afwijzing van een voorkeur, nieuwe factuur. Definitieve lijst bij P7. |
| Instellingen | De klant stelt meldingsvoorkeuren in per type; welke meldingen niet uitschakelbaar zijn, is open. |
| Inhoud | Pushberichten bevatten geen gezondheidsgegevens of bedragen; ze tonen een neutrale tekst en de inhoud wordt in de app opgehaald. Dit is een voorstel dat bij [SECURITY_PRIVACY.md](SECURITY_PRIVACY.md) hoort. |
| Tenantscope | Een melding wordt alleen verstuurd naar apparaten van het account binnen de tenant; bij uitloggen of tenant ontkoppelen wordt het apparaattoken van het account losgekoppeld. |
| Pushdiensten | APNs (iOS) en FCM (Android); of een tussenlaag wordt gebruikt, hangt samen met de keuze in hoofdstuk 9. Uitgaand verkeer naar pushdiensten moet door de netwerkpolicies worden toegestaan (zie [INFRASTRUCTURE.md](INFRASTRUCTURE.md)). |
| Bezorging | Bezorging wordt vastgelegd (`notification_deliveries`); mislukte bezorging wordt via de achtergrondtaken (BullMQ) opnieuw geprobeerd. |

Acceptatiecriteria (P7):

| Code | Criterium |
|---|---|
| MO-14 | Een melding wordt alleen afgeleverd bij apparaten van het account van de ontvanger en volgt de meldingsvoorkeuren. |
| MO-15 | Na uitloggen of tenant ontkoppelen ontvangt het apparaat geen meldingen meer voor dat account. |
| MO-16 | Een pushmelding bevat geen gezondheidsgegevens. |

## 8. Store-publicatie (open punt)

Voor publicatie in de Apple App Store en Google Play zijn ontwikkelaarsaccounts nodig. Het productfundament noemt "iOS/Android publicatieaccounts" als punt dat voor P6 geregeld moet worden. Er is nog geen besluit genomen.

| Onderwerp | Status |
|---|---|
| Ontwikkelaarsaccounts (Apple, Google) | Open; regelen voor P6. De houder (platformeigenaar) en het organisatietype zijn nog te bepalen. |
| Appnaam en bundle-identifier | Afhankelijk van de definitieve productnaam en het domein (beide open). Werknaam: LivCoach. |
| Review en beleid | Er moet worden beoordeeld welke store-richtlijnen gelden voor de verwerking van gezondheidsgegevens, accountverwijdering vanuit de app en tenantkeuze zonder zelfregistratie. Een app waarin alleen mensen met een uitnodiging kunnen inloggen, vraagt om een testaccount en uitleg voor de reviewers. |
| Privacyverklaring en gegevensverklaringen | Nodig voor beide stores; afgeleid van [SECURITY_PRIVACY.md](SECURITY_PRIVACY.md). |
| Distributie tijdens ontwikkeling | Interne testdistributie (TestFlight, interne testtracks) is gewenst vanaf P6; vereist dezelfde accounts. |
| Release-proces | Niet vastgelegd in P0; hoort bij de CI/CD-uitwerking in P6. |

## 9. Beslissing voor P6: Expo of bare React Native (open)

Het productfundament legt React Native vast als technologie, niet de ontwikkelwijze. De keuze tussen Expo en bare React Native is een open beslissing voor P6 en wordt hier niet genomen. Onderstaande afweging en aanbeveling zijn bedoeld om de beslissing in [DECISIONS.md](DECISIONS.md) voor te bereiden. De eisen uit het ontwerp zijn: offline opslag en wachtrij, deeplinks voor uitnodigingen, beveiligde tokenopslag, push (P7), camera en fotokeuze (voortgangsfoto's, P5/P6), gedeelde code in een pnpm-monorepo.

| Criterium | Expo (met development builds en config plugins) | Bare React Native |
|---|---|---|
| Opzet en tooling | Meer voorgeconfigureerd; minder handmatig werk aan native projecten. | Volledige controle over de native projecten; meer handmatig onderhoud. |
| Native modules | Gangbare modules (camera, beveiligde opslag, push, deeplinks, bestandssysteem) worden ondersteund; eigen native code kan via config plugins en development builds. | Elke native module en eigen code kan rechtstreeks worden toegevoegd. |
| Upgrades van React Native | Lopen via vaste SDK-versies; upgradepad is begeleid. | Eigen verantwoordelijkheid per upgrade. |
| Build en distributie | Cloudbuilds van de leverancier zijn optioneel; lokale builds en eigen CI (GitHub Actions) zijn mogelijk. Dit moet worden gecontroleerd in verband met de voorkeur voor self-hosted en GitOps. | Eigen build-pijplijn in CI (Xcode en Gradle). |
| Updates over de lucht | Beschikbaar; vraagt wel een eigen of externe updateserver en beleid, en is voor financieel of gezondheidsgerelateerde logica nadrukkelijk beperkt (de app bevat geen businesslogica). | Alleen met extra tooling. |
| Monorepo met pnpm | Werkbaar, vraagt aandacht voor de resolutie van pakketten. | Werkbaar, vergelijkbaar werk. |
| Afhankelijkheid van een externe dienst | Kernfuncties zijn niet afhankelijk van een externe dienst; optionele diensten (cloudbuild, pushtussenlaag) moeten worden vermeden of bewust gekozen, gezien het uitgangspunt van onafhankelijkheid. | Geen. |
| Terugstap | Een Expo-project kan via prebuild een native project genereren; de stap naar bare is beperkt. | Niet van toepassing. |
| Teamervaring en tempo | Sneller een werkende app en eenvoudigere updates. | Meer inspanning vooraf. |

**Aanbeveling (geen beslissing):** start met Expo op basis van development builds en config plugins (geen Expo Go), zonder afhankelijkheid van betaalde cloudservices van de leverancier, met builds in de eigen CI. Reden: de vereiste native functies vallen binnen wat gangbare modules ondersteunen, de ontwikkelsnelheid voor één klantenapp is hoger en de weg naar bare blijft open. Voorwaarde: in de eerste weken van P6 een technische spike die bewijst dat (1) offline wachtrij met lokale database, (2) universele links en app links, (3) beveiligde tokenopslag, (4) pushmeldingen zonder tussendienst (APNs/FCM) en (5) builds via GitHub Actions werken. Slaagt de spike niet, dan geldt bare React Native als terugval. De beslissing wordt na de spike vastgelegd in [DECISIONS.md](DECISIONS.md).

## 10. Technische afstemming

| Onderwerp | Verwijzing |
|---|---|
| API-conventies, idempotentie, foutformaat | [SAAS_ARCHITECTURE.md](SAAS_ARCHITECTURE.md) |
| Authenticatie, sessies, uitnodigingstokens | [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md) |
| Tabellen voor sessies, registraties, branding | [DATABASE_DESIGN.md](DATABASE_DESIGN.md) |
| Beveiliging van lokale opslag en tokens | [SECURITY_PRIVACY.md](SECURITY_PRIVACY.md) |
| Design tokens en tenantbranding | [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) |
| Fasering | [ROADMAP.md](ROADMAP.md) |

## 11. Open punten

| Nr. | Onderwerp | Toelichting en gehanteerde aanname |
|---|---|---|
| 1 | Expo versus bare React Native | Open beslissing voor P6; aanbeveling in hoofdstuk 9. |
| 2 | Contract voor tenantkeuze | Uitgewerkt als voorstel D-060 in [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md) §3: apart veld `login_code`, rate limiting op het opzoeken. Nog vast te stellen in P1: geldigheidsduur van uitnodigingstokens. |
| 3 | Meerdere tenants op één toestel | Aanname: één tenant per installatie; wisselen via "tenant ontkoppelen". |
| 4 | Niet-geauthenticeerd brandingverzoek | Welke gegevens, welk endpoint, welke beperking tegen misbruik. |
| 5 | Gedrag bij uitgeschakelde modules | Tab verbergen of herschikken. Aanname: onderdeel niet tonen en API blokkeert. |
| 6 | Berichten-tab voor P7 | Lege-staatscherm (voorstel) of tab verbergen. |
| 7 | Reikwijdte van offline gebruik | Welke functies offline schrijven mogen (dagboek, water, voorkeuren, metingen). |
| 8 | Afspraken-scherm | Fase (aanname P7) en alleen-lezen. |
| 9 | Store-publicatie | Accounts, appnaam, bundle-id, domein voor deeplinks, storebeleid voor gezondheidsgegevens. |
| 10 | Pushdiensten en meldingstypen | Directe APNs/FCM of tussenlaag; lijst van meldingen; welke niet uitschakelbaar zijn (P7). |
| 11 | Tegenstrijdigheid in de bron | De tab Berichten is vast in de navigatie, maar chat is na kern-MVP; de app bevat bij oplevering van P6 dus een tab zonder werkende functie. |
