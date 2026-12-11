# Beveiliging en privacy

Dit document legt vast hoe LivCoach persoonsgegevens beschermt, welke beveiligingsmaatregelen gelden en hoe de rechten van betrokkenen worden ondersteund. Het is een ontwerp dat in elke fase wordt toegepast.

Bron: [bron/PRODUCTFUNDAMENT.md](bron/PRODUCTFUNDAMENT.md), hoofdstukken 2.1, 4.8, 5 en 7.1. Beslissingsnummers verwijzen naar [DECISIONS.md](DECISIONS.md).

Dit document is geen juridisch advies. De AVG-onderdelen (grondslagen, verwerkersovereenkomst, DPIA, bewaartermijnen) moeten vóór productie worden getoetst door iemand met juridische kennis.

## 1. Welke gegevens

| Soort | Voorbeelden | Gevoeligheid |
|---|---|---|
| Accountgegevens | E-mailadres, wachtwoordhash, sessies | Persoonsgegevens |
| Contact- en profielgegevens | Naam, adres, telefoon, geboortedatum | Persoonsgegevens |
| Gezondheidsgegevens | Intakeantwoorden, lichaamsmetingen, voortgangsfoto's, blessures, allergieën, voedingsdagboek | **Bijzondere persoonsgegevens** (AVG artikel 9) |
| Coachgegevens | Notities, schema's, doelen | Persoonsgegevens, deels gezondheidsgegevens |
| Communicatie | Berichten, bijlagen | Persoonsgegevens, mogelijk gezondheidsgegevens |
| Financiële gegevens | Facturen, betalingen, factuuradres | Persoonsgegevens met wettelijke bewaarplicht |
| Technische gegevens | IP-adressen, apparaatgegevens, logs | Persoonsgegevens |

Het grootste deel van wat een trainer over een klant vastlegt, is een gezondheidsgegeven. Het ontwerp behandelt daarom het hele klantdossier op dat niveau. Voortgangsfoto's verdienen de zwaarste bescherming: ze zijn herkenbaar, intiem en niet terug te halen als ze uitlekken.

## 2. Rollen onder de AVG

| Partij | Rol | Gevolg |
|---|---|---|
| De onderneming (trainer) | Verwerkingsverantwoordelijke voor de gegevens van haar klanten | Bepaalt doel en grondslag, handelt verzoeken van klanten af. |
| Het platform | Verwerker | Verwerkt alleen in opdracht van de onderneming. Verwerkersovereenkomst met elke onderneming, vóór de eerste klantgegevens. |
| Het platform | Verwerkingsverantwoordelijke voor accounts van ondernemingen en eigen facturatie | Eigen privacyverklaring. |
| Leveranciers (hosting, e-mail, push, betaalprovider, backupopslag) | Subverwerker | Overeenkomst per leverancier; lijst van subverwerkers wordt bijgehouden. |

Vast te leggen vóór productie:

- **Grondslag voor gezondheidsgegevens.** Verwerking van bijzondere persoonsgegevens vraagt een uitzondering uit artikel 9; in de praktijk uitdrukkelijke toestemming van de klant. Die wordt vastgelegd in `client_consents`, per soort en met versie van de tekst, en moet intrekbaar zijn.
- **DPIA.** Grootschalige verwerking van gezondheidsgegevens over meerdere ondernemingen maakt een gegevensbeschermingseffectbeoordeling nodig.
- **Verwerkersovereenkomst** als standaarddocument bij het aanmaken van een onderneming.
- **Locatie van gegevens.** Hosting en backups binnen de EER. Per subverwerker nagaan waar gegevens terechtkomen; dat geldt in het bijzonder voor pushdiensten en e-mail.
- **Minderjarigen.** Of ondernemingen minderjarige klanten mogen begeleiden en wat dat vraagt aan toestemming.

## 3. Ontwerpprincipes

- **Isolatie op drie lagen** tussen ondernemingen (D-022); zie [DATABASE_DESIGN.md](DATABASE_DESIGN.md) §3.
- **Zo weinig mogelijk toegang.** De applicatie verbindt niet als eigenaar van de database. Platformbeheerders kunnen technisch niet bij dossiers (D-016, D-061). Elke dienst krijgt alleen de rechten en netwerktoegang die hij nodig heeft.
- **Zo weinig mogelijk gegevens.** Geen velden verzamelen zonder functie. Intakeformulieren vragen wat de trainer nodig heeft, niet meer.
- **Dicht falen.** Ontbrekende context, een ontbrekende declaratie op een endpoint of een ontbrekende policy leidt tot weigering.
- **Geen businesslogica in de frontend** (ontwikkelregel 5). De frontend is nooit de plek waar toegang wordt beslist.
- **Alles wat ertoe doet wordt vastgelegd**, zonder dat de vastlegging zelf een lek wordt.

## 4. Bestanden

Geldt voor voortgangsfoto's, documenten, bijlagen, factuur-PDF's en exports.

- Alle opslag is privé (D-030). Er bestaat geen openbare bucket en geen openbare URL.
- De database bewaart metadata en een opslagsleutel (`file_assets`), nooit een rechtstreeks adres.
- De opslagsleutel begint met de `tenant_id`. Dat is een extra vangnet, niet de toegangscontrole.
- Ophalen gaat altijd via de API: die controleert sessie, onderneming, recht en object, en geeft daarna een ondertekende URL met een levensduur van minuten. De URL wordt niet gelogd.
- Uploaden gaat via een ondertekende URL met vastgelegd type en maximale grootte. Na upload controleert de backend het werkelijke bestandstype en de grootte voordat het bestand bruikbaar wordt.
- Metadata in foto's (locatie, apparaat) wordt bij verwerking verwijderd.
- Opslag is versleuteld. Versiebeheer op objecten beschermt tegen overschrijven en per ongeluk verwijderen.
- De opslag is alleen bereikbaar vanuit de API en de workers; zie [INFRASTRUCTURE.md](INFRASTRUCTURE.md).

### 4.1 Zoals gebouwd (P2.1)

**Levensduur van ondertekende URL's.** Upload 300 seconden (`FILES_UPLOAD_URL_TTL_SECONDS`), download 60 seconden (`FILES_DOWNLOAD_URL_TTL_SECONDS`). Een download-URL wordt per verzoek uitgegeven, nooit bewaard en niet gelogd; bij verlopen vraagt de client een nieuwe aan (en de autorisatie wordt dan opnieuw gecontroleerd).

**Upload.** `POST /files/uploads` registreert het bestand (status `pending_upload`) en geeft een ondertekende PUT terug. Het type en de exacte lengte zitten in de handtekening (SigV4, `content-type` en `content-length`): een ander type of een andere grootte wordt door de opslag geweigerd. Daarna meldt de client `POST /files/:id/complete`; de API controleert met een kopverzoek dat het object bestaat en dezelfde grootte heeft, zet het bestand op `scanning` en schrijft in dezelfde transactie het outbox-event `files.file.scan_requested`.

**Controle door de worker.** De worker leest het object als stroom en: (1) bepaalt het werkelijke type uit de eerste bytes (magic bytes; PNG, JPEG, WebP, PDF) en vergelijkt dat met het geregistreerde type; (2) controleert de grootte; (3) streamt het bestand naar ClamAV (INSTREAM, D-132); (4) controleert bij een logo de afmetingen. Pas als alles klopt wordt het bestand `available` (scanresultaat `clean`, checksum SHA-256, tijdstip). Een databasecheck dwingt af dat `available` alleen kan met `clean`, checksum en scantijdstip. Anders wordt het `rejected` met een reden (`infected`, `type_mismatch`, `size_mismatch`, `object_missing`, `dimensions_invalid`) en wordt het object verwijderd (quarantaine door verwijdering); de reden is zichtbaar voor degene die het bestand mag zien, de naam van het virus niet.

**De scanner valt nooit open.** Is ClamAV onbereikbaar, geeft het een onbekend antwoord of een fout, dan is dat geen uitkomst: de job faalt en BullMQ herhaalt hem (backoff 5 s tot 300 s, maximaal 288 pogingen, ruim 24 uur). Het bestand blijft `scanning`, dus niet te downloaden en niet als logo te gebruiken. Er is geen pad waarin een bestand zonder scan beschikbaar wordt.

**Download.** `POST /files/:id/download-url` geeft een ondertekende GET met `Content-Disposition: attachment` en het geregistreerde type in de handtekening. De autorisatie is per bestand: een bestand van een andere onderneming, een niet-bestaand bestand en een bestand dat de gebruiker niet mag zien geven dezelfde `404`. Voor het doel `document` geldt: `files.files.read_all`, of `files.files.read` en (uploader of een geldige, niet verlopen verlening in `file_access_grants` aan de gebruiker of een van zijn rollen). Verlenen en intrekken vereist `files.grants.manage`. Elke uitgifte en elke verlening of intrekking komt in het auditlog, een geweigerde toegang in de `security_events`.

**Logo (D-116, D-133).** Het platform zet het logo via de platformdatabase met een smalle policy op doel `tenant_logo` ([DATABASE_DESIGN.md](DATABASE_DESIGN.md) §15); een architectuurtest (`platform-boundary.int.test.ts`) bewaakt dat geen platformroute (transitief) de applicatiedatabase gebruikt, zonder uitzonderingen sinds P2.1b. Publiek leesbaar bedoeld, maar nooit als publieke bucket: levering via de API (zie [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) §11). Alleen PNG, JPEG en WebP; SVG bewust niet (een vectorbestand kan scripts bevatten en saneren is een eigen aanvalsoppervlak).

**Bekende beperkingen, bewust nog niet gebouwd.** (a) Een bestand dat na de maximale herhaaltermijn nog `scanning` is, wordt niet automatisch opgeruimd. (b) Uploads die nooit worden voltooid (`pending_upload`) en ongekoppelde, vervangen logo's worden nog niet door een opruimjob verwijderd. (c) Geen idempotentiesleutel op `POST /files/uploads`. (d) Het lokale object storage heeft geen versiebeheer en geen versleuteling aan; dat is een infrastructuureis voor productie ([INFRASTRUCTURE.md](INFRASTRUCTURE.md) §8). Met versiebeheer blijft een geweigerd object als eerdere versie bestaan: daar hoort een lifecycleregel bij. (e) `clamd` moet `StreamMaxLength` hebben van minstens de maximale bestandsgrootte (100 MiB). (f) Metadata in foto's wordt pas bij de voortgangsfoto's (P5) verwijderd.

## 5. Beveiligingsmaatregelen in de applicatie

| Onderwerp | Maatregel |
|---|---|
| Authenticatie en sessies | Zie [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md) §4 en §5. |
| Autorisatie | Zes lagen; zie [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md) §7. |
| Invoer | Centrale validatie op elk endpoint. Onbekende velden worden geweigerd. |
| Databasetoegang | Alleen geparametriseerde queries. Ruwe SQL alleen in migraties en op expliciet beoordeelde plekken. |
| Uitvoer | Antwoorden bevatten alleen velden die het endpoint bewust teruggeeft. Geen wachtwoordhashes, tokens of interne velden. |
| Webbeveiliging | Strikte Content Security Policy, veilige cookies, bescherming tegen CSRF, geen inhoud van gebruikers als HTML weergeven. |
| Rate limiting | Per IP en per account, strenger op inloggen, wachtwoordherstel, uitnodigingen en het opzoeken van een onderneming. |
| Transport | TLS overal, ook binnen het cluster waar dat kan. |
| Geheimen | Nooit in de repository, nooit in images, nooit in logs. Beheer volgens [INFRASTRUCTURE.md](INFRASTRUCTURE.md). |
| Afhankelijkheden | Vastgelegde versies via de lockfile, geautomatiseerde controle op bekende kwetsbaarheden in CI, scan van images. |
| Foutmeldingen | Gestructureerd en zonder interne details. Technische details gaan naar de logs. |
| Mobiele app | Tokens in de beveiligde opslag van het besturingssysteem. Geen gevoelige gegevens in onversleutelde lokale opslag. Lokale gegevens worden gewist bij uitloggen. |

## 6. Logging en audit

| Soort | Waar | Inhoud |
|---|---|---|
| Auditlog | `audit_logs` | Wie deed wat, wanneer, op welk object. Alleen toevoegen. |
| Beveiligingsgebeurtenissen | `security_events` | Mislukte logins, geweigerde toegang, hergebruik van tokens, opvallende patronen. |
| Technische logs | Loki | Verzoeken, fouten, prestaties. |

Regels:

- Technische logs bevatten geen inhoud van dossiers, geen berichten, geen wachtwoorden, geen tokens, geen ondertekende URL's. Identificatie gebeurt met id's.
- De auditlog legt vast dát een dossier is ingezien of gewijzigd, niet de inhoud.
- Inzien van gevoelige onderdelen (voortgangsfoto's, intake) wordt vastgelegd, niet alleen wijzigen.
- Een onderneming ziet haar eigen auditlog. Platformbeheer ziet platformacties en beveiligingsgebeurtenissen, geen inhoud van dossiers.
- Alle handelingen van platformbeheerders worden vastgelegd.
- Bewaartermijn van logs wordt vastgesteld onder D-112. Logs zijn zelf persoonsgegevens en worden niet onbeperkt bewaard.

## 7. Rechten van betrokkenen

De onderneming is het aanspreekpunt voor haar klanten. Het platform levert de middelen.

| Recht | Ondersteuning |
|---|---|
| Inzage en overdraagbaarheid | `data_export_jobs`: een worker stelt een export samen van alle gegevens van één klant, in een leesbaar en een machineleesbaar formaat, inclusief bestanden. De export komt in de privé-opslag, is kort beschikbaar en wordt daarna verwijderd. |
| Rectificatie | Via de gewone schermen; wijzigingen komen in de auditlog. |
| Verwijdering | `data_deletion_jobs`: zie §8. |
| Intrekken van toestemming | `client_consents`, met gevolg voor de betrokken verwerking. |
| Beperking en bezwaar | Via de onderneming; een dossier kan worden gearchiveerd zodat het niet meer actief wordt gebruikt. |

Elk verzoek en de afhandeling ervan wordt vastgelegd.

## 8. Verwijderen en bewaren

Verwijderen botst op twee andere regels: de fiscale bewaarplicht voor facturen en het behoud van historie (ontwikkelregel 7). Het ontwerp maakt daarom onderscheid.

| Gegevens | Bij een verwijderverzoek |
|---|---|
| Account, sessies, tokens | Verwijderd. |
| Profiel, intake, notities, doelen | Verwijderd. |
| Metingen, voortgangsfoto's, voedingsdagboek | Verwijderd, inclusief de bestanden in de opslag en hun versies. |
| Trainingsregistraties en toegewezen schema's | Verwijderd. Ontwikkelregel 7 beschermt tegen onbedoeld verlies, niet tegen een rechtmatig verzoek. |
| Berichten | Verwijderd of geanonimiseerd; vast te stellen bij P8. |
| Facturen, creditnota's, betalingen | Bewaard zolang de wettelijke bewaarplicht loopt, afgeschermd van dagelijks gebruik, daarna verwijderd. |
| Auditlog | Bewaard voor de vastgestelde termijn, met verwijzingen naar de klant vervangen door een neutrale aanduiding. |

Verder:

- Een verwijdering is een taak met status, uitgevoerd door een worker, en pas klaar als ook de bestanden weg zijn.
- Gegevens verdwijnen uit backups zodra de bewaartermijn van die backups is verstreken. Die termijn wordt genoemd in de verwerkersovereenkomst. Na een herstel uit backup worden verwijderingen die na het backupmoment zijn uitgevoerd opnieuw toegepast; daarvoor blijft de lijst van uitgevoerde verwijderingen bewaard.
- Als een onderneming stopt: export voor de onderneming, daarna verwijdering van alle gegevens na een afgesproken termijn, met uitzondering van wat het platform zelf wettelijk moet bewaren.
- De termijnen per soort gegeven worden vastgesteld onder D-112.

## 9. Datalekken

- Detectie: beveiligingsgebeurtenissen en waarschuwingen in de monitoring (ongebruikelijke aantallen geweigerde toegang, hergebruik van tokens, massale export).
- Een draaiboek beschrijft: vaststellen, indammen, omvang bepalen, betrokken ondernemingen informeren. Het wordt opgesteld vóór productie.
- Het platform meldt een lek zonder onnodige vertraging aan de betrokken ondernemingen. De onderneming is als verantwoordelijke degene die binnen 72 uur meldt bij de Autoriteit Persoonsgegevens en zo nodig bij haar klanten. De verwerkersovereenkomst legt deze verdeling vast.
- De auditlog moet achteraf kunnen aantonen welke gegevens van welke onderneming zijn geraakt.

## 10. Ontwikkelproces

- De tien ontwikkelregels in [`CLAUDE.md`](../CLAUDE.md) gelden voor elke wijziging.
- Wijzigingen aan authenticatie, autorisatie, tenantisolatie, bestanden, facturatie en migraties krijgen een beoordeling door een tweede paar ogen.
- De verplichte isolatietests draaien in CI bij elke wijziging en blokkeren samenvoegen als ze falen.
- Ontwikkel- en testomgevingen bevatten geen echte klantgegevens. Testgegevens zijn verzonnen.
- Productiegegevens worden niet gekopieerd naar een andere omgeving.
- Vóór de eerste productiegang: een onafhankelijke beveiligingstoets van in ieder geval tenantisolatie, bestandstoegang en authenticatie.

## 11. Controlelijst vóór productie

- [ ] Verwerkersovereenkomst beschikbaar en getekend door de eerste onderneming.
- [ ] DPIA uitgevoerd.
- [ ] Privacyverklaring voor het platform en een sjabloon voor ondernemingen.
- [ ] Toestemmingsteksten vastgesteld en van een versie voorzien.
- [ ] Lijst van subverwerkers met locatie van verwerking.
- [ ] Bewaartermijnen vastgesteld (D-112) en technisch ingericht.
- [ ] Export en verwijdering getest van begin tot eind, inclusief bestanden.
- [ ] Draaiboek datalekken opgesteld.
- [ ] Isolatietests slagen; onafhankelijke beveiligingstoets uitgevoerd.
- [ ] Hersteltest van backups geslaagd; zie [INFRASTRUCTURE.md](INFRASTRUCTURE.md).

## 12. Open punten

- Bewaartermijnen per soort gegeven (D-112).
- Versleuteling op veldniveau: niet in de MVP (D-131); opnieuw toetsen bij de DPIA vóór productie.
- Behandeling van berichten bij een verwijderverzoek (P8).
- Minderjarige klanten.
- Concrete e-mail- en pushleveranciers en waar zij gegevens verwerken. E-mail gaat via Vimexx over SMTP (D-110); verwerkersovereenkomst, SPF, DKIM en DMARC vóór productie. Pushleveranciers zijn nog open.

## 13. Zoals gebouwd (P2.2): klantdossiers

- **Toestemmingen.** Een klantaccount ontstaat alleen na toestemming voor `health_data_processing` en `privacy_statement` op de actuele tekstversie (`2026-12-concept-1`, concept; vaststelling door opdrachtgever en jurist blijft nodig). `progress_photos` is optioneel. Elke toestemming bewaart type, versie, tijdstip en bron; intrekken is eenmalig en laat de historie staan.
- **Audit van inzien.** Het inzien van een dossier, notities, intake en documenten wordt vastgelegd (`crm.client.viewed`, `crm.notes.viewed`, `crm.intake.viewed`, `crm.document.viewed`), met id's en zonder inhoud of persoonsgegevens. Een geweigerde documenttoegang schrijft een beveiligingsgebeurtenis.
- **Documenten.** Alleen via de CRM-endpoints, scan verplicht (ClamAV), kortlevende ondertekende URL na autorisatie; de algemene Files-routes geven nooit toegang tot `client_document`. Verborgen of gearchiveerde documenten zijn voor de klant 404.
- **Platform.** Geen enkele database-grant op CRM-tabellen voor de platformrol.
- **Export en wissen.** Export: `ClientDataPort` (`CrmPrivacyService.exportClient`). Wissen is onomkeerbaar en heeft bewust geen API-pad: alleen de worker (`livcoach_worker`) mag `crm_erase_client` uitvoeren, via `WorkerDatabase.eraseCrmClient`. De functie wist alle CRM-gegevens van één klant en markeert de bestanden als verwijderd met een purge-event, zodat de bestaande opruimjob de objecten uit de opslag haalt (end-to-end getest). De Privacy-module en `data_deletion_jobs` die dit aanroepen volgen in P2.5; de AVG-basis (grondslag, verwerkersovereenkomst, DPIA, bewaartermijnen) is nog niet afgerond.

## 14. Zoals gebouwd (P2.5): export en verwijdering (D-136)

- **Export.** `POST /privacy/clients/:id/exports` (recht `privacy.export.request`, Idempotency-Key) maakt een job `queued`; de API-proces bouwt de ZIP (`data.json` uit alle `ClientDataPort`-implementaties, `samenvatting.html` met CSP-meta zonder script en volledig ge-escaped, `documenten/NNN-<naam>` voor elk beschikbaar klantdocument). Het resultaat is een `file_asset` met purpose `privacy_export` in private opslag. Downloaden via `POST /privacy/exports/:id/download-url` (ondertekende GET van 60 s, elke uitgifte in de auditlog). Een worker zet na 7 dagen de status op `expired` en verwijdert het bestand (`PRIVACY_EXPORT_TTL_SECONDS`). Eén actieve export per klant (409 `export_in_progress`).
- **Verwijdering.** `POST /privacy/clients/:id/deletions` met `confirmName` (recht `privacy.deletion.request`): klant niet gearchiveerd geeft 409 `client_not_archived`, afwijkende naam 422 `confirmation_mismatch`. Status `scheduled` met `execute_after` = nu + 7 dagen (`PRIVACY_DELETION_DELAY_SECONDS`); annuleren kan tot de uitvoering (`cancelled`). Een andere onderneming krijgt 404.
- **Uitvoering.** De worker (`runPrivacyTick`, interval `PRIVACY_POLL_MS`) claimt met `privacy_claim_deletion_job` (`FOR UPDATE SKIP LOCKED`) en voert `privacy_execute_deletion_job` uit in één transactie: eerst `scheduling_erase_client`, dan `crm_erase_client`, dan pseudonimisering van de auditlog en een regel in `data_erasure_ledger`. Faalt dit, dan rolt alles terug en markeert `privacy_fail_deletion_job` de job `failed` (foutcode, nieuwe poging, maximaal 5). Een klant die intussen is hersteld, breekt de uitvoering af (`cancelled`, `client_not_archived`).
- **Klaar pas als de bestanden weg zijn.** Na de uitvoering staat de job op `purging`. `privacy_finalize_deletion_jobs` zet hem op `completed` zodra alle bestanden van de klant `purged_at` hebben (de purge-worker heeft de objecten dus echt verwijderd) en ruimt dan de bijbehorende rijen op.
- **Audit.** In dezelfde transactie vervangt `privacy_pseudonymize_client_audit` de klant-id in `audit_logs` (en `security_events`) door `00000000-0000-0000-0000-000000000000` en neutraliseert id, e-mail en naam in metadata. De append-only-trigger staat dit alleen toe aan de eigenaarsrol binnen die functie (sessievlag) en alleen voor `target_id` en `metadata`. Elke aanvraag, uitgifte, annulering en uitvoering is zelf een auditregel (`privacy.export.requested`, `privacy.deletion.requested|cancelled|executed|failed|aborted|completed`, `privacy.export.expired`).
- **Lijst van uitgevoerde verwijderingen (§8).** `data_erasure_ledger`: job, onderneming, tijdstip, aantallen en `client_ref` = sha256 van `onderneming:klant`; geen persoonsgegevens. Bedoeld om na een backuprestore opnieuw toe te passen; die herhaalprocedure zelf is nog niet gebouwd.
- **Rollen.** `livcoach_app`: alleen aanvragen, lezen en annuleren; geen uitvoerrechten. Alleen `livcoach_worker` mag de claim-, uitvoer-, fail-, finalize- en expire-functies uitvoeren; `livcoach_platform` heeft geen enkele grant op de privacytabellen.
- **Nog niet.** Facturen en voedings- of trainingsdata zijn er nog niet (latere fases moeten hun poort en wisfunctie aansluiten); herstelprocedure uit het ledger; bewaartermijnen voor het ledger en de auditlog (D-112); export voor de klant zelf (zelfbediening) en export voor een stoppende onderneming.

## 15. Ontwerp (P3.1): oefeningendatabase

Status: gebouwd in P3.1.

**Persoonsgegevens van klanten: geen.** De tabellen `exercises`, `exercise_media`, `exercise_muscle_groups`, `exercise_equipment` en `exercise_alternatives` bevatten uitsluitend bibliotheekinhoud van de onderneming (naam, instructies, classificatie, media) en verwijzen nergens naar `clients` of een klantaccount. Een gemengde tabel bevat per regel nooit persoonsgegevens (D-065, [DATABASE_DESIGN.md](DATABASE_DESIGN.md) §3.4). Daarom:

- **Export (D-124, D-136):** P3.1 voegt geen onderdeel toe aan de `ClientDataPort`s; een klantexport bevat de bibliotheek niet. Een oefening die in een schema van de klant voorkomt, hoort bij de export van P3.2 en P3.3 (het schema en de registraties, met de naamsnapshot), niet bij P3.1.
- **Wissen:** er is niets te wissen per klant. `crm_erase_client` en `scheduling_erase_client` hoeven niet te veranderen, en de volgorde van de wisfuncties blijft gelijk. Een klantverwijdering wist dus nooit een oefening (de oefening is van de onderneming); de registraties die ernaar verwijzen (P3.3) vallen wel onder het wissen, met een samengestelde FK die van de registratie naar de oefening wijst, nooit andersom.
- **Trainersgegevens:** `created_by` verwijst naar een `users`-rij van het personeel. Dat is een interne verwijzing (geen e-mail of naam in de bibliotheek) en valt onder het bestaande accountbeleid: accounts worden geblokkeerd of gearchiveerd, niet fysiek verwijderd (zie [IDENTITY_ACCESS.md](IDENTITY_ACCESS.md)).

**Restrisico's en maatregelen.**

- *Vrije tekst.* `instructions`, `caption` en `note` zijn vrije tekst van de trainer. De opdracht in de interface en de documentatie is: geen namen of gezondheidsgegevens van klanten in de bibliotheek ("bij de knieklachten van meneer X" hoort in `crm.notes`). Dit is een gebruikersinstructie, geen technische afdwinging; de velden zijn daarom niet voorzien van auditlogging van de inhoud (het auditlog bevat identifiers, geen tekst).
- *Media.* Beeld en video kunnen een persoon tonen (de trainer of een model). Media zijn bedoeld als demonstratie en worden alleen via een ondertekende URL na autorisatie geleverd (geen publieke bucket, D-030, D-133). De inhoud van een upload kan niet automatisch worden beoordeeld; de trainer is verantwoordelijk voor toestemming van wie in beeld is. Klantopnamen in de bibliotheek zijn niet toegestaan; wie een klant wil filmen, gebruikt het klantdossier (documenten).
- *Bestandstoegang.* Doel `exercise_media`: dezelfde keten als elk bestand (§4): ondertekende upload, typecontrole op magic bytes, ClamAV (D-132), `available` pas na `clean`, grootte begrensd (D-140), geen publieke URL, niet bereikbaar via de algemene Files-endpoints, ophalen alleen via Training met `training.exercises.read` en een auditregel. Bij het verwijderen van een mediaregel wordt het bestand als verwijderd gemarkeerd en door de purge-worker uit de opslag gehaald.
- *Bewaren.* Oefeningen worden gearchiveerd, niet verwijderd (ontwikkelregel 7); media van een gearchiveerde oefening blijven bewaard zolang de oefening bestaat. D-112 (bewaartermijnen) geldt hiervoor niet: er zijn geen persoonsgegevens.
- *Onderneming beëindigen.* Bij het sluiten van een onderneming gelden de regels van [DECISIONS.md](DECISIONS.md) D-112; de bibliotheek is bedrijfsgegeven van de onderneming zelf.

## 16. Ontwerp (P3.2): trainingsschema's en templates

Status: ontwerp, nog niet gebouwd. De conclusie hieronder volgt uit D-144 (schema niet aan één klant gebonden, vastgesteld 2026-12-11).2.

**Persoonsgegevens van klanten: structureel geen.** De tabellen `workout_templates`, `workout_plans`, `workout_plan_versions`, `workout_days`, `workout_exercises` en `workout_sets` bevatten werkmateriaal van de onderneming (naam, voorschrift, notities) en verwijzen nergens naar `clients` of een klantaccount. Het verband tussen een klant en een schema ontstaat pas bij de toewijzing in P3.3. Het voorschrift zelf (sets, gewichten) is, los van een persoon, geen persoonsgegeven. Daarom:

- **Export (D-124, D-136):** P3.2 voegt niets toe aan de `ClientDataPort`s. De export van P3.3 neemt per klant op: de toewijzingen, de gepubliceerde versie(s) waarnaar ze verwijzen (inhoud met de naamsnapshots; dat is wat de klant heeft gekregen) en de registraties. De schema-inhoud is dan onderdeel van `data.json`, niet van een aparte schematabel-export.
- **Wissen:** er is in P3.2 niets per klant te wissen; `crm_erase_client` en `scheduling_erase_client` veranderen niet. Een klantverwijdering wist nooit een schema, template of versie, want die zijn van de onderneming en kunnen door meerdere klanten worden gebruikt; in P3.3 wist een nieuwe wisfunctie de toewijzing en de registraties van die klant (de toewijzing verwijst naar de versie, nooit andersom, zodat de versie overleeft). De volgorde in de wisketen wordt bij P3.3 vastgelegd.
- **Trainersgegevens:** `created_by` en `published_by` verwijzen naar `users` van het personeel (interne verwijzing, accounts worden geblokkeerd of gearchiveerd, niet verwijderd). Het auditlog bevat identifiers, geen inhoud.

**Restrisico's en maatregelen.**

- *Vrije tekst.* `name`, `description`, `change_note` en de `notes` van dagen en oefeningen zijn vrije tekst van de trainer. De instructie in interface en documentatie: geen namen of gezondheidsgegevens van klanten in schema's en templates ("Schema voor Jan, knieklachten" hoort bij het klantdossier of de notities in CRM). Dit is een gebruikersinstructie, geen technische afdwinging. Het risico is groter dan bij de oefeningenbibliotheek: een schema wordt in de praktijk **voor één klant** gemaakt (kopie van een template, daarna aangepast), en een trainer kan daar een persoonlijke toelichting in zetten. Zodra zo'n versie aan een klant is toegewezen, bevat ze mogelijk gezondheidsgegevens (bijzondere persoonsgegevens, D-131: bescherming via versleutelde opslag, RLS, rechten en audit).
- *Aandachtspunt voor het ontwerp van P3.3 (nog geen besluit):* hoe wordt de inhoud van een versie behandeld die alleen aan de te wissen klant is toegewezen, als ze persoonlijke notities kan bevatten? Mogelijkheden: de wisfunctie verwijdert een versie en het bijbehorende schema als ze uitsluitend aan die klant hangen, of de notities zijn bij de toewijzing te scheiden van de herbruikbare inhoud. Dit vraagt een eigen voorstel (nieuw D-nummer) bij het ontwerp van P3.3 en een afweging met de onveranderlijkheid van gepubliceerde versies (regel 7 en D-014 tegenover het wisrecht); het is hier bewust niet beslist.
- *Toegang.* Schema's zijn alleen voor personeel met `training.plans.read|write`; geen klant- en geen platformroute (D-016, D-061, D-111); de platformrol heeft geen grants. Geen bestanden, dus geen uploadketen.
- *Bewaren.* Schema's en templates worden gearchiveerd, niet verwijderd (regel 7); gepubliceerde versies zijn onveranderlijk. D-112 (bewaartermijnen) geldt voor P3.2 niet zolang er geen persoonsgegevens in staan; voor de toegewezen schema's wordt het in P3.3 opnieuw getoetst.
- *Onderneming beëindigen.* Zoals bij de bibliotheek: D-112; schema's zijn bedrijfsgegeven van de onderneming zelf.
