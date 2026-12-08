# Infrastructuur

Dit document beschrijft de infrastructuur waarop LivCoach draait: cluster, namespaces, netwerk, opslag, geheimen, backups en de manier van uitrollen. Het is een ontwerp. In P0 wordt niets aangemaakt of gewijzigd in een cluster of deploymentrepository (D-054); de uitvoering hoort bij P9 en gebeurt alleen op uitdrukkelijk verzoek.

Bron: [bron/PRODUCTFUNDAMENT.md](bron/PRODUCTFUNDAMENT.md), hoofdstuk 5. Beslissingsnummers verwijzen naar [DECISIONS.md](DECISIONS.md).

## 1. Uitgangspunten

- Eigen Kubernetes op Talos, uitrol via GitOps met ArgoCD (D-034, D-035).
- De werkwijze sluit aan op de bestaande deploymentrepository `argocd-deployments`, zodat beheer van LivCoach niet afwijkt van de andere projecten.
- LivCoach verwerkt gezondheidsgegevens en financiële gegevens van meerdere ondernemingen. Dat stelt hogere eisen aan productie dan de huidige omgeving waarmaakt.
- Stateful onderdelen (database, opslag) hebben een eigen levenscyclus en worden nooit samen met de applicatie verwijderd of opnieuw uitgerold.

## 2. Huidige situatie en productievoorwaarden

De bestaande Talos-omgeving heeft volgens de bron drie beperkingen:

| Beperking | Gevolg voor LivCoach |
|---|---|
| Eén OVH-node, gedeeld met Football Link | Geen scheiding van werklast, geen uitwijk bij uitval van de node, onderhoud raakt beide producten. |
| Netwerkpolicies niet afdwingbaar | Een pod van een ander project kan database, Redis of opslag van LivCoach bereiken. |
| Geen off-site backup | Verlies van de node is verlies van alle gegevens. |

Daaruit volgen de voorwaarden voor productie (D-077). Productie gaat niet open voordat alle vier zijn aangetoond:

1. Netwerkpolicies worden afgedwongen en dat is met een test bewezen.
2. Off-site backup met PITR draait en een herstel is geslaagd.
3. De database en de opslag zijn niet bereikbaar van buiten het cluster en niet vanuit andere projecten.
4. LivCoach kan opnieuw worden uitgerold zonder verlies van gegevens.

Ontwikkeling en staging mogen wel op de bestaande omgeving draaien, zolang daar geen echte klantgegevens staan.

Productie krijgt een eigen Talos-cluster, alleen voor LivCoach (D-077). Dat maakt de scheiding eenvoudig aan te tonen en haalt de afhankelijkheid van een gedeelde node weg. Het cluster krijgt vanaf de start Cilium met afdwingbare netwerkpolicies en off-site backup. Opbouw hoort bij P9 en gebeurt alleen op uitdrukkelijk verzoek.

## 3. Opbouw

```
Internet / DNS            TLS · DNS · firewall
        │
Ingress / reverse proxy   routing · TLS-afhandeling · rate limiting
        │
Talos Kubernetes
  ├─ web, admin, api      (stateless)
  ├─ workers              (stateless)
  ├─ PostgreSQL + pooler  (stateful)
  ├─ Redis                (stateful, herbouwbaar)
  ├─ objectopslag         (stateful)
  └─ monitoring           metrics · logs · traces
        │
Off-site backup           databasebackups · WAL · bestanden
```

## 4. Namespaces

De bron noemt `personal-training-*`. Met de werknaam (D-050) worden dat:

| Namespace | Inhoud |
|---|---|
| `livcoach-prod` | Web, admin en API |
| `livcoach-workers` | Achtergrondtaken |
| `livcoach-data` | PostgreSQL, pooler en Redis |
| `livcoach-storage` | Objectopslag |
| `livcoach-monitoring` | Monitoring en logging, voor zover niet gedeeld |
| `livcoach-ingress` | Ingress-onderdelen |
| `argocd` | GitOps (bestaand) |

Staging krijgt dezelfde indeling met het achtervoegsel `-staging`. Elke workload heeft resource requests en limits. Elke namespace heeft een standaardpolicy die al het verkeer weigert.

## 5. Netwerk

Voorkeur: Cilium als netwerklaag, met afdwingbare NetworkPolicies (bron §5.3). Uitgangspunt is dat niets mag, tenzij het hieronder staat.

| Van | Naar | Toegestaan |
|---|---|---|
| Ingress | web, admin, api | HTTP op de servicepoort |
| web, admin | api | Alleen de API |
| api | PostgreSQL (via pooler), Redis, objectopslag | Ja |
| workers | PostgreSQL (via pooler), Redis, objectopslag, ClamAV (TCP 3310) | Ja |
| ClamAV | Alleen workers mogen erheen; geen ingress, geen uitgaand verkeer behalve de virusdatabase (freshclam) | Ja |
| Monitoring | Alle workloads | Alleen de metrics-poort, alleen lezen |
| Alles | PostgreSQL, Redis, objectopslag | Nee, behalve hierboven |
| Buiten het cluster | PostgreSQL, Redis, objectopslag | Nooit |

Uitgaand verkeer:

- Alleen api en workers mogen naar buiten, en alleen naar benoemde bestemmingen: e-mail, pushdiensten, Moneybird, betaalprovider, externe voedingsbron.
- Web en admin hebben geen uitgaand verkeer naar internet nodig.
- De lijst van bestemmingen staat in de deploymentrepository en wijzigt via een beoordeelde wijziging.

De bestaande Football Link-chart beperkt de toegang tot Redis al tot pods van de eigen release. LivCoach neemt dat patroon over en breidt het uit naar alle onderdelen en naar uitgaand verkeer.

## 6. Database

- PostgreSQL, één database, gedeeld schema (D-021).
- Vijf rollen met gescheiden wachtwoorden; zie [DATABASE_DESIGN.md](DATABASE_DESIGN.md) §3.1. De applicatie krijgt alleen de gegevens van `livcoach_app` (`DATABASE_URL_APP`); de migratietaak alleen die van `livcoach_owner`; de Control Plane alleen die van `livcoach_platform`; de outbox-relay in de workers alleen die van `livcoach_worker` (`DATABASE_URL_WORKER`, D-128), naast `livcoach_app` voor tenantjobs. Elk wachtwoord is een eigen geheim in Vault.
- Een pooler in transactiemodus tussen applicatie en database (PgBouncer). Het isolatieontwerp is daarop afgestemd en aangetoond (P1.4, zie 6.1). Migraties gebruiken een directe verbinding.
- Continue WAL-archivering naar off-site opslag voor PITR.
- Geen service van het type LoadBalancer of NodePort, geen ingress.
- HA-opstelling is een open beslissing (D-106). Beheer via een operator is de aanbeveling; de keuze hoort bij P9.
- De opslagklasse van de database moet het verwijderen van de applicatie overleven (reclaim policy `Retain`).

### 6.1 Pooler (PgBouncer, zoals getest in P1.4)

Lokaal (`infrastructure/docker/docker-compose.yml`, service `pgbouncer`, alleen `127.0.0.1:6432`) en in CI draait PgBouncer 1.25 in **transaction mode**; de configuratie staat in `infrastructure/docker/pgbouncer/`. De isolatie- en contexttests (`database/tests/db`), de API-integratietests en de workertests draaien in CI ook met `DATABASE_URL_APP`, `_PLATFORM` en `_WORKER` via de pooler (poort 6432); `pooler.test.ts` toont daarnaast: het verkeer loopt echt via de pooler (`SHOW STATS`), context lekt niet naar een volgende transactie op dezelfde serververbinding (48 transacties over hooguit 4 serververbindingen, ook na rollback), zonder context geven de rollen 0 rijen, A ziet B niet bij 60 gelijktijdige transacties, en een mislukte transactie laat niets achter.

Vereiste instellingen:

| Instelling | Waarde | Reden |
|---|---|---|
| `pool_mode` | `transaction` | Context is transactiegebonden (`set_config(..., true)`); een serververbinding is alleen tijdens een transactie van een client. |
| `max_prepared_statements` | > 0 (lokaal 200) | PgBouncer 1.21+ volgt benoemde prepared statements per client. Vangnet: de Prisma-adapter gebruikt zelf geen benoemde statements. |
| `ignore_startup_parameters` | `extra_float_digits` | `node-postgres` stuurt dit bij het verbinden mee. |
| `auth_type` | `scram-sha-256` | PostgreSQL 19 slaat wachtwoorden als SCRAM op. Lokaal staan de ontwikkelwachtwoorden in `userlist.txt`; productie gebruikt `auth_query` of beheerde SCRAM-geheimen. |
| `server_reset_query` | leeg | In transaction mode is er geen sessiestatus om te resetten. |

Prepared statements: `@prisma/adapter-pg` voert queries uit met `node-postgres` zonder statementnaam (`statementNameGenerator` is niet gezet), dus als niet-benoemde extended-protocol-statements; die zijn pooler-veilig. Getest: binnen een tenanttransactie staat `pg_prepared_statements` leeg, en een benoemd statement van een client werkt dankzij `max_prepared_statements`. **Regels:** geen `statementNameGenerator`, geen `SET` zonder `LOCAL`, geen advisory locks op sessieniveau, geen `LISTEN/NOTIFY` of cursors buiten een transactie via de pooler. Migraties (`prisma migrate`, advisory locks) gebruiken altijd `DATABASE_URL_MIGRATE` direct naar PostgreSQL. Voor productie moet de pooler per rol een eigen pool krijgen (`pool_size` afstemmen op `max_connections`), draaien in `livcoach-data` en alleen vanuit de namespaces van de API en workers bereikbaar zijn.

Tests die tijdelijke databases weggooien, sluiten eerst de pool ervan via de beheerconsole (`KILL <database>`, `POOLER_ADMIN_URL`), anders houden serververbindingen van andere rollen de database bezet.

## 7. Redis

- Voor BullMQ-wachtrijen, rate limiting en korte caches.
- Wachtwoord verplicht, alleen bereikbaar voor api en workers.
- Redis is geen bron van waarheid. Verlies mag leiden tot vertraagde taken, niet tot verlies van gegevens: events die moeten aankomen staan in de outbox in PostgreSQL (D-073).
- Persistentie staat aan, zodat geplande taken een herstart overleven.

## 8. Objectopslag (D-105)

Vast staat: S3-compatible, self-hosted, privé (D-030). Het product is nog niet gekozen.

Eisen:

| Eis | Reden |
|---|---|
| S3-API inclusief ondertekende URL's | Up- en download zonder dat bestanden door de API stromen. |
| Versiebeheer op objecten | Bron §5.4; beschermt tegen overschrijven en verwijderen. |
| Versleuteling van opgeslagen gegevens | Voortgangsfoto's en documenten. |
| Actief onderhouden, met beveiligingsupdates | Draait jaren in productie. |
| Licentie die commercieel SaaS-gebruik toestaat zonder verplichtingen voor de eigen code | |
| Beheersbaar op kleine schaal | Eén tot enkele nodes. |
| Repliceerbaar of te back-uppen naar een off-site locatie | Harde productievoorwaarde. |

Kandidaten, geverifieerd op 7 december 2026 aan de hand van projectdocumentatie en recente berichtgeving. Controleer vóór de definitieve keuze de actuele releasenotes.

| Kandidaat | Licentie | Versiebeheer | Versleuteling | Onderhoud | Oordeel |
|---|---|---|---|---|---|
| SeaweedFS | Apache 2.0 | Ja (`ListObjectVersions`; geen MFA Delete) | SSE-S3, SSE-KMS en SSE-C; Vault als sleutelbeheer | Actief, regelmatige releases in 2026 | Voldoet aan alle eisen |
| Garage | AGPL 3.0 | Nee (endpoint meldt altijd "uitgeschakeld") | Alleen SSE-C per verzoek; geen SSE-S3 of standaard per bucket | Actief | Valt af op versiebeheer en versleuteling |
| MinIO (community) | AGPL 3.0 | Ja | Ja | Repository gearchiveerd in 2026; geen officiële images en volgens meerdere bronnen geen beveiligingsupdates meer | Valt af op onderhoud |
| Ceph (via Rook) | LGPL | Ja | Ja | Actief | Voldoet, maar te zwaar in beheer en middelen voor deze schaal |

Besloten (D-105): **SeaweedFS**. Het is de enige lichte kandidaat met versiebeheer en versleuteling aan de serverkant, heeft een ruime licentie en kan sleutels uit de bestaande Vault halen (D-078). Het draait lokaal al als stand-in. Aandachtspunten: SSE-S3 vraagt een geconfigureerde sleutel vóór de start van de S3-dienst; de off-site backup en een hersteltest van de opslag horen bij de productievoorwaarden (§2).

Bronnen: [Garage S3-compatibiliteit](https://garagehq.deuxfleurs.fr/documentation/reference-manual/s3-compatibility/), [SeaweedFS S3 API](https://github.com/seaweedfs/seaweedfs/wiki/Amazon-S3-API), [SeaweedFS-pakket en licentie](https://pkg.go.dev/github.com/seaweedfs/seaweedfs), [MinIO-tijdlijn](https://ttlab.hopto.org/blog/2026-07-17-minio-archived-garage-seaweedfs-ceph-rgw?lang=en).

De applicatie praat uitsluitend via de S3-API en een eigen adapter met de opslag. Wisselen van product raakt daardoor alleen configuratie en de migratie van de bestanden.

### 8.1 Zoals gebouwd (P2.1): ClamAV en lokale opslag

- **ClamAV (D-132)** draait als eigen dienst (`clamav/clamav:1.5`; lokaal in `docker-compose.yml` op `127.0.0.1:3310`, alleen amd64, dus onder emulatie op Apple Silicon). De eerste start downloadt de virusdatabase en clamd luistert pas daarna (minuten): de healthcheck (`clamdcheck.sh`) wordt dan pas gezond. In CI wacht een stap op `PONG` voor de tests starten. Alleen de workers gebruiken de dienst (INSTREAM); `StreamMaxLength` moet minstens 100 MiB zijn. De scanner valt nooit open ([SECURITY_PRIVACY.md](SECURITY_PRIVACY.md) §4.1).
- **Lokale opslag**: SeaweedFS zonder versiebeheer en zonder versleuteling (SSE) aan. Beide zijn eisen voor productie (tabel hierboven) en nog niet ingesteld of getest; bij versiebeheer hoort een lifecycleregel die oude versies van geweigerde objecten opruimt.
- **Browser naar opslag**: de ondertekende URL bevat de host. Achter een proxy of ingress (`S3_PUBLIC_BASE`, absolute basis) moet de opslag de publieke host zien via `X-Forwarded-Host`, en de proxy haalt het pad-voorvoegsel (bijvoorbeeld `/storage`) weg; de API ondertekent voor de publieke oorsprong. Lokaal doet de Next-rewrite van de adminapp dat. Aan de ingress in productie is niets gewijzigd (geen deploymentwijzigingen in deze slice).

## 9. Geheimen (D-078)

Gelijk aan de bestaande werkwijze:

- In het cluster: External Secrets Operator haalt geheimen uit Vault en maakt er Kubernetes-secrets van. Er staan geen geheimen in de deploymentrepository.
- Talos-configuratie: versleuteld in Git met SOPS en age.
- LivCoach krijgt een eigen pad en een eigen rol in Vault. Andere projecten kunnen de geheimen van LivCoach niet lezen, en omgekeerd.
- Geheimen per omgeving zijn verschillend. Staging gebruikt nooit productiegeheimen.
- Herstelplan: de sleutels om Vault te openen en de age-sleutel liggen buiten het cluster op een plek die de uitval van het cluster overleeft. Zonder deze sleutels is een backup niet terug te zetten; ze horen daarom bij de hersteltest.
- Roteren van databasewachtwoorden, ondertekeningssleutels en opslagsleutels is een beschreven handeling.

## 10. Backups en herstel (D-037)

| Onderdeel | Strategie |
|---|---|
| PostgreSQL | Geplande volledige backups plus continue WAL-archivering; herstel naar een tijdstip. |
| Bestanden | Versiebeheer op objecten en replicatie of backup naar een tweede locatie. |
| Configuratie | Git: applicatierepository en deploymentrepository. |
| Geheimen | Versleuteld opgeslagen, met herstelplan (§9). |
| Off-site | Een aparte opslaglocatie bij een andere partij of op een andere locatie dan het cluster. Versleuteld vóór verzending. |
| Herstel | Periodieke hersteltest, vastgelegd met datum, duur en uitkomst. |

Ontwerpdoelen: RPO maximaal 15 minuten voor de database, RTO maximaal 4 uur voor de kernapplicatie. Dit zijn streefwaarden. Ze gelden pas als bewezen wanneer een hersteltest ze heeft gehaald.

Een hersteltest houdt in:

1. Een lege omgeving opzetten vanuit Git.
2. De database herstellen naar een gekozen tijdstip.
3. De bestanden herstellen.
4. De applicatie starten en met een vaste controlelijst nagaan dat gegevens en bestanden kloppen.
5. De gemeten tijd en het gegevensverlies vastleggen en vergelijken met RPO en RTO.

Bewaking: een waarschuwing als een backup mislukt, als de WAL-archivering achterloopt of als de laatste geslaagde hersteltest te lang geleden is.

De bewaartermijn van backups bepaalt hoe lang verwijderde persoonsgegevens nog bestaan; zie [SECURITY_PRIVACY.md](SECURITY_PRIVACY.md) §8.

## 11. Uitrol

### 11.1 Repositories

De applicatierepository is deze repository. De Kubernetes-configuratie komt in een afzonderlijke deploymentrepository (D-036) met de indeling uit de bron:

```
livcoach-deploy/
├── applications/      Helm-charts per onderdeel (web, admin, api, workers)
├── environments/
│   ├── development/
│   ├── staging/
│   └── production/    waarden per omgeving
├── infrastructure/    database, Redis, opslag, pooler
├── policies/          NetworkPolicies, uitgaande bestemmingen
└── argocd/            Application-definities
```

Of dit een nieuwe repository wordt of een map in de bestaande `argocd-deployments`, wordt in P9 gekozen. De bestaande repository werkt met een Helm-chart per applicatie en een chart met ArgoCD-applicaties; beide vormen passen op deze indeling.

### 11.2 Stroom

1. Een wijziging komt via een pull request in de applicatierepository. CI draait lint, typecheck, tests en build.
2. Na samenvoegen bouwt CI de images, scant ze en publiceert ze met een onveranderlijke tag (de commit).
3. Een wijziging in de deploymentrepository zet de nieuwe tag voor een omgeving.
4. ArgoCD rolt uit.

Regels:

- Staging volgt automatisch. Productie vereist een uitdrukkelijke goedkeuring (D-035): de tag voor productie wijzigt alleen via een beoordeelde wijziging, en er is geen automatische image-update voor productie.
- Images hebben een niet-root gebruiker, een alleen-lezen bestandssysteem en geen onnodige rechten, gelijk aan de bestaande charts.
- In P0 bestaat alleen stap 1. Image-publicatie en uitrol volgen later.

### 11.3 Migraties

Naar het patroon van de bestaande Football Link-chart, met hooks in vaste volgorde:

| Volgorde | Taak | Rol |
|---|---|---|
| 1 | Migraties uitvoeren, via een directe databaseverbinding | `livcoach_owner` |
| 2 | Controleren dat elke tabel met `tenant_id` RLS heeft, geforceerd en met policy | `livcoach_readonly` |
| 3 | Applicatie uitrollen | `livcoach_app` |

- Faalt stap 1 of 2, dan faalt de uitrol en blijft de vorige versie draaien.
- Migraties zijn backward-compatible, zodat de vorige versie van de applicatie blijft werken tegen het nieuwe schema. Terugrollen van de applicatie is daardoor mogelijk zonder het schema terug te draaien.
- Elke migratie heeft een beschreven rollbackstrategie (ontwikkelregel 9). Voor productie: eerst een backup, dan de migratie.

## 12. Observability

- Metrics: Prometheus en Grafana (D-033). Per onderdeel een ServiceMonitor en een dashboard.
- Logs: Loki. Gestructureerd, zonder inhoud van dossiers; zie [SECURITY_PRIVACY.md](SECURITY_PRIVACY.md) §6.
- Traces: OpenTelemetry, van inkomend verzoek tot database en wachtrij.
- Waarschuwingen in ieder geval op: beschikbaarheid van de API, foutpercentage, lengte en leeftijd van wachtrijen, vrije schijfruimte van database en opslag, mislukte backups, achterlopende WAL-archivering, verlopende certificaten, ongebruikelijke aantallen geweigerde toegang.
- Monitoring heeft alleen leestoegang tot metrics en geen toegang tot de database-inhoud.

## 13. Omgevingen

| Omgeving | Doel | Gegevens |
|---|---|---|
| Lokaal | Ontwikkeling, via `infrastructure/docker/docker-compose.yml` | Verzonnen |
| Development | Gedeelde ontwikkelomgeving in het cluster, indien nodig | Verzonnen |
| Staging | Gelijk aan productie in opbouw; hier worden migraties en uitrol eerst getest | Verzonnen |
| Productie | Echte ondernemingen | Echt |

Productiegegevens gaan nooit naar een andere omgeving.

## 14. CI

- GitHub Actions op GitHub-hosted runners (D-076): lint, typecheck, tests en build bij elke pull request en bij elke push naar `main`.
- De isolatietests draaien vanaf P1 in CI tegen een PostgreSQL-servicecontainer, direct én achter PgBouncer (6.1). De databasejob en de e2e-job draaien ook met ClamAV (servicecontainer, met een wachtstap op `PONG`) en SeaweedFS (`docker run`, omdat een servicecontainer geen opstartargumenten kent). De Control Plane heeft een Playwright-rooktest in een eigen job (`e2e`, nu met de workers en een logo-upload inclusief EICAR-weigering): inloggen met TOTP, plan en onderneming aanmaken, blokkeren, logboek, uitloggen en een verlopen sessie, tegen de echte API, PostgreSQL en Redis.
- Een self-hosted runner in het cluster, zoals bij de andere projecten, vraagt een wijziging in de deploymentrepository en volgt pas op verzoek.

## 15. Verplichte tests

Uit de roadmap, onderdeel infrastructuur:

| Eis | Bewijs |
|---|---|
| Backups kunnen worden teruggezet | Een geslaagde, vastgelegde hersteltest volgens §10. |
| Database is niet publiek bereikbaar | Een verbindingspoging van buiten het cluster en vanuit een andere namespace faalt. |
| Netwerkpolicies worden afgedwongen | Een testpod zonder toestemming kan database, Redis en opslag niet bereiken; een toegestane pod wel. |
| Opnieuw uitrollen zonder gegevensverlies | De applicatie verwijderen en opnieuw uitrollen laat database en opslag intact. |

## 16. Open punten

- Grootte en hostingpartij van het eigen productiecluster (D-077).
- Database-HA en keuze van operator (D-106).
- Off-site locatie voor backups en de bewaartermijn.
- Definitief domein (D-101). Voorlopig `livcoach.knowtech.nl` met wildcard-DNS `*.livcoach.knowtech.nl` en een wildcard-certificaat (DNS-01-validatie bij de DNS-beheerder van `knowtech.nl`).
- Manier van ontsluiten naar internet.
- Deploymentrepository: nieuw of binnen de bestaande (§11.1).
- Uitgaande bestemming voor de SMTP-server van Vimexx (D-110) in §5.

### 8.2 Zoals gebouwd (P2.4): opslagproxy voor Trainer Web

Ondertekende URL's gelden voor één publieke host (`S3_PUBLIC_BASE`). Lokaal gaat de browser via de route `/storage/` van Trainer Web (zelfde origin, geen CORS op de opslag) naar de opslag. In productie moet de ingress `/storage/` per ondernemingshost naar de opslag sturen met een vaste `X-Forwarded-Host`; er is geen cluster- of deploymentwijziging gedaan.
