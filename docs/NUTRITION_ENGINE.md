# Voedingsengine LivCoach

Dit document beschrijft het ontwerp van de voedingsengine van LivCoach (werknaam): de drie datalagen van de hybride voedingsdatabase, de berekening van voedingswaarden, de controle en goedkeuring van maaltijdalternatieven, het versiebeheer dat historische voedingsschema's beschermt, de goedkeuringsstroom voor voedingsvoorkeuren van klanten, de toetsingscriteria voor de externe databron en de acceptatietests voor voeding. Het is de bron van waarheid voor de module Nutrition vanaf P4. Het document beschrijft geen implementatie. De fysieke tabelontwerpen staan in [DATABASE_DESIGN.md](DATABASE_DESIGN.md), de plaats van de module in de backend in [SAAS_ARCHITECTURE.md](SAAS_ARCHITECTURE.md), de fasering in [ROADMAP.md](ROADMAP.md) en vastgestelde en open beslissingen in [DECISIONS.md](DECISIONS.md).

Conventie: wat uit het productfundament (`docs/bron/PRODUCTFUNDAMENT.md`, hoofdstuk 4.4 en 7.1) of het goedgekeurde P0-plan komt, is vastgesteld. Wat als **voorstel** is aangeduid, is een ontwerpvoorstel dat nog moet worden vastgelegd in [DECISIONS.md](DECISIONS.md). Alle getallen in de voorbeelden en testgevallen zijn fictieve rekenwaarden en geen echte voedingsdata. Tabelnamen en code zijn Engels, de toelichting Nederlands.

## 1. Uitgangspunten

Vastgesteld in het fundament:

- Alle voedingswaarden worden berekend vanuit ingrediënten en hoeveelheden.
- Een ingrediënt bevat waarden per 100 gram: kilocalorieën, eiwitten, koolhydraten, vetten, vezels, suikers en zout.
- Een recept berekent zijn voedingswaarden uit alle ingrediënten.
- Maaltijdalternatieven worden vergeleken met een doelwaarde via Δ = |A − B| / B × 100, afzonderlijk voor calorieën, eiwitten, koolhydraten, vetten en vezels. De trainer stelt toleranties in en moet een alternatief goedkeuren voordat het voor klanten beschikbaar is.
- Voedingswaarden worden opgeslagen met bron, datum en versie, zodat historische voedingsschema's niet ongemerkt veranderen wanneer een externe productdatabase wordt bijgewerkt.
- De externe voedingsdatabron moet commercieel hergebruik, opslag, afbeeldingen en eventuele barcodegegevens toestaan; licentievoorwaarden worden gecontroleerd voordat een bron wordt overgenomen.
- Ontwikkelregel 7: geen verlies van historische trainings- of voedingsgegevens. Ontwikkelregel 8: geen externe integratie zonder adapter en foutafhandeling.
- Klantvoorkeuren worden eerst door de trainer goedgekeurd; een klant kan een meervoud aan voedingsschema's hebben.

Rekenen is domeinlogica en wordt uitsluitend in de backend (en workers) uitgevoerd. De frontends tonen door de server berekende waarden (ontwikkelregel 5 en 6 analoog). Een rekenfunctie zonder I/O kan in `packages/domain` staan (voorstel, zie [SAAS_ARCHITECTURE.md](SAAS_ARCHITECTURE.md)) en wordt dan met unit-tests volledig getest.

## 2. De drie datalagen

| Laag | Inhoud (fundament 4.4) | Eigenaar en bereik | `tenant_id` |
|---|---|---|---|
| Laag 1 – Eigen centrale database | Goedgekeurde ingrediënten, voedingswaarden, producten en recepten | Platform; voor alle ondernemingen leesbaar | Nee (platformbreed) |
| Laag 2 – Externe databronnen | Geïmporteerde voedingsproducten, bronvermelding, externe identificaties en synchronisatie | Platform; alleen toegankelijk via de importlaag | Nee (platformbreed) |
| Laag 3 – Ondernemingseigen database | Eigen producten, recepten, aanpassingen en goedgekeurde voedingsschema's | Eén onderneming | Ja |

### 2.1 Tabeltoewijzing

De tabellen uit hoofdstuk 4.4 zijn als volgt aan de lagen toegewezen. Waar het fundament dat niet letterlijk bepaalt, is de toewijzing een voorstel en staat dat vermeld.

| Tabel | Laag | Toelichting |
|---|---|---|
| `food_items` | 1 | Centrale voedingsproducten (goedgekeurd) |
| `food_brands` | 1 | Merken |
| `food_categories` | 1 | Productcategorieën |
| `food_nutrients` | 1 | Definitie van voedingsstoffen (kcal, eiwit, koolhydraten, vet, vezels, suikers, zout, eventueel meer) |
| `food_item_nutrients` | 1 | Voedingswaarden per product (per 100 g), met bron, datum en versie |
| `food_ingredients` | 1 | Ingrediënten van een product (voorstel: samenstellingsdeclaratie van een product; zie Open punten) |
| `food_allergens` | 1 | Allergenen |
| `food_sources` | 2 | Externe databronnen |
| `food_source_records` | 2 | Externe productidentificaties en de ruwe, geïmporteerde gegevens met bronvermelding |
| `food_import_jobs` | 2 | Import en synchronisatie (platformbreed, draait als platformjob) |
| `tenant_food_items` | 3 | Eigen producten per onderneming |
| `recipes`, `recipe_ingredients` | 1 en 3 | Zie 2.2: zowel centrale als ondernemingseigen recepten |
| `meals`, `meal_options`, `meal_option_ingredients` | 3 | Maaltijden en alternatieve keuzes binnen een schema |
| `nutrition_plans`, `nutrition_plan_days`, `nutrition_plan_assignments` | 3 | Voedingsschema's, dagen en klanttoewijzingen |
| `nutrition_preferences`, `nutrition_preference_approvals` | 3 | Voedingsvoorkeuren van klanten en de goedkeuringen |
| `food_diary_entries`, `water_intake_entries` | 3 | Dagboek en water: gegevens van een klant binnen een onderneming |

### 2.2 Aandachtspunten bij de lagen

- **Laag 1 en 2 zijn platformbreed** en hebben geen `tenant_id`. Een tenantgebruiker mag ze lezen (laag 1) maar niet schrijven; schrijven doet alleen de platformrol of een platformjob. Laag 2 is niet rechtstreeks bruikbaar in een voedingsschema: een product uit laag 2 wordt eerst beoordeeld en als goedgekeurd product in laag 1 opgenomen, of door een onderneming als eigen product in laag 3 overgenomen (voorstel, zie 6.4). Het exacte RLS- en rechtenmodel voor platformbrede tabellen staat in [DATABASE_DESIGN.md](DATABASE_DESIGN.md).
- **Laag 3 is tenantgebonden** en valt onder RLS. Een onderneming kan een product uit laag 1 niet wijzigen, maar wel een eigen aangepaste variant in `tenant_food_items` maken; de oorsprong blijft herleidbaar (verwijzing naar het laag-1-item en de versie).
- **Recepten** staan in het fundament als één tabel `recipes` en komen zowel in laag 1 ("goedgekeurde ... recepten") als in laag 3 ("eigen ... recepten") voor. Hoe dat in één tabel wordt gemodelleerd (bijvoorbeeld `tenant_id` nullable met strengere RLS, of twee tabellen) is een ontwerpkeuze voor [DATABASE_DESIGN.md](DATABASE_DESIGN.md). Dit document eist alleen dat een centraal recept nooit door een onderneming kan worden gewijzigd en dat een recept van de ene onderneming nooit voor een andere onderneming leesbaar is.
- `food_diary_entries` en `water_intake_entries` zijn gegevens van een klant en vallen onder laag 3 (tenantgebonden), ook al zijn ze geen "database" in de zin van een productcatalogus. Het zijn gezondheidsgegevens (zie [SECURITY_PRIVACY.md](SECURITY_PRIVACY.md)).
- Een ingrediëntregel (`recipe_ingredients`, `meal_option_ingredients`) verwijst naar precies één voedingsbron: een `food_items`-versie (laag 1) of een `tenant_food_items`-versie (laag 3), nooit rechtstreeks naar laag 2.

## 3. Berekening

### 3.1 Voedingsstoffen

Per voedingsproduct worden waarden per 100 gram vastgelegd voor: energie in kilocalorieën (kcal), eiwitten, koolhydraten, vetten, vezels, suikers en zout, alle in gram behalve energie. Dit zijn de zeven stoffen uit het fundament; `food_nutrients` laat uitbreiding met meer stoffen toe zonder schemawijziging in de berekening.

- Energie wordt opgeslagen zoals bron of trainer die levert; ze wordt niet uit de macrostoffen afgeleid. Een afwijking tussen opgegeven energie en energie uit macrostoffen (met algemene omrekenfactoren) is een kwaliteitssignaal bij import, geen rekenregel (voorstel).
- Importmapping: bronnen die kJ of natrium opgeven, worden bij import omgerekend naar kcal respectievelijk zout, met een vastgelegde, geteste omrekenfactor en bronvermelding. De bronwaarde blijft ongewijzigd bewaard in `food_source_records`.
- Waarden zijn nooit negatief. Een ontbrekende waarde is niet gelijk aan nul: een ontbrekende stof wordt als onbekend opgeslagen en in sommen apart gemeld ("onvolledig"), zodat een som niet stilzwijgend te laag is (voorstel).

### 3.2 Hoeveelheden, eenheden en porties

- De rekeneenheid is de gram. Elke hoeveelheid wordt intern in gram vastgelegd.
- Eenheden zoals milliliter, eetlepel, plak of stuk zijn invoereenheden. Elke andere eenheid vereist een omrekenfactor naar gram die bij het voedingsproduct hoort (bijvoorbeeld "1 plak = 35 g" of dichtheid voor milliliters). Zonder bekende omrekenfactor is die eenheid niet toegestaan voor het product (voorstel).
- Een portie is een benoemde hoeveelheid van een product of een deel van een recept: een product heeft een portie als gewicht in gram; een recept heeft een aantal porties waarover het totaal wordt verdeeld.
- Formule voor één ingrediëntregel, met `w` de hoeveelheid in gram en `n100` de waarde per 100 gram:

  waarde = n100 × w / 100

- Voor een vermenigvuldigd aantal porties geldt: gewicht = aantal × portiegewicht in gram.

Voorbeeld met een fictief product: brood met 250 kcal per 100 g en een portie van "1 plak = 35 g". Anderhalve plak is 52,5 g, dus 250 × 52,5 / 100 = 131,25 kcal.

### 3.3 Recept als som van ingrediënten

Een recept is de som van zijn ingrediëntregels. De totale waarde per stof is de som van de waarden van alle regels; het totaalgewicht is de som van de gewichten. Daarna volgen:

- waarde per portie = totaal / aantal porties;
- waarde per 100 g recept = totaal / totaalgewicht × 100.

Een recept waarvan een ingrediënt zelf een recept is (genest) is niet vereist en wordt bij P4 apart beoordeeld; zonder nesting blijft de berekening een eenvoudige som (voorstel). Bereidingsverlies (water- of vetverlies door koken) bestaat niet in het fundament. Zonder opbrengstfactor geldt het gewicht van de rauwe ingrediënten als totaalgewicht. Een optionele opbrengstfactor per recept is een open punt (zie Open punten).

Een maaltijdoptie (`meal_options` met `meal_option_ingredients`) wordt op dezelfde manier berekend als een recept: de som van de regels, eventueel met een verwijzing naar een recept en een hoeveelheid daarvan.

### 3.4 Worked example

Fictieve ingrediënten, waarden per 100 gram:

| Ingrediënt | kcal | Eiwit | Koolhydraten | Vet | Vezels | Suikers | Zout |
|---|---|---|---|---|---|---|---|
| Havermout | 370 | 13,0 | 60,0 | 7,0 | 10,0 | 1,0 | 0,02 |
| Magere kwark | 57 | 10,0 | 4,0 | 0,2 | 0,0 | 4,0 | 0,10 |
| Banaan | 90 | 1,1 | 20,0 | 0,3 | 2,0 | 17,0 | 0,00 |

Recept "Ontbijtbowl", 2 porties: 50 g havermout, 200 g kwark, 100 g banaan (totaalgewicht 350 g).

| Regel | kcal | Eiwit | Koolhydraten | Vet | Vezels | Suikers | Zout |
|---|---|---|---|---|---|---|---|
| 50 g havermout (× 0,5) | 185 | 6,5 | 30,0 | 3,5 | 5,0 | 0,5 | 0,01 |
| 200 g kwark (× 2) | 114 | 20,0 | 8,0 | 0,4 | 0,0 | 8,0 | 0,20 |
| 100 g banaan (× 1) | 90 | 1,1 | 20,0 | 0,3 | 2,0 | 17,0 | 0,00 |
| **Totaal** | **389** | **27,6** | **58,0** | **4,2** | **7,0** | **25,5** | **0,21** |
| Per portie (totaal / 2) | 194,5 | 13,8 | 29,0 | 2,1 | 3,5 | 12,75 | 0,105 |
| Per 100 g recept (totaal / 350 × 100) | 111,142857… | 7,885714… | 16,571428… | 1,2 | 2,0 | 7,285714… | 0,06 |

Weergave per portie met afrondingsregels uit 4: kcal 195 (194,5 rondt halverwege af naar boven), eiwit 13,8 g, koolhydraten 29,0 g, vet 2,1 g.

## 4. Afrondingsregels

1. **Rekenen met volledige precisie, afronden alleen bij weergave.** Tussenresultaten, opgeslagen berekeningen en vergelijkingen (zoals de tolerantiecontrole) gebruiken nooit afgeronde waarden.
2. **Decimale rekenkunde, geen binaire floating point** (voorstel). Waarden worden in PostgreSQL als `NUMERIC` opgeslagen en in code met een decimaal rekentype verwerkt. Reden: grensgevallen van de tolerantiecontrole mogen niet afhangen van floating-pointruis (bijvoorbeeld een Δ die precies 10 hoort te zijn maar 10,000000000000002 wordt).
3. **Afrondingsmethode bij weergave: halverwege naar boven** (round half up; voorstel), zodat 194,5 kcal als 195 wordt getoond. Dit moet in elke weergavelaag en in documenten (PDF) identiek zijn; er is één gedeelde formatteringsfunctie.
4. **Weergaveprecisie** (voorstel, zichtbare standaard; definitief bij P4): energie in hele kcal; eiwit, koolhydraten, vet, vezels en suikers op één decimaal; zout op twee decimalen; hoeveelheden in hele gram of op één decimaal.
5. **Weergegeven waarden zijn niet optelbaar.** Een totaal wordt berekend uit de volledige waarden en vervolgens afgerond. De som van afgeronde regels kan daardoor één eenheid van het afgeronde totaal afwijken. Voorbeeld: twee ingrediënten met elk 0,4 g vet, weergegeven in hele grammen, tonen elk "0" terwijl het totaal 0,8 g is en als "1" wordt getoond. Dat is gewenst gedrag en wordt in de gebruikersinterface niet gecorrigeerd.
6. **Een tolerantiebeslissing gebruikt de onafgeronde Δ.** Δ wordt voor weergave afgerond; de vergelijking met de tolerantie gebeurt vóór afronding.
7. Een opgeslagen berekend resultaat (bijvoorbeeld bij toewijzing, paragraaf 6) bevat de onafgeronde decimale waarde.

## 5. Maaltijdalternatieven

### 5.1 Doel en begrippen

Een maaltijd (`meals`) binnen een voedingsdag heeft een of meer opties (`meal_options`). Een optie kan een alternatief zijn voor een basismaaltijd. Het alternatief is bedoeld als gelijkwaardige keuze: de voedingswaarden blijven binnen door de trainer vastgestelde grenzen van de doelwaarde.

- **B (doelwaarde)**: de voedingswaarde waarmee het alternatief wordt vergeleken. De bron definieert B als "de doelwaarde". Voorstel: B is de berekende waarde van de basismaaltijd van dezelfde `meals`-regel, tenzij de trainer voor die maaltijd expliciet doelwaarden vastlegt. Een opgeslagen doelwaarde is dan onderdeel van het schema en volgt het versiebeheer van paragraaf 6. De velden daarvoor staan niet in hoofdstuk 4.4 en komen in [DATABASE_DESIGN.md](DATABASE_DESIGN.md) (zie Open punten).
- **A**: de berekende waarde van het alternatief, voor dezelfde portiebasis als B.
- Vergeleken wordt op de totalen van de maaltijd zoals die wordt gegeten, niet per 100 gram.

### 5.2 Formule

Voor elke van de vijf te controleren stoffen (calorieën, eiwitten, koolhydraten, vetten, vezels) wordt afzonderlijk berekend:

Δ = |A − B| / B × 100

Het resultaat is een percentage afwijking ten opzichte van de doelwaarde. Het is onafhankelijk van de richting: 5 % meer en 5 % minder geven dezelfde Δ. Suikers en zout vallen niet onder de verplichte controle volgens het fundament; ze kunnen later aan de lijst worden toegevoegd zonder de formule te wijzigen.

Regels:

- Δ wordt berekend op volledige decimale precisie (paragraaf 4).
- Een alternatief voldoet pas als álle vijf de stoffen binnen hun tolerantie vallen. Eén afwijkende stof maakt het alternatief onvoldoende.
- De grens is inclusief: Δ ≤ tolerantie is toegestaan.
- Het resultaat per stof (A, B, Δ, tolerantie, geslaagd of niet) wordt opgeslagen bij de beoordeling, zodat de trainer en het auditspoor kunnen zien waarom een alternatief is goedgekeurd of afgekeurd.

### 5.3 Toleranties

- De trainer stelt de toleranties in als percentage, per stof (voorstel: op ondernemingsniveau als standaard, instelbaar per voedingsschema en per maaltijd).
- Er zijn geen standaardwaarden in het fundament vastgesteld. De opdrachtgever bepaalt ze; de getallen in de voorbeelden van dit document zijn uitsluitend testwaarden.
- Een wijziging van een tolerantie werkt niet terug op goedgekeurde, reeds toegewezen schema's; ze geldt voor toekomstige beoordelingen. Een wijziging wordt in het auditspoor vastgelegd.
- Een tolerantie is een waarde van 0 of hoger. Een tolerantie van 0 betekent dat het alternatief exact gelijk moet zijn.
- Waar de trainer alleen enkele stoffen wil controleren, kan een tolerantie ontbreken; zonder ingestelde tolerantie voor een van de vijf stoffen geldt een stof als niet te toetsen en is goedkeuring niet mogelijk totdat de trainer dat expliciet heeft ingesteld (voorstel; vereist wel besluit, zie Open punten).

### 5.4 Randgeval B = 0

Als de doelwaarde B nul is, is Δ wiskundig niet gedefinieerd (deling door nul). Dat komt voor, bijvoorbeeld bij vezels in een maaltijd zonder plantaardige producten. De engine behandelt dit expliciet en mag nooit een delingsfout, `Infinity` of `NaN` opleveren, en slaat zulke waarden nooit op.

| Situatie | Behandeling (voorstel) |
|---|---|
| A = 0 en B = 0 | Δ = 0. De stof voldoet. |
| B = 0 en A > 0 | Een percentage is niet te bepalen. De stof wordt alleen getoetst aan een absolute tolerantie (in gram, of kcal voor energie) als de trainer die heeft ingesteld; dan geldt A ≤ absolute tolerantie. Zonder absolute tolerantie voldoet de stof niet. |
| B > 0 en A = 0 | Δ = 100 %. Regulier getoetst. |

De beoordeling toont in dit geval "niet van toepassing (doelwaarde 0)" naast de uitkomst, zodat de trainer begrijpt waarom de controle afwijkt. Of een absolute tolerantie als instelling wordt ondersteund, is een open punt; de rij B = 0 en A > 0 zonder absolute tolerantie (afwijzen) is de veilige standaard.

### 5.5 Voorbeeld

Doelwaarde B van een maaltijd (fictief): 400 kcal, 30 g eiwit, 45 g koolhydraten, 10 g vet, 6 g vezels. Toleranties (testwaarden): calorieën 5 %, eiwit 10 %, koolhydraten 10 %, vet 10 %, vezels 15 %.

Alternatief A1: 420 kcal, 27 g eiwit, 48 g koolhydraten, 11 g vet, 5 g vezels.

| Stof | A | B | Δ | Tolerantie | Uitkomst |
|---|---|---|---|---|---|
| Calorieën | 420 | 400 | 20 / 400 × 100 = 5,0 | 5 | voldoet (grens inclusief) |
| Eiwit | 27 | 30 | 3 / 30 × 100 = 10,0 | 10 | voldoet (grens inclusief) |
| Koolhydraten | 48 | 45 | 3 / 45 × 100 = 6,6667 | 10 | voldoet |
| Vet | 11 | 10 | 1 / 10 × 100 = 10,0 | 10 | voldoet (grens inclusief) |
| Vezels | 5 | 6 | 1 / 6 × 100 = 16,6667 | 15 | voldoet niet |

A1 wordt dus afgekeurd door één stof (vezels).

### 5.6 Goedkeuring door de trainer

Een alternatief is voor de klant onzichtbaar tot de trainer het heeft goedgekeurd. Voorgestelde statussen (namen en opslag in [DATABASE_DESIGN.md](DATABASE_DESIGN.md)):

| Status | Betekenis | Zichtbaar voor klant |
|---|---|---|
| `draft` | Door de trainer samengesteld, nog niet ingediend | Nee |
| `approved` | Door een gemachtigde trainer goedgekeurd op basis van een beoordeling die aan de toleranties voldeed | Ja |
| `rejected` | Afgekeurd of niet binnen toleranties | Nee |
| `needs_review` | Was goedgekeurd, maar de onderliggende waarden zijn gewijzigd en de controle moet opnieuw (zie 5.7) | Nee voor nieuwe toewijzingen; bestaande toewijzingen zie paragraaf 6 |
| `withdrawn` | Door de trainer ingetrokken | Nee |

Regels:

- Goedkeuren vereist het recht daartoe (zie [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md)) en een beoordeling waarin alle vijf stoffen binnen tolerantie vallen. Een klant kan nooit een alternatief goedkeuren of de status wijzigen.
- Harde blokkade (D-120): een alternatief buiten de ingestelde tolerantie kan niet worden goedgekeurd, voor geen enkele rol. Er is geen overschrijving ("toch goedkeuren"), ook niet met reden. De trainer past de tolerantie aan (dat wordt vastgelegd in het auditspoor) of past het alternatief aan en laat het daarna opnieuw beoordelen. De blokkade wordt server-side afgedwongen; een goedkeuringsverzoek via de API voor een niet-conform alternatief wordt geweigerd.
- Goedkeuring wordt vastgelegd met goedkeurder, tijdstip, de gebruikte toleranties en de beoordeling (A, B, Δ) in het auditspoor.
- De klant kiest uitsluitend uit goedgekeurde alternatieven. De server filtert op status; de frontend verbergt alleen.

### 5.7 Een ingrediënt wijzigt na goedkeuring

Een goedgekeurd alternatief rekent met een versie van de ingrediëntwaarden (paragraaf 6). Wat er gebeurt hangt af van de plaats waar het alternatief zich bevindt.

1. **Reeds toegewezen schema's veranderen niet.** Een toewijzing verwijst naar een vaste momentopname (paragraaf 6); een latere wijziging van een ingrediënt, extern of door de onderneming, werkt daar niet in door. Dit volgt uit het fundament en uit ontwikkelregel 7.
2. **Alternatieven in de bibliotheek of in een schema dat nog niet is toegewezen of opnieuw wordt toegewezen** volgen de nieuwste beschikbare ingrediëntversie niet automatisch. Een nieuwe versie van een ingrediënt wordt pas gebruikt als de trainer het schema bijwerkt.
3. Bij het bijwerken (of bij het publiceren van een nieuwe ingrediëntversie die in een bibliotheekitem wordt gebruikt) herberekent het systeem het alternatief met de nieuwe waarden en toetst opnieuw aan de toleranties:
   - blijft het alternatief binnen alle toleranties: de status blijft `approved`, de trainer krijgt een melding dat de waarden zijn gewijzigd, en de nieuwe beoordeling wordt vastgelegd (voorstel; een strengere variant is altijd opnieuw goedkeuren);
   - valt het buiten één of meer toleranties: de status wordt `needs_review`, het alternatief verdwijnt uit nieuwe toewijzingen en de trainer wordt gemeld. De trainer past het alternatief aan, keurt opnieuw goed of vervangt het.
4. Het event `nutrition.meal_option.needs_review` wordt via de outbox verspreid (zie [SAAS_ARCHITECTURE.md](SAAS_ARCHITECTURE.md)); de herberekening is een idempotente job.

Voorbeeld (fictief): alternatief A2 is goedgekeurd met 404 kcal tegenover B = 400 (Δ = 1,0 %, tolerantie 5 %) en bevat 100 g banaan. De onderneming wijzigt haar eigen product "Banaan" van 90 naar 130 kcal per 100 g. A2 wordt 404 + 40 = 444 kcal, Δ = 11 % > 5 %: A2 gaat naar `needs_review`. Een klant die A2 al in een toegewezen schema heeft, blijft 404 kcal zien.

## 6. Versiebeheer van voedingswaarden en schema's

### 6.1 Probleem

Externe databronnen veranderen, en ondernemingen passen eigen producten aan. Een reeds toegewezen voedingsschema mag daarbij niet stilzwijgend andere getallen gaan tonen. Dat is een vastgestelde eis (fundament 4.4 en acceptatietest "Externe voedingsupdates veranderen geen reeds toegewezen historische schema's").

### 6.2 Opties

**Optie A: snapshot bij toewijzing.** Bij toewijzing van een schema aan een klant wordt de volledige inhoud (ingrediënten, hoeveelheden, per-100-gramwaarden, bron, datum, versie) gekopieerd naar een onveranderlijke momentopname die bij `nutrition_plan_assignments` hoort. Latere wijzigingen in producten raken de kopie niet.

**Optie B: versieverwijzing.** Elke wijziging van de voedingswaarden van een product maakt een nieuwe, onveranderlijke versie; bestaande versies worden nooit overschreven. Ingrediëntregels in een toegewezen schema verwijzen naar een vaste productversie. Het schema zelf wordt bij wijziging een nieuwe versie (vergelijkbaar met `workout_plan_versions` in de trainingsmodule).

| Criterium | A: snapshot | B: versieverwijzing |
|---|---|---|
| Garantie dat historie niet wijzigt | Sterk, onafhankelijk van de rest van het systeem | Sterk, mits versies werkelijk onveranderlijk en nooit hard verwijderd worden |
| Herkomst (bron, datum, versie) | Gekopieerd; herleiding naar de oorspronkelijke versie moet extra worden bewaard | Direct beschikbaar via de versie |
| Opslag | Veel dubbele gegevens bij veel toewijzingen | Eén versie, vele verwijzingen |
| Complexiteit | Eenvoudig te begrijpen en te testen | Strikte onveranderlijkheid in alle lagen vereist; versiebeheer ook voor `tenant_food_items` |
| Analyse en vergelijking (wat is er veranderd tussen v1 en v2) | Moeilijk | Eenvoudig |
| Gevoeligheid voor verwijderen of opruimen van producten | Gering | Versies die in gebruik zijn mogen niet worden verwijderd |

### 6.3 Aanbeveling (voorstel)

Combineer beide in één mechanisme, met versieverwijzing als basis:

1. **Onveranderlijke waardeversies.** De voedingswaarden van een product (`food_item_nutrients` voor laag 1, het equivalent voor `tenant_food_items`) zijn append-only versies met een versienummer, bron (`food_sources`), datum van de bron (bijvoorbeeld de datum waarop de bron dit record leverde) en importtijdstip. Een wijziging, ook door een externe update, is een nieuwe versie; een bestaande versie wordt nooit bijgewerkt. Een versie die ooit in een toegewezen schema, dagboekregel of berekening is gebruikt, wordt nooit verwijderd (alleen als "ingetrokken" gemarkeerd).
2. **Planversie met vaste verwijzingen.** Een toewijzing verwijst naar een onveranderlijke planversie waarvan alle ingrediëntregels naar een vaste waardeversie verwijzen. Een trainer die een schema wijzigt, maakt een nieuwe planversie; de bestaande toewijzing blijft op de oude versie tot de trainer bewust opnieuw toewijst. De tabel of kolommen voor planversies staan niet in hoofdstuk 4.4 en worden in [DATABASE_DESIGN.md](DATABASE_DESIGN.md) ontworpen (zie Open punten).
3. **Opgeslagen resultaat als controle.** Bij toewijzing worden de berekende totalen per maaltijd (onafgerond) mee vastgelegd. Dat versnelt het lezen en dient als regressiecontrole: een herberekening uit de vastgelegde versies moet exact hetzelfde resultaat geven.

Motivering: de eis uit het fundament is expliciet "met bron, datum en versie". Daarvoor zijn waardeversies sowieso nodig; een pure snapshot zou die herkomst opnieuw moeten bewaren en veel gegevens dupliceren. De combinatie met een vastgelegd resultaat (punt 3) geeft de testbaarheid van een snapshot zonder de kosten van volledige kopieën. Het risico van optie B, onveranderlijkheid die ergens wordt doorbroken, wordt afgedekt door databasebeperkingen (geen `UPDATE` of `DELETE` op waardeversies voor de applicatierol), de regressiecontrole en de acceptatietests van paragraaf 9.

### 6.4 Gedrag bij externe updates

1. Een importjob (laag 2) haalt een record op via de adapter (paragraaf 8.3) en vergelijkt het met de laatst bekende ruwe versie in `food_source_records`.
2. Bij een wijziging ontstaat een nieuwe ruwe versie in laag 2. Een laag-2-record verandert nooit een laag-1-product of een schema.
3. Een nieuwe laag-1-waardeversie ontstaat alleen via een controleproces door het platform (goedkeuring van de wijziging) of, voor eigen producten, door de onderneming.
4. Ondernemingen die het product in bibliotheekitems gebruiken, krijgen een melding "nieuwe versie beschikbaar" (voorstel); ze beslissen zelf of ze bijwerken. Daarmee volgt paragraaf 5.7.
5. Toegewezen schema's, dagboekregels uit het verleden en historische berekeningen blijven naar de oorspronkelijke versie verwijzen.
6. Een product dat de bron intrekt, wordt in het systeem gemarkeerd, niet verwijderd (regel 7).

### 6.5 Voedingsdagboek

Een `food_diary_entries`-regel verwijst naar de waardeversie die gold op het moment van invoer, zodat historische dagtotalen reproduceerbaar blijven.

## 7. Voedingsvoorkeuren van de klant

Voedingsvoorkeuren die klanten invoeren moeten eerst door de trainer worden goedgekeurd. De tabellen zijn `nutrition_preferences` en `nutrition_preference_approvals`. Dit is iets anders dan `client_preferences` uit het klantendossier (algemene persoonlijke voorkeuren in de CRM-module).

### 7.1 Stroom

1. De klant legt een voorkeur vast (voorbeelden: een product dat de klant niet wil eten, een dieetwens, een verzoek om een bepaalde vervanging). De status is `pending`.
2. De trainer krijgt de voorkeur te zien in de werklijst en beslist: goedkeuren, afwijzen of aangepast goedkeuren. Elke beslissing wordt vastgelegd in `nutrition_preference_approvals` met beslisser, tijdstip, besluit en toelichting. De beslissing is niet stilzwijgend te wijzigen; een herziening is een nieuwe beslissing.
3. Alleen een goedgekeurde voorkeur heeft effect: ze kan door de trainer worden gebruikt bij het samenstellen van een schema of alternatieven, en wordt zichtbaar als actieve voorkeur voor de klant.
4. Een voorkeur wijzigt nooit automatisch een toegewezen schema of een goedgekeurd alternatief. Dat vereist altijd een handeling van de trainer (de acceptatietest "Ongeautoriseerde voedingswijzigingen worden geblokkeerd").
5. Een afgewezen of nog niet beoordeelde voorkeur is voor de rest van het systeem niet actief.

### 7.2 Statussen (voorstel)

`pending`, `approved`, `rejected`, `withdrawn` (door de klant ingetrokken). De klant kan alleen eigen voorkeuren indienen en intrekken; hij kan de status nooit naar `approved` zetten.

### 7.3 Gevoeligheid

Voedingsvoorkeuren kunnen gezondheids- of geloofsinformatie bevatten (allergie, dieet). Ze worden als gevoelige persoonsgegevens behandeld (zie [SECURITY_PRIVACY.md](SECURITY_PRIVACY.md)). De engine geeft geen medisch advies: een allergie die de klant opgeeft, wordt als voorkeur en als waarschuwing getoond, maar de engine garandeert niet dat een schema allergenenvrij is. Of een allergenencontrole op `food_allergens` in P4 verplicht wordt, is een open punt.

## 8. Externe databron

### 8.1 Status

De concrete voedingsdatabron is een **open beslissing** die voor P4 moet worden vastgesteld (fundament hoofdstuk 10). In dit document staan toetsingscriteria en kandidaten naast elkaar; geen enkele bron is gekozen en er wordt geen licentiecontrole als verricht beschouwd.

**Belangrijk voorbehoud:** alle uitspraken over licenties, dekking en kenmerken van de kandidaten hieronder zijn indicaties op basis van algemene kennis en niet geverifieerd. Licentievoorwaarden, prijzen en beperkingen veranderen. Elk punt moet **vóór P4 aan de actuele officiële bron worden geverifieerd** en het resultaat moet schriftelijk in [DECISIONS.md](DECISIONS.md) worden vastgelegd. Is de beoordeling twijfelachtig, dan is juridisch advies nodig.

### 8.2 Toetsingscriteria (uit het fundament en daarvan afgeleid)

Verplicht volgens het fundament:

1. **Commercieel hergebruik** is toegestaan binnen een SaaS die abonnementen verkoopt.
2. **Opslag** van de gegevens in de eigen database is toegestaan (geen verbod op kopiëren of cachen, geen verplichting om altijd live te raadplegen).
3. **Afbeeldingen** mogen worden getoond en opgeslagen, onder welke voorwaarden.
4. **Barcodegegevens** mogen worden gebruikt en opgeslagen (relevant omdat een barcodescanner in een latere uitbreiding komt, hoofdstuk 8).

Aanvullende toetspunten (voorstel):

5. Naamsvermelding en bronvermelding: welke tekst, waar zichtbaar.
6. Share-alike- of copyleftvoorwaarden: gelden die voor de eigen database of afgeleide werken, ook voor laag 1 en laag 3?
7. Doorgeven aan ondernemingen en klanten: mogen gegevens in schema's, PDF's en exports worden getoond?
8. Beschikbaarheid: API, bulkdownload, ratelimieten, SLA, kosten en bij uitval gevolgen.
9. Versiebeheer en stabiele identifiers: kan een record door een stabiele externe identifier worden gevolgd, en is de wijzigingsgeschiedenis of een releasenummer beschikbaar (nodig voor paragraaf 6).
10. Dekking voor de Nederlandse markt: producten, merken, taal, eenheden, porties.
11. Volledigheid van de zeven vereiste stoffen (inclusief vezels, suikers, zout) per 100 gram, en de datakwaliteit (controle, moderatie, onzekerheid).
12. Voorwaarden voor beëindiging, wijziging van de licentie of verval van de bron.

### 8.3 Kandidaten naast elkaar

| Aspect | NEVO (RIVM) | Open Food Facts | USDA FoodData Central |
|---|---|---|---|
| Aard | Nederlandse voedingsmiddelentabel, samengesteld door een kennisinstituut | Collaboratieve, open database van verpakte producten | Amerikaanse overheidsdatabase met meerdere datasets |
| Dekking (indicatie) | Nederlandse generieke voedingsmiddelen, geen scanbare merkproducten (te verifiëren) | Breed, internationaal, veel merkproducten en barcodes; kwaliteit wisselend (te verifiëren) | Zwaartepunt Verenigde Staten; generiek en merkproducten (te verifiëren) |
| Licentie (indicatie, niet geverifieerd) | Voorwaarden voor hergebruik moeten worden nagelezen; commerciële opname en doorgifte in een betaald product te verifiëren | Open licenties voor de database en de gegevens, met naamsvermelding en share-alike-voorwaarden; afbeeldingen mogelijk onder een andere licentie (te verifiëren) | Overheidsdata; de voorwaarden voor hergebruik en eventuele beperkingen te verifiëren |
| Barcodes | Naar verwachting niet beschikbaar (te verifiëren) | Beschikbaar (licentie en gebruiksvoorwaarden voor commercieel gebruik te verifiëren) | Deels beschikbaar voor merkproducten (te verifiëren) |
| Afbeeldingen | Naar verwachting geen (te verifiëren) | Beschikbaar; voorwaarden afzonderlijk te toetsen | Naar verwachting beperkt (te verifiëren) |
| Beschikbaarheid | Download of dataset; API en updatefrequentie te verifiëren | API en bulkexports; ratelimieten en betrouwbaarheid te verifiëren | API en downloads; ratelimieten te verifiëren |
| Versies en identifiers | Releaseversies; identifiers te verifiëren | Productcodes; geschiedenis per product mogelijk (te verifiëren) | Eigen identifiers en datasetreleases (te verifiëren) |
| Taal en eenheden | Nederlands | Meerdere talen | Engels |
| Aandachtspunten | Mogelijk beperkte dekking van merkproducten; licentie voor commerciële SaaS controleren | Datakwaliteit (door gebruikers ingevoerd), share-alike-implicaties voor de eigen database | Dekking voor Nederlandse producten en benaming |

Overige categorieën (niet uitgewerkt): commerciële voedingsdata-API's, of datacontracten met producenten of handelsorganisaties. Ze worden alleen beoordeeld als de open kandidaten niet voldoen aan de criteria van 8.2. Uitgebreide externe productdatabase en barcodescanner staan in hoofdstuk 8 van het fundament als latere voedingsuitbreiding; het is dus niet noodzakelijk dat de bron voor P4 al alle barcodegegevens levert, maar de licentie moet ze wel toestaan als ze later worden gebruikt (zie Open punten voor de afbakening tussen P4 en P9).

### 8.4 Adapter met foutafhandeling (ontwikkelregel 8, verplicht)

De engine leest nooit rechtstreeks uit een externe dienst. Er is een adapter per bron achter een poort van Nutrition (`FoodSourcePort`, voorstel); de implementatie staat in Integrations (zie [SAAS_ARCHITECTURE.md](SAAS_ARCHITECTURE.md)). De adapter:

- vertaalt het externe formaat naar het interne model (per 100 gram, interne stofcodes, eenheden) en valideert het resultaat: geen negatieve waarden, plausibele bereiken, ontbrekende waarden als onbekend;
- bewaart de ruwe bron, bron-identificatie, datum en versie in `food_source_records`;
- heeft time-outs, beperkte herhaalpogingen met toenemende wachttijd, ratebeperking en een circuit breaker;
- loopt als idempotente BullMQ-job (`food_import_jobs`), met een duidelijke status, en kan na een fout hervat worden zonder dubbele records;
- zet records die niet voldoen aan de validatie in quarantaine met een foutreden, in plaats van ze te importeren of de hele import te laten stoppen;
- laat bij uitval van de bron de normale werking onveranderd: schema's, recepten en de eigen database van de klant zijn niet afhankelijk van live toegang tot de bron (alles is lokaal opgeslagen);
- registreert metrics en alarmen (importfouten, afwijkende volumes, wijzigingspercentages), zie [SAAS_ARCHITECTURE.md](SAAS_ARCHITECTURE.md);
- legt de naamsvermelding die de licentie eist vast bij het record, zodat de weergave eraan kan voldoen.

## 9. Acceptatietests voeding

De vier verplichte tests uit hoofdstuk 7.1 zijn uitgewerkt tot toetsbare gevallen. De getallen zijn fictief en komen uit de voorbeelden van dit document. Elke test is een geautomatiseerde test met een echte PostgreSQL waar de database meespeelt (zie [SAAS_ARCHITECTURE.md](SAAS_ARCHITECTURE.md)).

### 9.1 Berekeningen kloppen op basis van ingrediënten en porties

| Nr | Geval | Verwacht resultaat |
|---|---|---|
| N1.1 | Eén ingrediëntregel: 52,5 g brood met 250 kcal per 100 g | 131,25 kcal |
| N1.2 | Recept "Ontbijtbowl" (3.4): 50 g havermout, 200 g kwark, 100 g banaan | Totaal 389 kcal, 27,6 g eiwit, 58,0 g koolhydraten, 4,2 g vet, 7,0 g vezels, 25,5 g suikers, 0,21 g zout |
| N1.3 | Hetzelfde recept in 2 porties | Per portie 194,5 kcal, 13,8 g eiwit, 29,0 g koolhydraten, 2,1 g vet, 3,5 g vezels |
| N1.4 | Waarde per 100 g recept | 111,142857… kcal en 7,885714… g eiwit (volledige precisie) |
| N1.5 | Weergave van N1.3 | kcal getoond als 195 (halverwege naar boven), eiwit 13,8 |
| N1.6 | Afronding is alleen bij weergave: twee regels van 0,4 g vet in een recept | Totaal 0,8 g opgeslagen; weergave in hele gram is 1, niet 0 |
| N1.7 | Hoeveelheid 0 g | Alle waarden 0; geen fout |
| N1.8 | Negatieve hoeveelheid of negatieve voedingswaarde | Afgewezen met validatiefout |
| N1.9 | Eenheid zonder omrekenfactor (bijvoorbeeld "1 plak" bij een product zonder portiegewicht) | Afgewezen of niet beschikbaar; geen gok |
| N1.10 | Onvolledige stof (bijvoorbeeld vezels onbekend bij één ingrediënt) | Som wordt als onvolledig gemarkeerd, niet stilzwijgend gebruikt |
| N1.11 | Totaalgewicht 0 bij berekening per 100 g | Geen deling door nul; waarde niet bepaald |
| N1.12 | Herberekening uit de vastgelegde versies | Identiek aan het opgeslagen resultaat (regressiecontrole) |

### 9.2 Maaltijdalternatieven voldoen aan ingestelde toleranties

Doelwaarde B = 400 kcal, 30 g eiwit, 45 g koolhydraten, 10 g vet, 6 g vezels. Toleranties 5 %, 10 %, 10 %, 10 %, 15 % (testwaarden).

| Nr | Geval | Verwacht resultaat |
|---|---|---|
| N2.1 | Alternatief A1 uit 5.5: 420 / 27 / 48 / 11 / 5 | Δ = 5,0 / 10,0 / 6,6667 / 10,0 / 16,6667; vezels voldoen niet; alternatief afgekeurd |
| N2.2 | Alternatief A2: 404 / 28,5 / 43 / 10,4 / 6,3 | Δ = 1,0 / 5,0 / 4,4444 / 4,0 / 5,0; alle voldoen; goedkeuring mogelijk |
| N2.3 | Grens: 420 kcal tegen 5 % | Δ = 5 precies; voldoet (inclusief); er mag geen floating-pointafwijking zijn |
| N2.4 | Net boven de grens: 420,01 kcal tegen 5 % | Δ = 5,0025; voldoet niet |
| N2.5 | Richting: 380 kcal tegen B = 400 | Δ = 5,0; voldoet net als 420 |
| N2.6 | B vezels = 0, A vezels = 0 | Δ = 0; voldoet |
| N2.7 | B vezels = 0, A vezels = 1,0 g, geen absolute tolerantie | Voldoet niet; geen deling-door-nul-fout, geen `NaN` of `Infinity` |
| N2.8 | B vezels = 0, A vezels = 1,0 g, absolute tolerantie 0,5 g | Voldoet niet; bij absolute tolerantie 1,0 g voldoet het (inclusief) |
| N2.9 | Tolerantie wijzigen naar 20 % voor vezels | A1 voldoet nu; beoordeling vermeldt de gebruikte tolerantie; wijziging staat in het auditspoor |
| N2.10 | Trainer probeert een alternatief te laten goedkeuren dat niet voldoet | Geblokkeerd (harde blokkade, D-120; geen overschrijving mogelijk) |
| N2.11 | Klant raadpleegt alternatieven | Ziet alleen `approved`; een alternatief in `draft`, `rejected`, `needs_review` of `withdrawn` is niet te zien, ook niet bij een rechtstreeks verzoek op het identifier |
| N2.12 | Goedgekeurd alternatief A2 en ingrediënt banaan wijzigt van 90 naar 130 kcal (100 g in A2) | A2 wordt 444 kcal, Δ = 11 % > 5 %; status `needs_review`; trainer gemeld; toegewezen schema blijft 404 kcal |
| N2.13 | Zelfde wijziging naar 95 kcal | A2 wordt 409 kcal, Δ = 2,25 %; status blijft `approved`; wijziging vastgelegd |
| N2.14 | Goedkeuringsverzoek via de API voor een niet-conform alternatief, ook met een reden of een extra parameter bedoeld als overschrijving | Geweigerd met een foutmelding; status blijft ongewijzigd; geen goedkeuring in het auditspoor; het alternatief blijft onzichtbaar voor de klant (D-120) |

### 9.3 Ongeautoriseerde voedingswijzigingen worden geblokkeerd

| Nr | Geval | Verwacht resultaat |
|---|---|---|
| N3.1 | Klant probeert een voedingsschema, maaltijd of alternatief te wijzigen | 403 |
| N3.2 | Klant probeert een eigen voorkeur direct op `approved` te zetten of een goedkeuring in `nutrition_preference_approvals` aan te maken | 403; status blijft `pending` |
| N3.3 | Gebruiker van onderneming A wijzigt een schema, recept, product of toewijzing van onderneming B (ook met geldig identifier) | 404; geen wijziging (zie ook de tenantisolatietests) |
| N3.4 | Gebruiker zonder voedingsrecht (bijvoorbeeld een rol zonder recht op nutrition) probeert te wijzigen | 403 |
| N3.5 | Module Nutrition is voor de onderneming uitgeschakeld | 403 `module_disabled` op alle voedingsendpoints; gegevens blijven bewaard |
| N3.6 | Tenantgebruiker probeert een laag-1- of laag-2-record te wijzigen of te verwijderen | Geweigerd door de applicatie en door de databaserechten |
| N3.7 | Rechtstreekse databasewijziging van een waardeversie of een toegewezen planversie met de applicatierol | Geweigerd (onveranderlijkheid) |
| N3.8 | Een goedgekeurd of toegewezen schema wordt aangepast door de trainer | Nieuwe planversie; de bestaande toewijzing blijft ongewijzigd tot expliciete nieuwe toewijzing |
| N3.9 | Elke geslaagde en geweigerde wijziging | Geregistreerd in het auditspoor (zie [SECURITY_PRIVACY.md](SECURITY_PRIVACY.md)) |

### 9.4 Externe voedingsupdates veranderen geen reeds toegewezen historische schema's

| Nr | Geval | Verwacht resultaat |
|---|---|---|
| N4.1 | Schema S1 met 200 g magere kwark (versie 1: 57 kcal per 100 g) is toegewezen; resultaat 389 kcal voor de Ontbijtbowl | Toewijzing toont 389 kcal |
| N4.2 | Importjob levert een bijgewerkte record voor kwark: 60 kcal per 100 g | Nieuwe versie 2 in laag 2 en, na goedkeuring, in laag 1; versie 1 onaangetast |
| N4.3 | Herberekening van de bestaande toewijzing na de update | Nog steeds 389 kcal; toewijzing verwijst naar versie 1 |
| N4.4 | Een nieuwe toewijzing van een bijgewerkt schema met versie 2 | 395 kcal (389 + 6) |
| N4.5 | Het voedingsdagboek van een eerdere dag | Totaal ongewijzigd; verwijst naar de versie van toen |
| N4.6 | Bron verwijdert of trekt een product in | Product gemarkeerd; toegewezen schema's en versie blijven leesbaar en berekenbaar |
| N4.7 | Import faalt (time-out, ongeldige response, dubbele aanroep) | Geen gedeeltelijke of dubbele records; ongeldige records in quarantaine; bestaande schema's ongewijzigd |
| N4.8 | Dezelfde importjob twee keer uitgevoerd | Idempotent: geen extra versie als de bron niet is gewijzigd |

## Open punten

1. **Concrete externe voedingsbron**: nog te kiezen; licentiecontrole vóór P4 (paragraaf 8). Verificatie van alle kenmerken in 8.3 is nog niet verricht.
2. **Afbakening P4 en P9 voor externe bronnen**: het fundament noemt in hoofdstuk 7 voor P4 de "voedingsdatabase" en voor P9 "externe databronnen", en hoofdstuk 8 stelt "uitgebreide externe productdatabase" uit als voedingsuitbreiding, terwijl hoofdstuk 10 de concrete bron voor P4 vraagt. Voorstel: P4 bouwt alle drie de lagen, de adapter en één concrete bron; uitgebreidere bronnen en barcodes volgen later. Zie [ROADMAP.md](ROADMAP.md).
3. **Standaardtoleranties** en het gedrag bij een niet-ingestelde tolerantie (5.3): niet in het fundament vastgesteld.
4. **Hoe B (de doelwaarde) wordt vastgelegd** (5.1) en waar de velden voor doelwaarden en toleranties staan (hoofdstuk 4.4 heeft ze niet).
5. **B = 0 met absolute tolerantie**: ondersteunen of altijd afwijzen (5.4).
6. **Planversies voor voeding**: hoofdstuk 4.4 kent geen tabel zoals `workout_plan_versions`; het mechanisme van 6.3 vereist een planversie of gelijkwaardige kolommen in [DATABASE_DESIGN.md](DATABASE_DESIGN.md). Versiekolommen op `food_item_nutrients` en `tenant_food_items` idem.
7. **`food_ingredients`**: de betekenis (samenstellingsdeclaratie van een product, versus ingrediëntregel van een recept) is in het fundament niet uitgewerkt; hier aangenomen als de samenstellingsdeclaratie van een product. Bevestigen in [DATABASE_DESIGN.md](DATABASE_DESIGN.md).
8. **Eén tabel `recipes` voor laag 1 en laag 3** (2.2): modelleringskeuze in [DATABASE_DESIGN.md](DATABASE_DESIGN.md).
9. **Opbrengstfactor en geneste recepten** (3.3): niet in het fundament; beslissen bij P4.
10. **Weergaveprecisie en afrondingsmethode** (paragraaf 4): voorstellen.
11. **Allergenencontrole**: moet de engine een waarschuwing of blokkade tonen op basis van `food_allergens` en klantvoorkeuren, en welke aansprakelijkheidsgrenzen zijn nodig (7.3).
12. **Ingrediëntwijziging bij goedgekeurd alternatief binnen tolerantie**: blijft goedgekeurd (voorstel) of altijd opnieuw goedkeuren (5.7).
13. **Rechten voor goedkeuring** (welke rol mag alternatieven en voorkeuren goedkeuren) en het auditspoor: [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md) en [SECURITY_PRIVACY.md](SECURITY_PRIVACY.md).
14. **Beheer van laag 1**: wie keurt producten en recepten in de centrale database goed (de platformbeheerder, een redacteursrol) en hoe; het fundament zegt "goedgekeurd" zonder het proces te beschrijven.
