# Designsysteem LivCoach

Dit document legt vast hoe LivCoach een centraal platformmerk combineert met tenantbranding (logo, kleuren en afbeeldingen per onderneming). Het beschrijft de tokenstructuur, wat een tenant wel en niet mag aanpassen, de contrast- en toegankelijkheidseisen bij tenantkleuren en hoe web en de native apps dezelfde tokenbron delen via `packages/design-system` (`@livcoach/design-system`). Het document bevat bewust geen concrete merkkleuren, logo's of lettertypen: het platformmerk is nog niet ontworpen en LivCoach is slechts de werknaam. Het legt de structuur en de regels vast waarbinnen dat ontwerp later wordt ingevuld. Toepassing in de app staat in [MOBILE_APP.md](MOBILE_APP.md); de instelschermen in [FUNCTIONAL_DESIGN.md](FUNCTIONAL_DESIGN.md), 4.10.

## 1. Uitgangspunten

| Uitgangspunt | Toelichting |
|---|---|
| Eén centraal platformmerk | Het product heeft één merkidentiteit (werknaam LivCoach, voorlopig). Platformonderdelen (Control Plane, appnaam en -icoon in de stores, e-mails van het platform) tonen dat merk. |
| Tenantbranding binnen het platformmerk | Elke onderneming heeft een eigen logo, kleuren en afbeeldingen in Trainer Web en in de gedeelde klantenapp. Dit is een MVP-eis. |
| Tokens, geen vaste waarden | Componenten verwijzen naar design tokens en nooit naar vaste kleuren, zodat een tenantthema zonder codewijziging werkt. |
| Eén bron voor web en apps | De tokens in `packages/design-system` zijn de bron. Daaruit worden CSS en TypeScript gegenereerd voor web (Next.js) en Swift en Kotlin voor de native iOS- en Android-app (D-080). |
| Toegankelijkheid gaat voor merk | Een tenantkeuze mag de leesbaarheid niet schaden; het systeem corrigeert of weigert in plaats van een onleesbare combinatie toe te staan. |
| Geen aparte branded apps | Aparte apps per onderneming zijn uitgesloten; branding vindt plaats binnen één gedeelde app. |
| Geen websitebuilder | Branding beperkt zich tot de applicaties; er is geen publieke website of paginabouwer per onderneming. |

## 2. Merklagen

| Laag | Eigenaar | Geldt voor | Aanpasbaar door |
|---|---|---|---|
| Platformmerk | Platformeigenaar | Control Plane, appnaam, app-icoon, startscherm, tenantkeuzescherm, platform-e-mails, foutpagina's zonder tenantcontext | Alleen de platformeigenaar (codewijziging of platforminstelling) |
| Tenantbranding | Onderneming | Trainer Web van de onderneming, login- en hoofdschermen van de klantenapp na tenantkeuze, door de onderneming verzonden e-mails en documenten (waar van toepassing) | Beheerder van de onderneming, binnen de grenzen in hoofdstuk 5 |
| Vaste systeemlaag | Platform | Statuskleuren, typografie, spacing, vorm, bewegingen, iconografie | Niet aanpasbaar door een tenant |

Het platformmerk is voorlopig. De definitieve productnaam en het domein zijn open (zie [DECISIONS.md](DECISIONS.md)); tokens en structuur hangen niet van de naam af.

## 3. Tokenstructuur

Tokens zijn opgebouwd in drie lagen. Alleen de bovenste laag verwijst naar de tenant.

### 3.1 Lagen

| Laag | Doel | Voorbeeld van naamgeving (structuur, geen waarden) | Wijzigbaar per tenant |
|---|---|---|---|
| 1. Primitieven (core) | Ruwe waarden: kleurschalen, typografische schalen, spacingschaal, radii, schaduwen, tijden | `color.neutral.100`, `space.4`, `radius.md`, `font.size.body` | Nee (platform) |
| 2. Semantisch | Betekenis in de interface: achtergrond, tekst, rand, actie, status | `color.surface.default`, `color.text.primary`, `color.action.primary`, `color.action.on-primary`, `color.status.error` | Alleen de actie- en accenttokens, via afleiding uit tenantinvoer |
| 3. Component | Gebruik in een component | `button.primary.background`, `tab.active.indicator`, `header.logo.height` | Nee; verwijst naar laag 2 |

Componenten lezen uitsluitend laag 3 en laag 2. Laag 1 is niet rechtstreeks in componenten beschikbaar.

### 3.2 Tenantinvoer en afgeleide tokens

De tenant levert een beperkte invoer. Alle verdere tokens worden door het systeem afgeleid, niet door de tenant ingesteld. De tenant kiest alleen een primaire kleur (D-119). Kleuren worden ingesteld vanaf P1, het logo vanaf P2 samen met de Files-module (D-116).

| Tenantinvoer | Afgeleide tokens |
|---|---|
| Primaire kleur | `color.action.primary` en toestanden (hover, pressed, disabled, focus), `color.action.on-primary` (tekst of icoon op de primaire kleur, automatisch zwart of wit gekozen op basis van contrast), een tekstvariant `color.brand.text` voor links en accenttekst op neutrale achtergronden (zo nodig donkerder of lichter gemaakt), een achtergrondtint `color.brand.subtle` |
| Logo | `brand.logo.light` en `brand.logo.dark` (varianten voor lichte en donkere achtergrond), `brand.logo.mark` (compacte variant) indien aangeleverd |
| Afbeeldingen | `brand.image.login-hero`, `brand.image.home-banner` (plaatsen, zie hoofdstuk 5) |

De afleidingsregels (kleurschalen, toestanden, contrastkeuze) staan in `packages/design-system`; voor web en backend draait de afleiding als gedeelde functie. Hoe de native apps identiek resultaat krijgen, is een open punt voor P6 (open punt 11). De backend valideert de tenantinvoer opnieuw met dezelfde regels (zie hoofdstuk 6); de afleiding in de frontend is alleen weergave. Dit sluit aan op de regel dat de backend bepaalt wat is toegestaan.

### 3.3 Themakeuze en levering

| Onderwerp | Regel |
|---|---|
| Bron | Tokens zijn gedefinieerd in een platformneutraal formaat (bijvoorbeeld JSON) in `packages/design-system`. Het exacte formaat en de bouwtool zijn een implementatiekeuze voor de eerste implementatiefase. |
| Web | Tokens worden gegenereerd naar CSS custom properties en een TypeScript-object; het tenantthema wordt per verzoek of sessie als variabelenset op het rootelement gezet. |
| Apps | Tokens worden gegenereerd naar Swift (iOS) en Kotlin (Android) en door de native componenten gebruikt (D-080). De generatortool en de uitvoervorm zijn een keuze voor P6. |
| Levering van het tenantthema | De API levert tenantinvoer (kleur, logo-URL's, afbeeldingen); de client leidt tokens af volgens de afleidingsregels (zie 3.2). Logo's en afbeeldingen worden niet openbaar opgeslagen zonder controle: brandingbestanden zijn het enige bestandstype waarvoor een publiek leesbare, niet-raadbare locatie een voorstel is, omdat ze vóór aanmelding nodig zijn; dit hoort in [SECURITY_PRIVACY.md](SECURITY_PRIVACY.md) bevestigd te worden (open punt). |
| Versiebeheer | Een wijziging in branding verhoogt een brandingversie, zodat clients (waaronder de app, zie [MOBILE_APP.md](MOBILE_APP.md)) de cache kunnen vernieuwen. |
| Standaardthema | Een onderneming zonder ingestelde branding gebruikt het platformthema. |

## 4. Gedeeld gebruik: `packages/design-system`

Het pakket `@livcoach/design-system` bevat:

| Onderdeel | Inhoud |
|---|---|
| Tokens | Primitieven en semantische tokens (hoofdstuk 3). |
| Themafuncties | Afleiding van tenantthema uit invoer, contrastberekening, validatie van tenantkleuren. Dezelfde functies worden door de backend gebruikt voor validatie, via `packages/domain` of door import van dit pakket (de plaatsing is een implementatiekeuze). |
| Componenten | Webcomponenten in dit pakket. De apps bouwen hun componenten per platform (SwiftUI/Jetpack Compose-keuze is open voor P6) met dezelfde namen, dezelfde varianten en dezelfde tokens als de webcomponenten; componentcode wordt niet tussen web en apps gedeeld (D-080). |
| Documentatie | Gebruiksrichtlijnen per component (toestanden, varianten, toegankelijkheid). |
| Tests | Contrasttests op afgeleide tokens, visuele regressietests per thema (aanname, uit te werken in de implementatie). |

Het pakket bevat geen bedrijfslogica en geen merk van een specifieke tenant. De afhankelijkheden van de applicaties zijn eenrichtingsverkeer: `apps/web` en `apps/admin` gebruiken het pakket rechtstreeks; `apps/ios` en `apps/android` gebruiken de uit het pakket gegenereerde Swift- en Kotlin-tokens; het pakket kent de apps niet.

## 5. Grenzen van tenantbranding

### 5.1 Wat een tenant mag aanpassen

| Element | Toegestaan | Voorwaarden |
|---|---|---|
| Logo | Ja | Toegestane bestandstypen en maximale grootte; bij voorkeur een vectorformaat of een afbeelding met minimale resolutie; een variant voor donkere achtergrond is optioneel; wordt weergegeven in vaste kaders (zie 5.3). |
| Primaire kleur | Ja | Moet voldoen aan de validatie in hoofdstuk 6; afgeleide kleuren worden door het systeem berekend. |
| Accentkleur | Nee (D-119) | Kan later worden toegevoegd zonder breuk; tot dan wordt elke accentkleur afgeleid van de primaire kleur. |
| Afbeeldingen | Ja, op vaste plaatsen | Beperkt tot gedefinieerde slots (bijvoorbeeld loginscherm, home-banner), met vaste verhoudingen, maximale grootte en inhoudsregels. |
| Weergavenaam van de onderneming | Ja | Als tekstalternatief of naast het logo; lengte beperkt. |

### 5.2 Wat een tenant niet mag aanpassen

| Element | Reden |
|---|---|
| Statuskleuren (fout, waarschuwing, succes, info) | Betekenis moet herkenbaar en toegankelijk blijven. |
| Tekstkleuren op neutrale vlakken en basisachtergronden | Leesbaarheid is gegarandeerd door het platform. |
| Typografie (lettertype, schaal, regelhoogte) | Het platform bepaalt de typografie; tenant-lettertypen zijn niet in scope (aanname). |
| Spacing, radii, schaduwen, bewegingen | Consistente bediening en prestaties. |
| Indeling en navigatie | De vaste tabs in de app (Berichten alleen zodra de communicatiemodule bestaat en aan staat, D-118) en de modulegestuurde navigatie in Trainer Web zijn functioneel bepaald (zie [MOBILE_APP.md](MOBILE_APP.md) en [FUNCTIONAL_DESIGN.md](FUNCTIONAL_DESIGN.md)). |
| Iconografie | Eén iconenset voor het platform. |
| Platformmerk-elementen | Appnaam, app-icoon, startscherm van de store-app, en de verwijzing naar het platformmerk (bijvoorbeeld "mogelijk gemaakt door", indien gewenst; open punt) blijven die van het platform. |
| Teksten van het platform en juridische teksten | Niet aanpasbaar via branding. |
| Aangepaste CSS, scripts, HTML of eigen componenten | Niet toegestaan; branding gebeurt uitsluitend via de gedefinieerde invoer. |
| Dark mode-kleuren los instellen | Afgeleid, niet vrij instelbaar (zie Open punten voor de vraag of dark mode in de MVP bestaat). |

### 5.3 Plaatsing en logo

| Aspect | Regel |
|---|---|
| Kaders | Het logo wordt in vaste kaders getoond (maximale hoogte en breedte) en geschaald met behoud van verhouding; het wordt niet bijgesneden. |
| Achtergronden | Een logo moet leesbaar zijn op de lichte en (indien dark mode wordt ondersteund) donkere achtergrond; zo niet, dan is een alternatieve variant nodig of toont het systeem het logo op een neutrale tegel. |
| Alternatieve tekst | Het logo heeft altijd een tekstalternatief met de naam van de onderneming. |
| Controles bij upload | Bestandstype, grootte, afmetingen en inhoud worden server-side gecontroleerd; scripts in vectorbestanden worden verwijderd of geweigerd. |

### 5.4 Afbeeldingen

| Aspect | Regel |
|---|---|
| Slots | Afbeeldingen mogen alleen in vooraf gedefinieerde slots. Het aantal slots en de afmetingen worden bij de implementatie vastgelegd. |
| Tekst over afbeeldingen | Tekst op een afbeelding krijgt een afgeleide overlay of achtergrond zodat het contrast onafhankelijk van de afbeelding voldoet. |
| Beheer | Opslag in privé object storage met gecontroleerde levering (zie [SECURITY_PRIVACY.md](SECURITY_PRIVACY.md)); verwijdering en vervanging worden in het auditlog vastgelegd. |
| Inhoud | De onderneming is verantwoordelijk voor de rechten op aangeleverde afbeeldingen; gebruiksvoorwaarden regelen dat (buiten de reikwijdte van dit document). |
| Persoonsgegevens | Branding-afbeeldingen zijn geen klantgegevens; voortgangsfoto's van klanten komen daar nooit voor. |

## 6. Contrast en toegankelijkheid

### 6.1 Normen

Het ontwerp volgt WCAG 2.2 niveau AA als minimum voor web en mobiel. Of een formele toegankelijkheidsverklaring nodig is, hangt af van de doelgroep en wetgeving en is een open punt.

| Eis | Drempel |
|---|---|
| Normale tekst tegen de achtergrond | Minimaal 4,5 : 1 |
| Grote tekst (vanaf ongeveer 18,66 px vet of 24 px normaal) | Minimaal 3 : 1 |
| Grafische onderdelen en bedieningselementen (randen van invoervelden, iconen met betekenis, focusindicator) | Minimaal 3 : 1 tegen aangrenzende kleuren |
| Focusindicator | Altijd zichtbaar en voldoet aan het contrast van grafische onderdelen; niet afhankelijk van de tenantkleur zonder controle |
| Kleur is niet de enige informatiedrager | Status en selectie hebben ook een tekst-, vorm- of iconenaanduiding |

### 6.2 Regels voor tenantkleuren

1. **Validatie bij invoer.** Bij het instellen van de primaire kleur berekent de backend de contrastverhoudingen van de afgeleide combinaties: de primaire kleur als achtergrond met de afgeleide `on-primary`-tekstkleur (minimaal 4,5 : 1) en de primaire kleur als vlak of rand op de neutrale achtergrond (minimaal 3 : 1).
2. **Automatische afleiding.** De tekstkleur op de primaire kleur wordt automatisch gekozen (wit of zwart, welke het beste contrast geeft) en niet door de tenant. Als geen van beide 4,5 : 1 haalt, wordt de kleur geweigerd.
3. **Tekst in merkkleur.** Wanneer de primaire kleur als tekst of link op een neutrale achtergrond wordt gebruikt en 4,5 : 1 niet haalt, gebruikt het systeem de afgeleide tekstvariant (`color.brand.text`), die in tint wordt aangepast tot de drempel is gehaald. De tenantkleur zelf blijft voor vlakken behouden.
4. **Weigeren of corrigeren.** De beheerder krijgt bij een ontoereikende kleur een duidelijke melding met het berekende contrast. Het systeem biedt een dichtstbijzijnde toegestane kleur aan; automatisch corrigeren zonder bevestiging gebeurt niet. De waarde wordt niet opgeslagen zolang ze niet voldoet.
5. **Voorbeeldweergave.** De instellingenpagina toont een voorbeeld van knoppen, tekst en navigatie met de afgeleide kleuren voordat de wijziging wordt opgeslagen.
6. **Dark mode.** Als dark mode wordt ondersteund, worden dezelfde regels toegepast op de donkere afleiding; de tenant stelt geen aparte donkere kleur in. Of dark mode in de MVP bestaat, is een open punt.
7. **Hoog contrast en vergrote tekst.** De afgeleide tokens moeten bruikbaar blijven bij vergrote tekst en bij de systeeminstelling voor verminderde beweging en hoog contrast; de implementatie volgt de platformvoorzieningen van iOS, Android en browsers.
8. **Controle bij elke wijziging.** De validatie draait bij elke wijziging van branding, niet alleen bij de eerste keer, en in geautomatiseerde tests op een set representatieve kleuren (licht, donker, verzadigd, laag contrast).

### 6.3 Aanvullende toegankelijkheidseisen

| Onderwerp | Eis |
|---|---|
| Aanraakdoelen | Interactieve elementen in de app voldoen aan de minimale afmetingen van het platform (bijvoorbeeld 44 x 44 pt op iOS, 48 x 48 dp op Android). |
| Tekstgrootte | Tekst schaalt mee met de systeeminstellingen zonder verlies van inhoud of functie. |
| Schermlezers | Alle bedieningselementen en afbeeldingen met betekenis hebben toegankelijke namen en rollen; tabs en navigatie zijn bruikbaar met VoiceOver, TalkBack en toetsenbord (web). |
| Beweging | Animaties respecteren de instelling voor verminderde beweging. |
| Formulieren | Labels, foutmeldingen en validatie zijn gekoppeld aan velden en niet alleen kleurgebaseerd. |
| Taal | De interface is Nederlands; het taalattribuut is ingesteld. Meertaligheid is niet vastgelegd (open punt). |

## 7. Acceptatiecriteria

| Code | Criterium |
|---|---|
| DS-01 | Twee ondernemingen met verschillende logo's en primaire kleuren tonen elk de eigen huisstijl in Trainer Web en in de app, zonder codewijziging en zonder dat de ene de huisstijl van de andere ziet. |
| DS-02 | Componenten bevatten geen vaste kleurwaarden; alle kleuren komen uit tokens (te controleren met lint of statische analyse). |
| DS-03 | Het instellen van een primaire kleur zonder voldoende contrast (4,5 : 1 voor tekst op de primaire kleur, 3 : 1 voor vlakken) wordt door de API geweigerd met een duidelijke melding; de frontend-controle is slechts een aanvulling. |
| DS-04 | De afgeleide tekstkleur op de primaire kleur en de tekstvariant voor links voldoen voor een testset van kleuren (licht, donker, verzadigd, grijs) aan de contrasteisen. |
| DS-05 | Een tenant kan statuskleuren, typografie en de indeling niet wijzigen; pogingen via de API worden geweigerd. |
| DS-06 | Een geüpload logo dat niet voldoet aan type, grootte of inhoudsregels wordt geweigerd; scripts in vectorbestanden worden niet uitgevoerd. |
| DS-07 | Web, iOS en Android leiden uit dezelfde tenantinvoer dezelfde tokens af (testbaar via een gedeelde testset in `packages/design-system` die voor alle drie de platformen wordt uitgevoerd). |
| DS-08 | De focusindicator is op elk tenantthema zichtbaar met minimaal 3 : 1 contrast. |
| DS-09 | Een onderneming zonder ingestelde branding gebruikt het platformthema. |
| DS-10 | Een wijziging van branding verandert de brandingversie, waarna de app de nieuwe huisstijl ophaalt. |

## 8. Verantwoordelijkheden

| Onderdeel | Eigenaar |
|---|---|
| Platformmerk (naam, logo, kleuren, typografie) | Opdrachtgever; ontwerp volgt later |
| Tokenstructuur en themafuncties | `packages/design-system` |
| Validatie van tenantinvoer | Backend (met gedeelde functie) |
| Instelschermen voor branding | Trainer Web, module Instellingen (P1) |
| Toepassing in de klantenapp | Native apps iOS en Android (P6) |

## 9. Open punten

| Nr. | Onderwerp | Toelichting en aanname |
|---|---|---|
| 1 | Platformmerk | Het merk (naam, logo, kleuren, typografie) bestaat nog niet; hier is niets verzonnen. LivCoach is een werknaam. De definitieve naam en het domein zijn open. |
| 2 | Aanvullende tenantkleuren | Besloten (D-119): alleen een primaire kleur. |
| 3 | Dark mode in de MVP | Niet vastgelegd; hoofdstuk 6 is zo opgezet dat het later kan worden toegevoegd. |
| 4 | Afbeeldingsslots | Aantal, plaats en afmetingen worden bij de implementatie vastgesteld. |
| 5 | Publieke levering van brandingbestanden | Besloten (D-133, P2.1): geen publieke bucket; het logo wordt geleverd via een publiek API-endpoint met een niet-raadbare, onveranderlijke URL (bestand-id), alleen voor het huidige beschikbare logo. Zie §11. |
| 6 | Toegankelijkheidsverklaring | Formele verplichting en niveau (WCAG 2.2 AA is hier als minimum aangenomen) niet bevestigd. |
| 7 | Verwijzing naar het platformmerk op tenantschermen | Of een discrete platformverwijzing wordt getoond ("mogelijk gemaakt door") is niet beslist. |
| 8 | Tokenformaat en tooling | Implementatiekeuze voor de eerste implementatiefase, binnen de regels van dit document. De generatortools voor Swift en Kotlin zijn een keuze voor P6 (D-080). |
| 9 | Meertaligheid | Niet vastgelegd; aanname Nederlands. |
| 10 | Branding van tenant-e-mails en facturen-PDF's | Of het tenantlogo en de kleuren daarin worden toegepast, hoort bij [FINANCE_ARCHITECTURE.md](FINANCE_ARCHITECTURE.md) en de communicatiemodule. |
| 11 | Afleiding van tenanttokens in de native apps | Besloten (D-126): de API levert de afgeleide tokens; de apps rekenen niets af. |

## 10. Zoals gebouwd (P1.4): afleiding van tenanttokens

`packages/design-system` (`@livcoach/design-system`) bevat de afleiding als pure, deterministische functie `deriveTenantTokens(#RRGGBB)`; de API (`apps/api/src/common/branding.ts`) is de enige die haar aanroept en levert de uitkomst (D-126). Er is nog geen platformmerk: voor het contrast geldt `#ffffff` als neutraal oppervlak (rekenreferentie, geen merkkeuze) en de Control Plane gebruikt tijdelijke neutrale kleuren (`apps/admin/src/app/globals.css`).

### 10.1 Tokens

| Token | Afleiding |
|---|---|
| `color.action.primary` | de primaire kleur, genormaliseerd naar `#rrggbb` |
| `color.action.on-primary` | wit of zwart, wat het meeste contrast geeft; voor elke kleur minimaal 4,58 : 1 |
| `color.action.primary.hover` / `.pressed` | 12 % resp. 24 % gemengd richting zwart (bij witte tekst) of wit (bij zwarte tekst): het contrast met `on-primary` neemt niet af. Voor bijna zwart (luminantie < 0,01) gaat de menging naar wit, anders zou er geen verschil zijn |
| `color.action.primary.disabled` | 60 % primair in wit |
| `color.action.on-primary.disabled` | wit of zwart, wat het meeste contrast geeft op `disabled` (uitgeschakeld is uitgezonderd van de contrasteis) |
| `color.brand.subtle` | 8 % primair in wit |
| `color.brand.text` | de primaire kleur, in stappen van 1 % richting zwart gemengd tot minimaal 4,5 : 1 tegen het oppervlak én tegen `brand.subtle` |
| `color.action.focus` | gelijk aan `brand.text`: minimaal 4,5 : 1, ruim boven de 3 : 1 voor de focusindicator (DS-08) |

Alle menging is op hele kanaalwaarden afgerond, zodat Swift en Kotlin later hetzelfde resultaat kunnen reproduceren; de testset in `tenant-tokens.test.ts` bevat een vaste referentieuitvoer voor DS-07. De afleidingsversie (`DERIVATION_VERSION`) staat in de API-respons.

### 10.2 Validatie (§6.2)

- Formaat `#RRGGBB` (anders 400 bij de DTO, `invalid_color` bij de afleiding).
- De primaire kleur moet als vlak of rand minimaal 3 : 1 halen tegen het oppervlak. Anders **422 `color_contrast_insufficient`** met in `details` het berekende `contrast`, de eis (`required`) en de dichtstbijzijnde toegestane kleur (`suggestion`: zelfde tint, donkerder, 1 %-stappen); er wordt niets opgeslagen of automatisch gecorrigeerd. Geldt bij onderneming aanmaken en bij kleur wijzigen.
- Een onleesbare `on-primary` komt niet voor: wit of zwart haalt altijd 4,5 : 1. De weigeringsregel uit §6.2 punt 2 is daarmee praktisch leeg maar blijft in de code als vangnet.
- Een opgeslagen kleur die de huidige regels niet meer haalt (bijvoorbeeld van vóór de validatie) wordt niet geleverd: de API geeft `branding: null` en de client gebruikt het platformthema (DS-09).

### 10.3 Levering en caching

`branding` = `{ primaryColor, version, derivationVersion, tokens }`. `version` is een hash (SHA-256, 16 hex-tekens) over de afleidingsversie en alle tokens; hij verandert bij een andere kleur of nieuwe regels (DS-10). Te vinden in: `POST /auth/tenant-lookup`, `GET /auth/invitations/:token`, `GET /tenant/branding` (met ETag en `304`) en het tenantdetail van de Control Plane. De primaire kleur wijzigen kan alleen via `PUT /platform/tenants/:id/branding`; er is geen schrijfroute voor tenants (DS-05). Er is geen migratie nodig: de versie is afgeleid, `tenant_branding` bleef ongewijzigd.

### 10.4 Voorbeeld in de Control Plane

De instelpagina toont het voorbeeld (knoppen in alle toestanden, link- en tekstvoorbeeld, focusring, tokentabel, contrastwaarden) op basis van `POST /platform/branding/preview`: de frontend rekent niets zelf uit (regel 5). Bij een onvoldoende kleur toont het de melding met contrast en een knop om de voorgestelde kleur over te nemen.

## 11. Zoals gebouwd (P2.1): logo

**Eisen.** PNG, JPEG of WebP; maximaal 512 KiB; langste zijde 256 tot 4096 pixels en kortste zijde minstens 16. **SVG is uitgesloten** (D-133): een vectorbestand kan scripts bevatten en saneren is een eigen aanvalsoppervlak; DS-06 is zo ook voor vectorbestanden afgedekt, omdat ze simpelweg worden geweigerd. Een variant voor donkere achtergrond en een compacte variant (`brand.logo.dark`, `brand.logo.mark`) volgen later; nu is er een logo. Het type wordt aan de inhoud (magic bytes) vastgesteld, niet aan de extensie of het opgegeven type, en elk bestand wordt op virussen gescand voordat het beschikbaar komt ([SECURITY_PRIVACY.md](SECURITY_PRIVACY.md) §4.1).

**Instellen.** Alleen de platformbeheerder, in de Control Plane (detailpagina van de onderneming, sectie Logo: uploaden, vervangen, verwijderen, met voorbeeld). De browser uploadt rechtstreeks naar de opslag met een ondertekende URL, de UI wacht op de controle en koppelt het logo pas als het bestand `available` is. Een geweigerd bestand toont een Nederlandse reden. Er is geen schrijfroute voor tenants (DS-05).

**Levering.** `GET /api/v1/public/tenants/:tenantId/logo/:fileId`, zonder aanmelding, met rate limiting per IP (standaard 600 per 15 minuten). De API levert alleen als dat bestand het huidige beschikbare logo van die onderneming is (`lookup_tenant_logo`); een vervangen, verwijderd, geweigerd of vreemd bestand geeft `404`. Antwoordheaders: `ETag` (SHA-256), `304` bij `If-None-Match`, `Cache-Control: public, max-age=86400`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`, `Cross-Origin-Resource-Policy: cross-origin`. Omdat het bestand-id in de URL staat en bij vervangen verandert, is de URL onveranderlijk en veilig te cachen. Het veld `logoUrl` (relatief pad, of `null`) staat in `POST /auth/tenant-lookup` en `GET /auth/invitations/:token` (vóór aanmelding), in `GET /tenant/branding` (na aanmelding) en in het tenantdetail van de Control Plane. De Control Plane proxyt `/api/v1/public/` naar de API.

## 12. Zoals gebouwd (P2.4): tenantbranding in Trainer Web

De API levert de tokens (D-126); `apps/web` zet ze één-op-één om naar CSS-variabelen (`--c-action`, `--c-on-action`, `--c-action-hover`, `--c-action-pressed`, `--c-action-disabled`, `--c-subtle`, `--c-brand-text`, `--c-focus`) en rekent zelf geen kleuren uit. Alleen `#rrggbb` wordt geaccepteerd. Het logo komt alleen via `/api/v1/public/tenants/...`. Contrast (D-130) wordt niet in de frontend gecorrigeerd.
