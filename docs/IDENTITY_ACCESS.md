# Identiteit en toegang

Dit document beschrijft hoe accounts, inloggen, sessies, rollen en rechten werken in LivCoach. Het is een ontwerp voor fase P1. Onderdelen die verder gaan dan de bron zijn voorstellen; hun nummer verwijst naar [DECISIONS.md](DECISIONS.md).

Bron: [bron/PRODUCTFUNDAMENT.md](bron/PRODUCTFUNDAMENT.md), hoofdstukken 1.1, 2 en 4.1. De tabellen staan in [DATABASE_DESIGN.md](DATABASE_DESIGN.md) §4 en §11.

## 1. Uitgangspunten

- Een account hoort bij precies één onderneming (D-003). Er bestaat geen account boven of buiten een onderneming, met uitzondering van platformbeheerders (§8).
- Identiteit wordt zelf gebouwd op PostgreSQL (D-027). Er is geen externe identiteitsdienst.
- Toegang wordt in lagen gecontroleerd. Elke laag gaat ervan uit dat de laag ervoor kan falen.
- De onderneming van een request komt altijd uit de geverifieerde sessie, nooit uit invoer van de client.

## 2. Accountmodel

| Soort | Tabel | Hoort bij | Ontstaat door |
|---|---|---|---|
| Eigenaar van een onderneming | `users` | Eén onderneming | Aanmaken van de onderneming in de Control Plane |
| Trainer | `users` | Eén onderneming | Uitnodiging door de eigenaar |
| Klant | `users` + `clients` | Eén onderneming | Uitnodiging door de trainer |
| Platformbeheerder | `platform_admins` | Het platform | Handmatig, door een bestaande platformbeheerder |

Gevolgen van afzonderlijke accounts:

- Hetzelfde e-mailadres mag bij meerdere ondernemingen bestaan. Het zijn dan losse accounts met elk een eigen wachtwoord, eigen sessies en een eigen dossier.
- Uniciteit geldt op `(tenant_id, email_normalized)`. Normaliseren betekent: witruimte verwijderen en omzetten naar kleine letters. Er wordt niets anders herschreven.
- Er is geen functie om accounts te koppelen, samen te voegen of naar een andere onderneming te verplaatsen.
- Een klant die bij twee coaches traint, logt in de app in bij één van beide en moet uitloggen om naar de andere te gaan. De app toont nooit gegevens van twee ondernemingen tegelijk.

## 3. Bepalen van de onderneming bij het inloggen (D-060)

Omdat een e-mailadres niet uniek is over het platform, moet vóór het inloggen vaststaan om welke onderneming het gaat. De bron lost dit niet op; dit is het voorstel.

| Kanaal | Hoe de onderneming wordt bepaald |
|---|---|
| Mobiele app, eerste keer | De klant opent de uitnodigingslink. De link bevat een eenmalig token; de app haalt daarmee de onderneming op en bewaart die op het apparaat. |
| Mobiele app, zonder link | De klant voert de ondernemingscode in (`tenants.login_code`), een korte code die de trainer kan doorgeven. |
| Mobiele app, daarna | De onderneming staat op het apparaat. Het inlogscherm toont naam en huisstijl van de onderneming en vraagt alleen e-mailadres en wachtwoord. |
| Trainer Web | Een subdomein per onderneming, bijvoorbeeld `gerr.<platformdomein>` (D-081). Het subdomein volgt uit `tenants.slug`. Voorlopig domein: `<slug>.livcoach.knowtech.nl` (D-101). Slugs die botsen met een vaste hostnaam (`admin`, `api`, `www`, `app`, `mail`, `static`) zijn gereserveerd. |
| Control Plane | Eigen adres, alleen voor platformbeheerders. |

Regels:

- Het opzoeken van een onderneming geeft alleen naam, status en openbare huisstijl terug. Het is begrensd met rate limiting, zodat codes niet zijn af te lopen.
- Er bestaat geen functie "bij welke ondernemingen heeft dit e-mailadres een account". Die zou een centrale identiteit zijn en lekt bovendien waar iemand klant is.
- Een inlogpoging met de juiste gegevens bij de verkeerde onderneming faalt met dezelfde melding als een fout wachtwoord.
- Van onderneming wisselen in de app betekent uitloggen, lokale gegevens wissen en opnieuw een onderneming kiezen.

## 4. Authenticatie

| Onderwerp | Regel |
|---|---|
| Wachtwoordopslag | Argon2id met parameters volgens de actuele OWASP-aanbeveling (D-067). De parameters staan in configuratie, zodat ze kunnen worden verzwaard; een hash wordt bij een geslaagde login opnieuw berekend als de parameters zijn gewijzigd. |
| Wachtwoordeisen | Minimale lengte en controle tegen een lijst van gelekte wachtwoorden. Geen verplichte tekensoorten, geen verplichte periodieke wijziging. |
| Foutmeldingen | Eén neutrale melding voor onbekend account, fout wachtwoord en geblokkeerd account. Ook wachtwoordherstel bevestigt niet of een adres bestaat. |
| Brute force | Rate limiting per onderneming + e-mailadres en per IP-adres, met oplopende vertraging. Tellers staan in Redis. |
| Wachtwoordherstel | Eenmalig token, alleen de hash opgeslagen (`password_reset_tokens`), korte geldigheid, geldig binnen één onderneming. Na gebruik worden alle sessies van het account ingetrokken. |
| Tweestapsverificatie | TOTP. Verplicht voor platformbeheerders, beschikbaar voor eigenaren en trainers (D-069). Herstelcodes worden gehasht opgeslagen. |
| Geblokkeerde onderneming | Bij status `suspended` of `closed` kan niemand van die onderneming inloggen en worden bestaande sessies geweigerd. |

## 5. Sessies (D-066)

- Na inloggen krijgt de client een **toegangstoken** met korte levensduur en een **verversingstoken** met lange levensduur.
- Het toegangstoken is ondertekend en bevat `user_id`, `tenant_id`, `session_id` en het soort account. Het bevat geen rollen of rechten; die worden per request opgehaald en kort gecachet, zodat een ingetrokken recht snel effect heeft.
- Het verversingstoken is een willekeurige waarde. Alleen de hash staat in `user_sessions`. Bij elk gebruik wordt het vervangen (rotatie). Wordt een al gebruikt token opnieuw aangeboden, dan geldt dat als diefstal: de hele sessie wordt ingetrokken en er komt een `security_events`-rij.
- Web: beide tokens in `HttpOnly`, `Secure`, `SameSite`-cookies, met bescherming tegen CSRF op wijzigende verzoeken. Mobiel: in de beveiligde opslag van het besturingssysteem.
- Een gebruiker ziet zijn actieve sessies en kan ze intrekken. Een eigenaar kan de sessies van een account binnen de eigen onderneming intrekken.
- Sessies worden ingetrokken bij wachtwoordwijziging, bij deactiveren van het account en bij blokkeren van de onderneming.
- WebSocket-verbindingen authenticeren met hetzelfde toegangstoken en worden verbroken zodra de sessie is ingetrokken.

## 6. Uitnodigen en levensloop van een account (D-068)

Er is geen zelfregistratie. Dat volgt uit de intake: klanten komen binnen na persoonlijk contact.

1. De trainer maakt een klantdossier aan (`clients`). Het dossier bestaat zonder account.
2. De trainer verstuurt een uitnodiging. Er ontstaat een rij in `tenant_invitations` met een gehasht token en een vervaldatum.
3. De klant opent de link, kiest een wachtwoord en geeft de vereiste toestemmingen (`client_consents`).
4. Het account wordt aangemaakt en aan het dossier gekoppeld (`clients.user_id`). De uitnodiging is daarna niet meer bruikbaar.

Verder:

- Een uitnodiging kan opnieuw worden verstuurd of ingetrokken. Een verlopen uitnodiging geeft geen informatie over de onderneming prijs.
- Deactiveren van een account blokkeert de toegang maar laat het dossier intact. Verwijderen van gegevens is een apart proces; zie [SECURITY_PRIVACY.md](SECURITY_PRIVACY.md).
- De eerste eigenaar van een onderneming wordt op dezelfde manier uitgenodigd vanuit de Control Plane.

## 7. Autorisatie

### 7.1 Lagen

Elke request doorloopt deze controles in volgorde. Faalt er één, dan stopt de request.

| Laag | Vraag | Waar |
|---|---|---|
| 1. Authenticatie | Is de sessie geldig en niet ingetrokken? | Globale guard |
| 2. Onderneming | Is de onderneming actief? | Globale guard |
| 3. Module | Staat de module voor deze onderneming aan? | Guard per controller, op basis van `module_entitlements` |
| 4. Recht | Heeft een rol van deze gebruiker het vereiste recht? | Guard per endpoint (RBAC) |
| 5. Object | Mag deze gebruiker dít object zien of wijzigen? | Policy in de module |
| 6. Database | Hoort de rij bij deze onderneming? | RLS |

Regels:

- Elk endpoint declareert zijn module en zijn vereiste recht. Een endpoint zonder declaratie wordt geweigerd; een test bewaakt dat er geen endpoint zonder declaratie bestaat.
- Een uitgeschakelde module (laag 3) weigert alle endpoints van die module, ook voor de eigenaar (D-010). De gegevens blijven bewaard en worden weer bereikbaar als de module wordt ingeschakeld.
- Een object van een andere onderneming opvragen geeft "niet gevonden", niet "geen toegang". Zo lekt het bestaan van een id niet.
- Laag 5 is de plek voor regels als: een klant ziet alleen zijn eigen dossier; een klant ziet alleen voortgang die de trainer zichtbaar heeft gemaakt (D-011); een klant ziet alleen goedgekeurde maaltijdalternatieven (D-009).
- De frontend verbergt wat een gebruiker niet mag, maar dat is weergave. De beslissing ligt altijd bij de backend (ontwikkelregel 5).

### 7.2 Rollen

Bij het aanmaken van een onderneming ontstaan drie systeemrollen. Ze zijn niet te verwijderen.

| Rol | Sleutel | Bedoeld voor |
|---|---|---|
| Eigenaar | `owner` | Alle rechten binnen de onderneming, inclusief instellingen, modules, huisstijl, facturatie en accounts. |
| Trainer | `trainer` | Klanten, training, voeding, voortgang, berichten, planning. Geen instellingen van de onderneming. |
| Klant | `client` | Alleen eigen gegevens, binnen de zichtbaarheid die de trainer instelt. |

Coaching by Gerr heeft één persoon die eigenaar en trainer tegelijk is. Die krijgt beide rollen. Het model ondersteunt meerdere trainers, maar de functionaliteit daarvoor is uitgesteld (D-018, D-113). Eigen rollen samenstellen is in de MVP niet nodig; de tabellen laten het toe.

### 7.3 Rechten

- Een recht heeft de vorm `module.onderwerp.actie`, bijvoorbeeld `crm.clients.read`, `training.plans.write`, `finance.invoices.issue`.
- De lijst is vast en wordt beheerd via migraties (`permissions`). Een onderneming kan geen rechten verzinnen.
- Rechten met financiële of onomkeerbare gevolgen zijn afzonderlijk: `finance.invoices.issue`, `finance.credit_notes.create`, `privacy.deletion.execute`.
- De volledige lijst per module wordt opgesteld in de fase die de module bouwt en in dit document bijgewerkt.

### 7.4 Module-entitlements

Een module is voor een onderneming bruikbaar als aan beide voorwaarden is voldaan:

1. Het abonnement staat de module toe (ingesteld vanuit de Control Plane).
2. De onderneming heeft de module niet zelf uitgeschakeld.

De modulesleutels volgen de backendmodules: `crm`, `training`, `nutrition`, `progress`, `communication`, `scheduling`, `finance`, `integrations`. De navigatie in web en app wordt opgebouwd uit dezelfde gegevens als de guards gebruiken, zodat menu en toegang niet uit elkaar kunnen lopen.

## 8. Platformbeheerders (D-061)

- Platformbeheerders staan in `platform_admins`, niet in `users`. Ze hebben geen `tenant_id` en kunnen niet inloggen in Trainer Web of de app.
- Ze loggen in op de Control Plane, met verplichte tweestapsverificatie en kortere sessies dan gewone gebruikers.
- De Control Plane gebruikt de databaserol `livcoach_platform`. Die rol heeft geen rechten op de tabellen met dossier-, trainings-, voedings-, voortgangs-, communicatie- en financiële gegevens van ondernemingen. De beperking uit D-016 is daarmee technisch afgedwongen en hangt niet af van applicatiecode.
- Wat een platformbeheerder wel kan: ondernemingen aanmaken, activeren en blokkeren; abonnement en modules instellen; de eerste eigenaar uitnodigen; accounts van een onderneming blokkeren of een wachtwoordherstel in gang zetten; technische status en auditgegevens inzien.
- Wat niet kan: klantdossiers, schema's, metingen, foto's, berichten of facturen van een onderneming lezen.
- Tijdelijke ondersteuningstoegang tot een dossier bestaat niet en wordt niet gebouwd (D-111). Ondersteuning op inhoud loopt via de onderneming zelf.
- Elke handeling van een platformbeheerder komt in `audit_logs`.

## 9. Vastlegging

Deze gebeurtenissen worden altijd vastgelegd, in `audit_logs` of `security_events`:

- Geslaagde en mislukte logins, uitloggen, intrekken van sessies.
- Wachtwoordwijziging en wachtwoordherstel.
- Hergebruik van een verversingstoken.
- Uitnodigen, activeren en deactiveren van accounts.
- Wijzigen van rollen en van module-instellingen.
- Geweigerde toegang op laag 3, 4 of 5.
- Alle handelingen in de Control Plane.

Wachtwoorden, tokens en inhoud van dossiers komen nooit in logs.

## 10. Verplichte tests

Uit de roadmap, onderdeel tenantisolatie. Fase P1 is pas gereed als deze slagen met twee ondernemingen in dezelfde database:

- Gebruiker A kan geen klant van onderneming B opvragen, ook niet met een geldige id van B.
- Gebruiker A kan geen bestand van onderneming B openen, ook niet met een geldige bestands-id.
- Een request met een gemanipuleerde `tenant_id` in pad, query of body heeft geen effect.
- Een query zonder tenantcontext geeft geen rijen terug.
- Een query met de context van A geeft geen rijen van B terug, rechtstreeks op de database getest met de rol `livcoach_app`.
- Hetzelfde e-mailadres kan bij A en B bestaan met verschillende wachtwoorden; inloggen bij A met het wachtwoord van B faalt.
- Een uitgeschakelde module weigert alle bijbehorende endpoints.
- De rol `livcoach_platform` kan geen rij uit `clients` lezen.

## 11. Open punten

- Definitief domein (D-101); voorlopig `livcoach.knowtech.nl`.
- Of tweestapsverificatie voor eigenaren verplicht wordt in plaats van beschikbaar.
- Levensduur van tokens en sessies: vast te stellen bij de bouw in P1, met kortere waarden voor de Control Plane.
- Inloggen met passkeys als latere uitbreiding.
