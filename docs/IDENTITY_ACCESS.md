# Identiteit en toegang

Dit document beschrijft hoe accounts, inloggen, sessies, rollen en rechten werken in LivCoach. Het is een ontwerp voor fase P1; §12 beschrijft wat er in P1.2 is gebouwd. Onderdelen die verder gaan dan de bron zijn voorstellen; hun nummer verwijst naar [DECISIONS.md](DECISIONS.md).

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
- Web: beide tokens in `HttpOnly`, `Secure`, `SameSite`-cookies, met bescherming tegen CSRF op wijzigende verzoeken (ontwerp: §14). Mobiel: in de beveiligde opslag van het besturingssysteem, met `Authorization: Bearer`.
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
- CRM (P2.2) staat in §15; pakketten en afspraken (P2.3) in §16.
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
- Technisch (P1.2, zie [DATABASE_DESIGN.md](DATABASE_DESIGN.md) §3.1): `livcoach_platform` leest van `users` alleen id, onderneming, e-mailadres, status en tijdstempels, en mag alleen `status` wijzigen (account blokkeren); van `user_sessions` leest het geen tokenhashes en mag het alleen `revoked_at` en `revoked_reason` zetten; het kan `audit_logs` en `security_events` lezen en toevoegen. Een wachtwoordherstel in gang zetten gebeurt via de interface van Identity (uitnodiging en herstel schrijven in de outbox van de onderneming), niet met directe toegang tot tokentabellen; dat endpoint volgt met de Control Plane.
- Wat een platformbeheerder wel kan: ondernemingen aanmaken, activeren en blokkeren; abonnement en modules instellen; de eerste eigenaar uitnodigen; accounts van een onderneming blokkeren of een wachtwoordherstel in gang zetten; technische status en auditgegevens inzien.
- Wat niet kan: klantdossiers, schema's, metingen, foto's, berichten of facturen van een onderneming lezen.
- *P2.1:* ook het logo loopt via `livcoach_platform`, met alleen een policy op bestanden met doel `tenant_logo` en geen enkele grant op `file_access_grants` (D-133). Een architectuurtest faalt als een platformroute `APP_DATABASE` gebruikt. *P2.1b:* de drie oudere paden zijn verplaatst en de lijst bekende schuld is leeg: wachtwoordherstel vanuit de Control Plane loopt via de `SECURITY DEFINER`-functie `platform_start_password_reset` (het token wordt in de API gemaakt, alleen de hash gaat de database in; het mail-event met versleuteld geheim wordt in dezelfde transactie geschreven; een niet-actieve onderneming of een niet-actief account wordt geweigerd); de uitnodiging van de eerste eigenaar gebruikt `OwnerInvitationService` (zonder database) en `provision_owner_invitation`; het ongeldig maken van de entitlement-cache gebruikt `EntitlementCache` (alleen Redis). De tenantvarianten (`PasswordResetService.request`, `InvitationService`, `EntitlementService`) blijven `APP_DATABASE` gebruiken.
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
- Levensduur van tokens en sessies: vastgesteld in P1.2, zie §12.2. Bij de eerste productie-uitrol te toetsen aan het gebruik.
- Cookie- en CSRF-modus: gebouwd in P1.4, zie §14. Open: de Trainer Web-schermen zelf (P2) en de keuze om de proxy per tenantsubdomein via de ingress te laten lopen (§14.1).
- Herstelcodes voor TOTP en TOTP voor eigenaren en trainers (D-069, "beschikbaar"): niet gebouwd in P1.2; een platformbeheerder die zijn authenticator kwijt is, wordt opnieuw aangemaakt via het CLI-script.
- Grotere lijst met gelekte wachtwoorden (§12.3): de meegeleverde startlijst is beperkt.
- Inloggen met passkeys als latere uitbreiding.

## 12. Zoals gebouwd (P1.2)

Module Identity (`apps/api/src/modules/identity`), Platform-identity (`.../platform-identity`) en Audit (`.../audit`). Tabellen en rechten: [DATABASE_DESIGN.md](DATABASE_DESIGN.md) §3 en §4. RBAC-guards, `permissions` en `role_permissions` (laag 3 tot en met 5 van §7.1) volgen in P1.3; de globale guard doet laag 1 en 2.

### 12.1 Endpoints

Alle paden staan onder `/api/v1`. Standaard staan tokens in de response (bearer); met de header `X-Auth-Mode: cookie` staan ze in cookies (§14). Alles is beschermd tenzij gemarkeerd als openbaar; een endpoint zonder declaratie vraagt dus een geldig token.

| Methode en pad | Toegang | Doel |
|---|---|---|
| `POST /auth/tenant-lookup` | openbaar | `{ slug }` of `{ loginCode }`. Geeft `tenantId`, naam, primaire kleur en `branding` (afgeleide tokens, [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) §10), alleen voor een onderneming met status `active`; anders 404. |
| `POST /auth/login` | openbaar | `{ tenantId, email, password }`. Geeft `accessToken`, `refreshToken`, `expiresIn` en `user`. |
| `POST /auth/refresh` | openbaar | `{ refreshToken }`. Geeft een nieuw paar (rotatie). |
| `POST /auth/logout` | openbaar | `{ refreshToken }`. Trekt de sessie in; altijd 204. Werkt ook met een verlopen toegangstoken. |
| `GET /auth/me` | tenantgebruiker | `userId`, `tenantId`, `sessionId` uit het token. |
| `GET /auth/sessions`, `DELETE /auth/sessions/:id` | tenantgebruiker | Eigen actieve sessies; intrekken. Een sessie van een ander is 404. Een eigenaar die sessies van een ander account intrekt, volgt met RBAC (P1.3). |
| `POST /auth/password/change` | tenantgebruiker | `{ currentPassword, newPassword }`. Trekt alle sessies in, ook de huidige. |
| `GET /auth/invitations/:token` | openbaar | Onderneming, kleur, e-mailadres en vervaldatum van een bruikbare uitnodiging. Verlopen, gebruikt, ingetrokken of onbekend: 404 zonder informatie. |
| `POST /auth/invitations/accept` | openbaar | `{ token, password }`. Eenmalig, atomair. Maakt het account met de rol van de uitnodiging; daarna logt de klant in. Toestemmingen (`client_consents`) volgen met P2. |
| `POST /auth/password-reset/request` | openbaar | `{ tenantId, email }`. Altijd 202 met hetzelfde antwoord en een vaste ondergrens voor de responstijd. |
| `POST /auth/password-reset/confirm` | openbaar | `{ token, password }`. Eenmalig; trekt alle sessies in. Een te zwak wachtwoord verbruikt het token niet. |
| `POST /platform/auth/login` | openbaar | `{ email, password, totp }`; TOTP is verplicht. |
| `POST /platform/auth/refresh`, `POST /platform/auth/logout` | openbaar | Zoals voor tenantgebruikers, op de platformsessies. |
| `GET /platform/auth/me` | platformbeheerder | Identiteit uit het token. |

Uitnodigen heeft in P1.2 nog geen HTTP-endpoint (dat vraagt RBAC): `InvitationService.create` is de interface voor de Control Plane en CRM. De mail loopt via de outbox (§12.5). De eerste platformbeheerder wordt aangemaakt met `PLATFORM_ADMIN_PASSWORD=... pnpm --filter @livcoach/api platform-admin:create <e-mailadres>`; het script toont het TOTP-geheim één keer. Er is bewust geen endpoint voor.

Fouten hebben het bestaande formaat met een extra `code`: `invalid_credentials` (401, één melding voor onbekend account, fout wachtwoord, gedeactiveerd account, geblokkeerde onderneming en verkeerde onderneming), `unauthenticated` (401), `not_found` (404), `rate_limited` (429 met `Retry-After`), `weak_password` (422), `invalid_token` (400, herstel), `account_exists` (409, alleen bij uitnodigen en accepteren).

### 12.2 Tokens en levensduren

| Onderwerp | Tenantgebruiker | Platformbeheerder |
|---|---|---|
| Toegangstoken | JWT, HS256, **15 minuten** | JWT, HS256, **5 minuten** |
| Verversingstoken, rollend (inactiviteit) | **30 dagen**, bij elk gebruik verlengd | **2 uur** |
| Sessie, absoluut maximum | **90 dagen**, daarna opnieuw inloggen | **12 uur** |
| Wachtwoordherstel-token | **1 uur**, eenmalig | n.v.t. |
| Uitnodiging | **7 dagen**, eenmalig | n.v.t. |

Alle waarden staan in configuratie (`AUTH_*_TTL_SECONDS`, `.env.example`).

- **Toegangstoken.** Claims: `sub` (user_id of platform_admin_id), `tid` (tenant_id, ontbreekt bij platform), `sid` (session_id), `act` (`user` of `platform_admin`), `iss`, `aud`, `iat`, `exp`. Geen rollen of rechten. Elk actortype heeft een eigen ondertekeningsgeheim en een eigen `aud`, zodat een tenanttoken nooit op een platformroute werkt en omgekeerd. Alleen HS256 wordt geaccepteerd. Gekozen voor een geheim uit de omgeving (minimaal 32 bytes, beheerd zoals andere geheimen, D-078): API en WebSocket-gateway draaien in één proces en er is geen derde partij die moet verifiëren; asymmetrisch ondertekenen kan later zonder wijziging van het tokenformaat voor clients.
- **Controle per request.** Naast de handtekening controleert de globale guard in de database dat de sessie bestaat, niet is ingetrokken en niet is verlopen, dat het account `active` is en dat de onderneming `active` is. Een ingetrokken sessie, een gedeactiveerd account of een geblokkeerde onderneming werkt daarmee direct; een cache met invalidatie kan later.
- **Verversingstoken.** 256 bits willekeur. Tenant: `t1.<tenantId>.<sessionId>.<geheim>`; platform: `p1.<sessionId>.<geheim>`. De tenant staat in het token zodat de validatie binnen RLS van die onderneming loopt; het token is pas geldig als de SHA-256-hash van het geheim overeenkomt. In `user_sessions` staan alleen de hash van het huidige en van het vorige token.
- **Rotatie en hergebruik.** Elke verversing vervangt het token (compare-and-swap in de database). Een aangeboden token dat niet het huidige is, geldt als hergebruik: de hele sessie wordt ingetrokken (`revoked_reason = refresh_token_reuse`) en er komt een `security_events`-rij `refresh_token_reuse`. Dat geldt ook voor een tweede gelijktijdige verversing met hetzelfde token. Gekozen is de veilige variant: elk niet-huidig token binnen een bestaande sessie trekt die sessie in.
- **Herstel-token.** `<tenantId>.<geheim>`, alleen de hash staat in `password_reset_tokens`. Een nieuw verzoek laat eerdere tokens vervallen. **Uitnodigingstoken:** alleen het geheim; de onderneming volgt uit de opzoekfunctie.
- **Platform:** inloggen vraagt wachtwoord en TOTP (RFC 6238, 6 cijfers, 30 seconden, één stap klokverschil). Een code is eenmalig: de laatst gebruikte stap staat in `platform_admins.mfa_last_step`. Het TOTP-geheim staat alleen versleuteld in de database (AES-256-GCM, sleutel uit `MFA_ENCRYPTION_KEY`).

### 12.3 Wachtwoorden en brute force

- Argon2id (`@node-rs/argon2`), standaard 46 MiB, 1 iteratie, 1 lane (OWASP); parameters in `ARGON2_*`. Bij een geslaagde login wordt de hash opnieuw berekend als de parameters afwijken. Een onbekend account kost dezelfde rekentijd (verificatie tegen een dummyhash).
- Eisen: minimaal 12 tekens (code points), maximaal 128, geen verplichte tekensoorten, niet gelijk aan of afgeleid van het e-mailadres, niet in de lokale lijst met veelgebruikte en gelekte wachtwoorden (`common-passwords.ts`, uitbreidbaar met `COMMON_PASSWORD_FILE`). Gekozen voor een **lokale** lijst: een wachtwoord verlaat de server nooit en er is geen afhankelijkheid van een externe dienst. De meegeleverde lijst is een beperkte startlijst met een controle op basiswoorden ("Welkom2026!"); een grotere offline lijst moet nog worden toegevoegd.
- Rate limiting in Redis (vaste vensters met oplopende blokkade: elke overschrijding binnen 24 uur verdubbelt de blokkade, maximaal 1 uur; antwoord 429 met `Retry-After`). Sleutels bevatten een hash, nooit een e-mailadres. Standaardlimieten: login 10 per 15 minuten per onderneming + e-mailadres en 60 per IP; lookup 30 per IP; wachtwoordherstel 3 per uur per onderneming + e-mailadres en 20 per IP; accepteren van een uitnodiging 20 per IP; verversen 120 per IP; platformlogin 5 per account en 20 per IP. Alles configureerbaar (`RATE_LIMIT_*`). Overschrijdingen komen als `rate_limited` in `security_events` zodra de onderneming bekend is. Het client-IP volgt `req.ip`; achter een proxy is `TRUST_PROXY_HOPS` nodig, anders wordt `X-Forwarded-For` niet vertrouwd.

### 12.4 Vastlegging

Via de interface van de module Audit (`AuditService`): `audit_logs` voor `auth.login`, `auth.logout`, `auth.session.revoked`, `auth.password.changed`, `auth.password.reset`, `auth.password_reset.requested`, `user.invited`, `user.invitation.accepted`, `user.deactivated` en voor platformbeheerders `platform.auth.login`, `platform.auth.logout`, `platform.admin.created` (zonder `tenant_id`); `security_events` voor `login_failed` (met interne reden, nooit aan de client getoond), `login_blocked` (juiste gegevens bij een geblokkeerde onderneming), `refresh_token_reuse`, `rate_limited` en `platform_login_failed`. Een mislukte login voor een onbekende onderneming heeft geen rij waar die naartoe kan en wordt alleen door de rate limiter geteld. Metadata met sleutels als `password`, `token`, `secret` of `hash` wordt als vangnet weggelaten. Rollenwijzigingen, moduleinstellingen en geweigerde toegang op laag 3 tot en met 5 bestaan nog niet.

### 12.5 Mail

Uitnodigings- en herstelmails gaan via de outbox: de mail-gegevens (ontvanger, token) staan versleuteld (AES-256-GCM, `OUTBOX_SECRET_KEY`) in `outbox_events.payload.secret` en worden bij het markeren als verwerkt uit de database verwijderd; in Redis staat alleen het versleutelde pakket. De relay in `services/workers` zet een BullMQ-job met het event-id als `jobId`, de mailworker opent het geheim en roept de `MailPort` aan (SMTP-adapter, D-110). Links gebruiken `PUBLIC_BASE_URL` (voorlopig `https://livcoach.knowtech.nl`, lokaal `http://localhost:3000`): `/invitations/<token>` en `/reset-password?token=<token>`.

## 13. Zoals gebouwd (P1.3)

### 13.1 Rechten en standaardtoewijzing

Zeven rechten (tabel `permissions`, globaal, code `<module>.<resource>.<actie>`): `tenants.modules.manage`, `identity.invitations.read`, `identity.invitations.manage`, `identity.users.read`, `identity.roles.assign`, `identity.sessions.revoke`, `audit.logs.read`. Systeemrol `owner` krijgt alle zeven; `trainer` en `client` krijgen er geen (`create_system_roles` plus backfill voor bestaande tenants). *P2.1:* vier rechten erbij (`files.files.upload`, `files.files.read`, `files.files.read_all`, `files.grants.manage`), met dezelfde standaardtoewijzing: elf rechten in totaal.

### 13.2 Autorisatieketen

Globale guards in volgorde: authenticatie, actortype (`@PlatformOnly`), module-entitlement (`@RequiresModule` of `@NoModule`), recht (`@RequiresPermission` of `@AuthenticatedOnly`). Een route zonder geldige verklaring wordt geweigerd (fail closed); een test loopt alle routes langs. Weigeringen op laag 3 en 4 komen in `security_events`. Rechten worden 30 s en entitlements 60 s in Redis gecachet; wijzigingen verwijderen de sleutel direct en via de outbox (`subscriptions.entitlement.changed`).

### 13.3 Endpoints

Tenant: uitnodigingen (lijst, aanmaken, opnieuw versturen, intrekken), gebruikers, rollen toewijzen, sessies intrekken, `GET /tenant/modules`, `PUT /tenant/modules/:key`, `GET /tenant/audit-logs`. Platform (`/api/v1/platform`): tenants (aanmaken atomair, lijst, detail, activeren, blokkeren, sluiten; blokkeren en sluiten trekken sessies in), abonnementsplannen, abonnement en entitlements per tenant, accounts blokkeren of wachtwoordreset, audit en security_events. Elke platformactie wordt vastgelegd.

### 13.4 Idempotency-Key

Aanmaken van tenants en uitnodigingen vereist `Idempotency-Key`. Claim en antwoord staan in dezelfde transactie; gelijktijdige verzoeken wachten op de unieke index en krijgen hetzelfde antwoord. Zelfde sleutel met andere inhoud geeft 409. Bewaartermijn 24 uur.

## 14. Zoals gebouwd (P1.4): webmodus met cookies en CSRF (D-129)

### 14.1 Architectuur: browser naar API

De browser praat **uitsluitend met de eigen oorsprong** van de webapplicatie (Control Plane op `admin.<domein>`, Trainer Web op `<slug>.<domein>`). Een reverse proxy op die oorsprong stuurt `/api/v1/...` door naar de API. Voor `apps/admin` is dat een Next.js-rewrite (`next.config.ts`, alleen `/api/v1/platform/*`, doel uit `API_INTERNAL_URL` bij het bouwen); in productie kan de ingress `/api/v1/` op dezelfde host rechtstreeks naar de API routeren, wat dezelfde werking geeft zonder Next in het pad. Er is bewust **geen** Next-BFF die tokens vasthoudt of vertaalt: de proxy is transparant en ziet geen sessiegegevens. Gevolgen:

- Cookies zijn **host-only** (geen `Domain`): een cookie van `gerr.<domein>` bestaat niet op `jan.<domein>` of op `admin.<domein>`. Tenants zien elkaars sessie dus niet, ook niet door een fout in de applicatie.
- `SameSite=Strict` is bruikbaar, omdat elk API-verzoek van dezelfde oorsprong komt.
- CORS is voor de webapps niet nodig. Het staat wel aan voor geconfigureerde origins (`API_CORS_ORIGINS`: exacte vergelijking op schema, host en poort; één wildcardlabel zoals `https://*.<domein>` mag; nooit `*`) met `credentials: true` en de headers `Content-Type`, `Authorization`, `Idempotency-Key`, `X-CSRF-Token`, `X-Auth-Mode`. Elke andere origin krijgt geen CORS-headers.
- Alternatief dat is verworpen: de browser rechtstreeks naar `api.<domein>` laten praten (cross-origin, `SameSite=None` of een `Domain=.<domein>`-cookie dat door elk subdomein leesbaar is, en CORS met credentials voor alle tenantsubdomeinen). Het is minder veilig en vraagt meer configuratie.

### 14.2 Modus kiezen

De client kiest de modus per verzoek: `X-Auth-Mode: cookie` op `login`, `refresh` en `logout` (tenant en platform) zet de cookiemodus aan; zonder die header werkt alles als voorheen met tokens in de body (mobiel, API-clients, tests). Een andere waarde is 400. Op beveiligde routes geldt: `Authorization: Bearer` als die er is (en dan geen CSRF-controle: een andere site kan die header niet meesturen), anders het toegangscookie van het actortype van de route. Een tenantcookie werkt dus nooit op een platformroute en omgekeerd (eigen cookienamen, eigen geheim en `aud`).

### 14.3 Cookies

| Cookie | Inhoud | Attributen |
|---|---|---|
| `__Host-lc_at` / `__Host-lc_pat` | Toegangstoken (tenant / platform) | `HttpOnly; Secure; SameSite=Strict; Path=/`; `Max-Age` = levensduur toegangstoken |
| `__Secure-lc_rt` / `__Secure-lc_prt` | Verversingstoken | `HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth` resp. `/api/v1/platform/auth`; `Max-Age` = rollende levensduur |
| `__Host-lc_csrf` / `__Host-lc_pcsrf` | CSRF-token | `Secure; SameSite=Strict; Path=/`; **niet** HttpOnly (JavaScript leest het) |

- `__Host-` verbiedt `Domain` en eist `Path=/` en `Secure`: een sibling-subdomein kan het cookie niet overschrijven (cookie tossing). Het verversingstoken krijgt `__Secure-` met een beperkt pad: `__Host-` eist `Path=/`, en het verversingstoken hoort alleen naar de auth-endpoints te gaan. Dat de beperking op pad en niet op host steunt, is acceptabel omdat het cookie host-only is.
- `COOKIE_SECURE` staat standaard aan. Alleen lokaal over http (`COOKIE_SECURE=false`) vervallen `Secure` en de prefixen (browsers weigeren prefixen zonder `Secure`).
- Antwoorden van `/auth/...` krijgen `Cache-Control: no-store`.
- In de body van login, refresh en `me` staan in cookiemodus geen tokens; de client ziet ze nooit.

### 14.4 CSRF

Wijzigende verzoeken (`POST`, `PUT`, `PATCH`, `DELETE`) die met een cookie zijn geauthenticeerd, vragen om beide controles; `GET`, `HEAD` en `OPTIONS` hebben geen bijwerkingen en slaan ze over:

1. **Origin-controle.** `Origin` (zo niet aanwezig de oorsprong van `Referer`) moet overeenkomen met `API_CORS_ORIGINS`. Ontbreken beide, of is de waarde `null`, dan volgt 403 `csrf_origin`. Dezelfde controle geldt voor inloggen in cookiemodus (login-CSRF: een andere site kan geen sessie opdringen) en voor verversen en uitloggen.
2. **Dubbele verzending, gebonden aan de sessie.** Het CSRF-cookie bevat `nonce.HMAC-SHA256(CSRF_SECRET, "csrf.v1|actor|sessie-id|nonce")`. De client stuurt dezelfde waarde als `X-CSRF-Token`; de server eist gelijkheid met het cookie (constante tijd) én een geldige handtekening voor de sessie van het toegangstoken. Een aanvaller kan een eigen paar niet maken (geheim) en niet van een andere sessie lenen (sessie-id in de MAC), ook niet als hij het cookie zelf weet te zetten. Anders 403 `csrf_token`.

Elke weigering komt als `csrf_rejected` in `security_events`. Verversen en uitloggen in cookiemodus controleren Origin en CSRF-token tegen de sessie uit het verversingscookie; een CSRF-fout wist de cookies niet (het verzoek is niet van de gebruiker), een geweigerde verversing wel.

### 14.5 Verversen door een webclient

Het verversingstoken roteert en hergebruik trekt de sessie in (§12.2). De client (`@livcoach/api-client`) ververst daarom nooit parallel: binnen een tabblad is het één lopende verversing, tussen tabbladen serialiseert een Web Lock (`navigator.locks`) het, en een tabblad dat wacht, slaat de verversing over als een ander tabblad die net heeft gedaan (tijdstip in `localStorage`). Bij 401 volgt één verversing en één herhaling; lukt dat niet, dan gaat de gebruiker naar het inlogscherm met een melding.

### 14.6 Nieuwe endpoints en wijzigingen

| Pad | Toegang | Doel |
|---|---|---|
| `GET /platform/auth/me` | platform | Nu ook `email`. |
| `GET /tenant/branding` | elke tenantgebruiker | Eigen huisstijl met afgeleide tokens en versie ([DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) §10). |
| `PUT /platform/tenants/:id/branding` | platform | Primaire kleur wijzigen (422 bij onvoldoende contrast). |
| `POST /platform/branding/preview` | platform | Voorbeeld van afgeleide tokens, zonder opslaan. |
| `GET /platform/dashboard` | platform | Aantallen ondernemingen per status. |

`refreshToken` in de body van `refresh` en `logout` is optioneel (alleen vereist in bearer-modus, anders 400 `refresh_token_required`).

## 15. Zoals gebouwd (P2.2): CRM, klantuitnodiging en toestemmingen

**Rechten (negentien, migratie `..160200`).** Personeel: `crm.clients.read|write|invite`, `crm.goals.read|write`, `crm.preferences.read|write`, `crm.notes.read|write`, `crm.intakes.read|write`, `crm.documents.read|write`, `crm.consents.read|write`. Klant (alleen het eigen dossier): `crm.self.read`, `crm.self.intake`, `crm.self.documents`, `crm.self.consents`. Standaardtoewijzing: `owner` alle (dertig in totaal), `trainer` de vijftien personeelsrechten, `client` de vier `self`-rechten. `create_system_roles` is aangepast en een backfill kent ze toe aan bestaande ondernemingen. Alle routes onder `crm/` hebben `@RequiresModule('crm')` plus een recht.

**Objectbeleid (laag 5).** Het dossier staat in de URL voor personeel (`/crm/clients/:clientId/...`); een klant van een andere onderneming of een ontbrekend dossier geeft 404. De klant gebruikt `/crm/me/...`: het dossier volgt uit de sessie (`clients.user_id`), nooit uit invoer. De klant ziet profiel en doelen, eigen toestemmingen, documenten die de trainer voor de klant zichtbaar maakte en niet archiveerde, en de intake alleen als `intake_open_for_client`. Coachnotities en voorkeuren hebben geen klantroute (CL-04); een klant heeft geen personeelsrecht, dus 403.

**Klantuitnodiging (D-068).** `POST /crm/clients/:id/invitations` (recht `crm.clients.invite`, `Idempotency-Key`), `resend`, `DELETE`. Een uitnodiging hoort bij één dossier (`tenant_invitations.client_id`) en heeft rol `client`; de algemene personeelsroute weigert de rol `client`. Een gewijzigd e-mailadres of archiveren maakt openstaande uitnodigingen ongeldig. Het preview-endpoint toont de toestemmingsteksten. Bij accepteren zijn alle vereiste toestemmingen op de actuele versie verplicht, anders 422 `consent_required` en ontstaat geen account. In dezelfde transactie als het account koppelt de hook `clients.user_id` en legt `client_consents` vast (bron `invitation_accept`). Identity kent CRM niet: CRM registreert zich in de `InvitationHookRegistry`.

**Toestemmingen.** Typen en versies staan in `@livcoach/domain` (`CONSENT_DEFINITIONS`): `health_data_processing` (vereist), `privacy_statement` (vereist), `progress_photos` (optioneel), versie `2026-12-concept-1`. De teksten zijn concept en moeten door de opdrachtgever en een jurist worden vastgesteld. Vastleggen door de trainer (`trainer_recorded`) of de klant (`client_app`); intrekken schrijft audit en een outboxgebeurtenis `crm.consent.withdrawn` (het effect op verwerking is nog niet gebouwd).

## 16. Zoals gebouwd (P2.3): pakketten en afspraken

**Rechten (zes, migratie `..080100`).** Personeel: `crm.packages.read|write` (pakketten definiëren en aan klanten koppelen, module `crm`) en `scheduling.appointments.read|write` (module `scheduling`). Klant, alleen-lezen en alleen het eigen dossier: `crm.self.packages` en `scheduling.self.appointments`. Standaardtoewijzing: `owner` alle (36 in totaal), `trainer` de vier personeelsrechten naast het CRM-beheer, `client` de twee nieuwe `self`-rechten naast de vier uit P2.2. `create_system_roles` is aangepast en een backfill kent ze toe aan bestaande ondernemingen. Rechten waarmee een klant iets afsluit, boekt of wijzigt bestaan niet (D-008).

**Routes.** `/crm/packages` en `/crm/clients/:clientId/packages` (module `crm`, personeel), `/crm/me/packages` (klant); `/scheduling/appointments` (module `scheduling`, personeel) en `/scheduling/me/appointments` (klant). Het dossier van de klant volgt uit de sessie; er is geen `clientId` in pad of query van de klantroutes en geen schrijfroute. Een object van een andere onderneming (pakket, koppeling, afspraak, klant of trainer) is 404. Aanmaken van een pakket, een koppeling en een afspraak accepteert een `Idempotency-Key`. Zie ook [FUNCTIONAL_DESIGN.md](FUNCTIONAL_DESIGN.md) §9.

## 17. Zoals gebouwd (P2.4): Trainer Web

**Tenantbepaling.** De onderneming volgt uit de host: `<slug>.<basisdomein>` (lokaal `<slug>.localhost:3000`; basisdomein via `TRAINER_WEB_BASE_DOMAIN`). De server haalt de onderneming op via `POST /auth/tenant-lookup` (alleen actieve ondernemingen; anders een neutrale foutpagina) en cachet dat kort (30 s) om de rate limit niet te raken. Voor de sessie zelf geldt nog steeds alleen de geverifieerde sessie, nooit de host of invoer van de client. De host moet in `API_CORS_ORIGINS` staan (exact of één wildcardlabel op een gepunt basisdomein).

**Cookies en CSRF.** Browser praat alleen met de eigen origin; een rewrite stuurt `/api/v1/{auth,tenant,crm,scheduling,privacy,public}` naar de API (D-129). Host-only cookies (`__Host-lc_at`, `__Host-lc_csrf`), `SameSite=Strict`, Origin-controle plus double-submit token. Verversen is geserialiseerd (Web Lock plus in-flight). Het Control Plane-pad wordt niet geproxied.

**Eigen rechten.** `GET /tenant/access` (alleen aanmelding, geen module) geeft de gesorteerde rechten van de ingelogde gebruiker, voor de navigatie (D-127). Personeel is wie ten minste één recht zonder `.self.` heeft.

**Klantaccounts.** Een klant kan zich op Trainer Web niet gebruiken: na het aanmelden volgt de rechtencontrole, daarna afmelden en een melding.

**Beperking mail-links.** Links in mails (`/invitations/<token>`, `/reset-password?token=`) komen uit `PUBLIC_BASE_URL` van de workers en bevatten geen slug. De pagina's werken daarom op de root-host én op een ondernemingshost. Advies voor later: de slug in de uitnodigingspreview of in de mail opnemen.

## 18. Zoals gebouwd (P2.5): privacyrechten

Twee nieuwe rechten (38 in totaal), beide standaard alleen voor `owner`: `privacy.export.request` (export aanvragen, lezen en downloaden) en `privacy.deletion.request` (verwijdering plannen, lezen en annuleren). Geen module-entitlement: Privacy is een basisonderdeel (`@NoModule`, D-124). Klanten hebben geen privacyrechten. Een andere onderneming krijgt 404, een ontbrekend recht 403. Migratie `20261208140100_privacy_permissions` met backfill voor bestaande ondernemingen.

## 19. Ontwerp (P3.1): rechten voor de oefeningendatabase

Status: gebouwd in P3.1.

**Rechten (twee, migratie `<tijdstempel>_exercises_permissions`, na de tabellenmigratie; module `training`).** `training.exercises.read` (oefeningen, hun spiergroepen, materiaal, alternatieven en media bekijken, de classificatielijsten ophalen en een ondertekende URL voor media vragen) en `training.exercises.write` (aanmaken, wijzigen, archiveren en terugzetten, en het beheren van spiergroepen, materiaal, alternatieven en media; impliceert niet automatisch `read`, de routes controleren per actie het juiste recht en een schrijfrol krijgt in de standaardtoewijzing altijd beide).

| Systeemrol | Standaard |
|---|---|
| `owner` | beide (40 rechten in totaal) |
| `trainer` | beide: de oefeningbibliotheek is werkmateriaal van de trainer, net als klantbeheer |
| `client` | geen; er is in P3.1 geen klantroute naar de bibliotheek |

`create_system_roles` wordt aangepast en een backfill kent de rechten toe aan bestaande ondernemingen (zelfde patroon als `..080100` en `..140100`); de rechtenmigratie is aparte, serieel gemaakte migratie na de tabellen. De codes volgen het patroon `<module>.<resource>.<actie>`; er is bewust geen apart `training.exercises.archive`: archiveren is bewerken. De rechten `training.self.*` voor de klant (eigen schema en registraties) komen met P3.3 in een eigen migratie; een recht waarmee een klant de bibliotheek leest of wijzigt bestaat niet (de klant ziet een oefening alleen als onderdeel van het eigen toegewezen schema, D-008, D-138).

**Routes.** Alle routes onder `training/` hebben `@RequiresModule('training')` plus een van de twee rechten (zie [SAAS_ARCHITECTURE.md](SAAS_ARCHITECTURE.md), P3.1). Is de module voor de onderneming uitgeschakeld, dan 403 `module_disabled`; een ontbrekend recht 403; een oefening van een andere onderneming 404 (objectbeleid: de onderneming komt uit de sessie, nooit uit invoer; een `tenantId` in een body wordt geweigerd). Een klantaccount heeft geen van beide rechten en krijgt dus 403 op elke route. Platformbeheerders hebben geen toegang: de Control Plane heeft geen route naar de bibliotheek (D-137) en `livcoach_platform` geen grants.

**Controle op actief personeel.** `IdentityService.isActiveStaff` loopt alleen bij het aanmaken (de FK `created_by` verwijst naar een gebruiker van de onderneming). Bij wijzigen, archiveren, terugzetten, alternatieven en media is een aparte controle niet nodig: elke route vraagt `training.exercises.write` en dat recht komt uit een rol van een actieve gebruiker; een klantaccount kan het nooit krijgen (de rol `client` heeft het niet en de rechtentoewijzing aan klanten wordt niet aangeboden), een gedeactiveerde gebruiker heeft geen geldige sessie.

**Auditlog.** Mutaties schrijven `training.exercise.created|updated|archived|restored`, `training.exercise_media.added|removed|downloaded` en `training.exercise_alternatives.replaced` (alleen identifiers, geen vrije tekst; geen persoonsgegevens van klanten, want die bevat de bibliotheek niet).

## 20. Ontwerp (P3.2): rechten voor schema's en templates

Status: ontwerp, nog niet gebouwd. De opzet (een recht voor lezen en een voor schrijven, publiceren inbegrepen) volgt uit D-146.

**Rechten (twee, migratie `<tijdstempel>_workout_plans_permissions`, na de tabellenmigratie en na die van P3.1; module `training`).** `training.plans.read` (schema's en templates, hun versies en inhoud bekijken, ook gearchiveerde en concepten) en `training.plans.write` (aanmaken, wijzigen, archiveren en terugzetten van schema's en templates; concepten maken, vervangen en weggooien; **publiceren**; kopiëren tussen template en schema). Eén paar rechten dekt schema's én templates: een template is werkmateriaal van dezelfde trainer, een tweede paar zou bij de eerste klant geen onderscheid maken. Net als bij `training.exercises.*` impliceert `write` niet automatisch `read`; de routes controleren per actie het juiste recht en een schrijfrol krijgt in de standaardtoewijzing altijd beide. Bewust geen apart `training.plans.publish` en geen apart archiefrecht (D-146, alternatief (c)): zolang er geen toewijzing is (P3.3), ziet geen klant iets van een publicatie, en bij één trainer per onderneming (D-113) scheidt een tweede recht geen rollen.

| Systeemrol | Standaard |
|---|---|
| `owner` | beide (42 rechten in totaal, na de 40 van P3.1) |
| `trainer` | beide: schema's bouwen is het kernwerk van de trainer |
| `client` | geen; de klant ziet een schema pas als toegewezen schema in P3.3 en wijzigt het nooit (D-008, D-014) |

`create_system_roles` wordt aangepast en een backfill kent de rechten toe aan bestaande ondernemingen (zelfde patroon als `..080100`, `..140100` en de rechtenmigratie van P3.1). De rechten `training.self.*` voor de klant (eigen toegewezen schema en eigen registraties) volgen met P3.3 in een eigen migratie; een recht waarmee een klant een schema of template leest of wijzigt bestaat niet. Het tellen van de rechten gaat ervan uit dat P3.1 eerst is gebouwd; wijzigt de bouwvolgorde, dan verschuiven alleen de totalen.

**Routes.** Alle routes onder `training/plans` en `training/templates` hebben `@RequiresModule('training')` plus een van de twee rechten (zie [SAAS_ARCHITECTURE.md](SAAS_ARCHITECTURE.md), Ontwerp P3.2). Module uitgeschakeld: 403 `module_disabled`; ontbrekend recht: 403; een schema, template of versie van een andere onderneming: 404 (de onderneming komt uit de sessie, nooit uit invoer; een `tenantId` in een body wordt geweigerd). Een klantaccount heeft geen van beide rechten en krijgt 403. Platformbeheerders hebben geen toegang: geen Control Plane-route en geen grants (D-016, D-061, D-111).

**Auditlog.** Mutaties schrijven `training.plan.created|updated|archived|restored`, `training.plan_version.created|discarded|published`, `training.plan.copied_from_template`, `training.template.created|updated|archived|restored`, `training.template_version.created|discarded|published` en `training.template.copied_from_plan`; alleen identifiers (schema, template, versie, `versionNo`), geen vrije tekst en geen inhoud. Het opslaan van een concept (`PUT .../content`) wordt niet apart gelogd (te veel ruis, geen historie); de publicatie is het moment waarop iets vastligt. Lezen van schema's wordt niet gelogd: ze bevatten geen persoonsgegevens (zie [SECURITY_PRIVACY.md](SECURITY_PRIVACY.md) §16).
