# Status en overdracht

Stand per 2026-12-10. Dit document is het startpunt om het werk op een andere computer of in een nieuwe sessie op te pakken. De inhoudelijke bron van waarheid blijft de rest van `docs/`.

## 1. Waar we staan

Fases P0, P1 en P2 zijn gebouwd, gecommit en groen in CI (laatste groene commit: `a7faa9b`).

| Fase | Onderdeel | Commit |
|---|---|---|
| P0 | Projectfundament: docs, monorepo, CI | eerdere commits |
| P1.1–P1.4 | Tenants, identity (sessies, TOTP, Argon2id), autorisatie en entitlements, Control Plane, branding | eerdere commits |
| P2.1 | Files-module: ondertekende URL's, ClamAV-scan, logo-upload | eerdere commits |
| P2.2 | CRM: klantdossiers, intake, documenten, toestemmingen, klantuitnodiging | `9b933e1` |
| P2.3 | Pakketten en afspraken (Scheduling) | `0938924` |
| P2.4 | Trainer Web (`apps/web`) op `<slug>.<domein>` | `c68e645` |
| P2.5 | Privacy: export (ZIP, 7 dagen) en verwijdering (bedenktijd 7 dagen, auditpseudonimisering) | `a7faa9b` |

Wat werkt: een onderneming wordt in de Control Plane aangemaakt, de eigenaar logt in op het eigen subdomein, beheert klanten, documenten, pakketten en afspraken, nodigt medewerkers en klanten uit, en kan klantgegevens exporteren en wissen. Tenantisolatie is afgedwongen met RLS (FORCE) en getest op API- en databaseniveau.

Migraties (alle gecommit, nooit wijzigen; nieuwe migraties alleen met een latere timestamp): laatste is `20261208140100_privacy_permissions`.

## 2. Volgende stap: P3 Trainingsmodule

Zie [ROADMAP.md](ROADMAP.md) §3 P3 voor taken en acceptatietests. Voorgestelde opdeling, net als P2 in plakken:

| Plak | Inhoud |
|---|---|
| P3.1 | Oefeningendatabase: `exercises`, `exercise_media` (via Files), `exercise_muscle_groups`, `exercise_equipment`, `exercise_alternatives`. Eerst vaststellen: alleen eigen oefeningen per onderneming, of ook een globale bibliotheek van het platform. |
| P3.2 | Schema's en templates: `workout_templates`, `workout_plans`, `workout_plan_versions`, `workout_days`, `workout_exercises`, `workout_sets`; een gepubliceerde versie is onveranderlijk. |
| P3.3 | Toewijzing en registratie: `assigned_workout_plans`, `workout_sessions`, `workout_set_logs`; toewijzing zonder terugwerkende kracht, idempotente inzending (client-id plus Idempotency-Key), synchronisatie op API-niveau. Privacy-poort voor export en wissen aansluiten (D-124). |
| P3.4 | Trainer Web: Trainingen (oefeningen, schema's, toewijzen, registraties bekijken), plus Playwright-rooktest. |

Verplichte acceptatietests P3: wijzigingen aan toekomstige schema's wijzigen geen historische trainingen; registraties blijven behouden bij synchronisatie; dubbele inzendingen geven geen dubbele registraties; tenantisolatie voor alle nieuwe tabellen.

Afgestemd met de opdrachtgever op 2026-12-10 (zie het wijzigingslog in [DECISIONS.md](DECISIONS.md)):

- Geen platformbasisset oefeningen in P3; elke onderneming legt eigen oefeningen aan, de tabellen zijn wel gemengd (D-137).
- De klant kiest bij het registreren alleen uit vastgelegde alternatieven (D-138).
- D-133 (logo) en de klantstatussen uit D-134 zijn bevestigd. De toestemmingsteksten blijven concept tot de jurist ze heeft beoordeeld.
- D-135 gewijzigd: een trainer mag overlappende afspraken hebben, een klant niet. **Nog te bouwen vóór of naast P3.1:** een migratie die `appointments_trainer_no_overlap` verwijdert (met `down.sql`), en aanpassing van de overlaptests in `database/tests/db/scheduling.test.ts`, `apps/api/test/int/scheduling.int.test.ts` en `apps/web/e2e/trainer-web.spec.ts`, plus de foutafhandeling in `appointment.service.ts`.
- D-115 (dashboard) blijft open en valt buiten P3; de basisversie blijft.

## 3. Werkwijze (zoals tot nu toe)

1. Per plak: eerst docs en `DECISIONS.md` (ontwikkelregel 1), dan code. Open keuzes als meerkeuzevraag aan de opdrachtgever.
2. Een Sonnet-agent bouwt de plak; de hoofdsessie (Opus) reviewt de kritieke onderdelen zelf (migraties, RLS, SECURITY DEFINER-functies, autorisatie, bestanden, privacy).
3. Volledige controle op een schone database, direct én via PgBouncer: `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm test:db`, `pnpm test:int`, `pnpm --filter @livcoach/web test:e2e`, `pnpm --filter @livcoach/admin test:e2e`.
4. Commit en push alleen na akkoord van de opdrachtgever; daarna CI volgen tot groen.

Lessen die in elke opdracht horen: gelijktijdigheidstests accepteren alle correcte uitkomsten en controleren invarianten; in de int-tests draait de outbox-relay altijd mee (geheimen via `relayedOutboxSecrets` in `apps/api/test/int/helpers.ts`); migraties maakt één agent tegelijk.

## 4. Verder op een andere computer

```sh
git clone <repo> livcoach && cd livcoach
nvm use                      # Node >= 24 (.nvmrc)
corepack enable              # pnpm uit packageManager
pnpm install
cp .env.example .env         # lokale waarden; .env staat niet in git
docker compose -f infrastructure/docker/docker-compose.yml up -d --wait
pnpm --filter @livcoach/database migrate:deploy
pnpm --filter @livcoach/api dev:seed     # alleen dev
pnpm --filter @livcoach/web exec playwright install chromium
pnpm --filter @livcoach/admin exec playwright install chromium
```

Daarna de controles uit §3. Lokale diensten: PostgreSQL 5432, PgBouncer 6432, Redis, SeaweedFS (S3, 8333), ClamAV, Mailpit (SMTP 1026, web http://127.0.0.1:8026). Trainer Web lokaal op `http://<slug>.localhost:3000`, Control Plane op `http://localhost:3001`, API op `http://localhost:4000`.

Voor de PgBouncer-tests en het opruimen van testdatabases: zet `TEST_DATABASE_ADMIN_URL` (zie `.github/workflows/ci.yml`, job database). Zonder die variabele worden 8 PgBouncer-databasetests overgeslagen.

Niet in de repo: `.env`, het TOTP-geheim van de dev-beheerder (opnieuw via `dev:seed`), en de persoonlijke Claude-instellingen en het sessiegeheugen (`~/.claude`). De projectregels voor Claude staan in `CLAUDE.md` en reizen wel mee.

## 5. Openstaande punten (niet blokkerend voor P3)

- Herhaalprocedure van verwijderingen na een backupherstel (de lijst `data_erasure_ledger` bestaat al).
- Bewaartermijnen (D-112), DPIA en verwerkersovereenkomst.
- Opruimjob voor onvoltooide uploads en vastgelopen scans.
- TOTP-herstelcodes, grotere lijst gelekte wachtwoorden, platformmerk.
- Links in mails bevatten nog geen tenant-subdomein; de CORS-lijst moet elke tenanthost exact noemen.
- Niet geautomatiseerd getest: visuele responsiviteit, screenreader, `/storage/`-ingress in productie.
- Coaching by Gerr aanmaken volgens de procedure in [ROADMAP.md](ROADMAP.md) P1, zodra productie klaar is.
- Productie-uitrol (P9): geen clusterwijzigingen zonder uitdrukkelijk verzoek.
