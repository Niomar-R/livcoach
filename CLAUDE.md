# LivCoach

Multi-tenant SaaS voor personal trainers, online coaches en coachingbedrijven. Eerste klant: Coaching by Gerr. LivCoach is een werknaam.

Stand: P0, P1 en P2 gebouwd; volgende fase P3 (Trainingsmodule). Actuele stand, volgende stap en overdracht: `docs/STATUS.md`.

## Bron van waarheid

De documenten in `docs/` zijn leidend. Lees het relevante document voordat je iets bouwt.

| Document                        | Onderwerp                                                   |
| ------------------------------- | ----------------------------------------------------------- |
| `docs/STATUS.md`                | Waar we staan, volgende stap, overdracht                    |
| `docs/DECISIONS.md`             | Register van alle beslissingen: vastgesteld, voorstel, open |
| `docs/ROADMAP.md`               | Fases P0–P9, taken, acceptatietests                         |
| `docs/PRODUCT_VISION.md`        | Doel, doelgroepen, MVP-scope                                |
| `docs/FUNCTIONAL_DESIGN.md`     | Modules, workflows, acceptatiecriteria                      |
| `docs/SAAS_ARCHITECTURE.md`     | Applicaties, backendmodules, API-conventies                 |
| `docs/DATABASE_DESIGN.md`       | Tabellen, constraints, tenantisolatie, RLS                  |
| `docs/IDENTITY_ACCESS.md`       | Accounts, sessies, rollen, rechten                          |
| `docs/NUTRITION_ENGINE.md`      | Voedingsdatabase, berekeningen, alternatieven               |
| `docs/FINANCE_ARCHITECTURE.md`  | Facturatie, nummering, betalingen, koppelingen              |
| `docs/INFRASTRUCTURE.md`        | Cluster, netwerk, opslag, backups, uitrol                   |
| `docs/SECURITY_PRIVACY.md`      | AVG, bestanden, audit, verwijderen                          |
| `docs/MOBILE_APP.md`            | Native iOS- en Android-app                                  |
| `docs/DESIGN_SYSTEM.md`         | Platformmerk en tenantbranding                              |
| `docs/bron/PRODUCTFUNDAMENT.md` | Oorspronkelijke input van de opdrachtgever; niet wijzigen   |

Een beslissing met status **Voorstel** of **Open** in `DECISIONS.md` is niet besloten. Voer zo'n onderdeel niet uit zonder bevestiging van de opdrachtgever.

## Ontwikkelregels

1. Geen wijzigingen aan de architectuur zonder documentatie. Eerst `DECISIONS.md` en het betrokken document bijwerken, dan code.
2. Geen code voor modules die niet in de goedgekeurde roadmap staan, en niet voor een latere fase dan de lopende.
3. Geen productieacties of commits zonder opdracht.
4. Geen tenantgebonden tabellen zonder tenantisolatie: `tenant_id`, RLS-policy en `FORCE ROW LEVEL SECURITY` in dezelfde migratie als de tabel.
5. Geen businesslogica rechtstreeks in de frontend.
6. Geen financiële berekeningen uitsluitend in de frontend.
7. Geen verlies van historische trainings- of voedingsgegevens.
8. Geen externe integratie zonder adapter en foutafhandeling.
9. Geen migratie zonder migratietest en rollbackstrategie.
10. Iedere module moet zelfstandig testbaar zijn.

## Kritieke onderdelen

Wijzigingen hieraan vragen extra zorg en een tweede beoordeling:

- Authenticatie, sessies, autorisatie en module-entitlements.
- Tenantisolatie: RLS-policies, tenantcontext, databaserollen.
- Migraties. Centraal en serieel: één sessie tegelijk maakt migraties aan.
- Facturatie: nummering, onveranderlijkheid, betalingen, creditnota's.
- Bestandstoegang, in het bijzonder voortgangsfoto's.
- Export en verwijdering van persoonsgegevens.

## Vaste afspraken

- Documentatie in het Nederlands. Code, tabelnamen, API-paden en modulenamen in het Engels.
- Package-scope `@livcoach/*`. pnpm workspaces + Turborepo.
- De onderneming van een request komt uit de geverifieerde sessie, nooit uit invoer van de client.
- Modules raken elkaars tabellen niet rechtstreeks aan.
- Geen AI-functionaliteit, geen websitebuilder, geen aparte branded apps, geen zelfstandig boeken door klanten.
- Mobiele apps zijn volledig native: Swift in `apps/ios`, Kotlin in `apps/android` (D-080). Contract met de API via de OpenAPI-specificatie; geen TypeScript-pakketten in de apps.
- Fasevolgorde wijkt af van de bron: P7 Facturatie, P8 Communicatie (D-075).
- Geen wijzigingen in clusters, ArgoCD of deploymentrepository's zonder uitdrukkelijk verzoek.

## Commando's

```
pnpm install
pnpm lint
pnpm typecheck
pnpm test
pnpm build
docker compose -f infrastructure/docker/docker-compose.yml up -d
```
