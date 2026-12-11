# database

Package `@livcoach/database`: Prisma 7 (PostgreSQL), migraties, rollen, tenantcontext en databasetests.
Ontwerp: [docs/DATABASE_DESIGN.md](../docs/DATABASE_DESIGN.md) §2, §3 en §12.

## Databaserollen

| Rol                 | Gebruik                                         | URL                     |
| ------------------- | ----------------------------------------------- | ----------------------- |
| `livcoach_owner`    | Eigenaar van alle objecten; voert migraties uit | `DATABASE_URL_MIGRATE`  |
| `livcoach_app`      | API en workers; geen DDL, geen `BYPASSRLS`      | `DATABASE_URL_APP`      |
| `livcoach_platform` | Control Plane; alleen beheertabellen            | `DATABASE_URL_PLATFORM` |
| `livcoach_worker`   | Outbox-relay; geen tabelgrants, 2 functies      | `DATABASE_URL_WORKER`   |
| `livcoach_readonly` | Backupcontrole en monitoring                    | `DATABASE_URL_READONLY` |

Lokaal maakt `infrastructure/docker/postgres/init/01-roles.sql` de rollen aan (alleen ontwikkelwachtwoorden).
De postgres-container voert dat script alleen uit bij een **nieuw volume**; een bestaand volume:
`docker compose -f infrastructure/docker/docker-compose.yml down -v` (verwijdert de lokale data) en weer `up -d`,
of het script handmatig draaien (`psql ... -f 01-roles.sql`, idempotent). `DATABASE_URL` in `.env.example` is de
bootstrap-superuser van de container en wordt door de applicatie niet gebruikt.

**Productie:** de rollen worden via de infrastructuur aangemaakt (niet met dit script, niet met deze wachtwoorden),
met dezelfde eigenschappen: `livcoach_owner` bezit database en schema `public`; geen van de andere rollen is
superuser of heeft `BYPASSRLS`, `CREATEDB` of `CREATEROLE`; `PUBLIC` heeft geen `CREATE` op het schema.
`CREATEDB` voor de eigenaar is alleen voor lokaal en CI.

## Commando's

Vanuit de repositoryroot (export de variabelen uit `.env`, bijvoorbeeld `set -a; source .env; set +a`; zonder
variabelen gebruiken de scripts de lokale ontwikkelwaarden):

```
docker compose -f infrastructure/docker/docker-compose.yml up -d postgres
pnpm --filter @livcoach/database migrate:deploy      # migraties toepassen als livcoach_owner
pnpm --filter @livcoach/database migrate:down [n]    # laatste n migraties terugdraaien (down.sql)
pnpm --filter @livcoach/database test:db             # databasetests (echte PostgreSQL)
pnpm test:int                                        # API- en workertests (echte PostgreSQL + Redis)
pnpm --filter @livcoach/database exec prisma migrate dev --create-only --name <naam>   # nieuwe migratie
pnpm test                                            # unit-tests zonder database
```

`pnpm test` draait zonder database en Redis; `test:db` (ook `pnpm test:db` vanuit de root) heeft een draaiende,
gemigreerde PostgreSQL nodig en `pnpm test:int` (apps/api en services/workers) daarnaast Redis (`docker compose ... up -d postgres redis`);
beide draaien in CI in de job `database`. De tests maken eigen, tijdelijke databases
aan (`livcoach_test_*`, als `livcoach_owner`) en verwijderen ze weer; alleen de catalogustest leest de
gemigreerde hoofddatabase.

## Migraties en tabellen

| Migratie                               | Inhoud                                                                                                                                                                                                                                                                                  |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `20261207085339_tenants`               | `tenants`, `tenant_settings`, `tenant_branding`, opzoekfuncties voor een onderneming                                                                                                                                                                                                    |
| `20261207120000_audit`                 | `audit_logs`, `security_events` (append-only, gemengd)                                                                                                                                                                                                                                  |
| `20261207120100_identity`              | `users`, `roles`, `user_roles`, `user_sessions`, `password_reset_tokens`, `tenant_invitations`, `platform_admins`, `platform_admin_sessions`, `lookup_invitation_by_token_hash`, `create_system_roles`                                                                                  |
| `20261207120200_outbox`                | `outbox_events`, `claim_outbox_events`, `mark_outbox_events_processed`                                                                                                                                                                                                                  |
| `20261210120000_exercises`             | `exercises`, `exercise_muscle_groups`, `exercise_equipment`, `exercise_alternatives`, `exercise_media` (gemengd, per-werkwoord-policies, geen `DELETE` op `exercises`), triggers voor tenantgelijkheid, archivering en grenzen, uitbreiding van `file_assets` met doel `exercise_media` |
| `20261210120100_exercises_permissions` | rechten `training.exercises.read` en `.write`, `create_system_roles` (owner en trainer), backfill                                                                                                                                                                                       |

Grants per rol per tabel: [docs/DATABASE_DESIGN.md](../docs/DATABASE_DESIGN.md) §3.1. Daarnaast levert `AppDatabase`:
`lookupInvitation(tokenHash)`; `PlatformDatabase.createSystemRoles(tenantId)`; `WorkerDatabase.processOutbox(limit, handler)`
(outbox-relay over alle ondernemingen heen, `FOR UPDATE SKIP LOCKED`, claim en mark in één transactie). Het package wordt voor gebruik door api en workers gebouwd
(`pnpm --filter @livcoach/database build` naar `dist/`); turbo doet dat via `dependsOn: ["^build"]`.

## Tenantcontext in code

```ts
import { createAppDatabase, createPlatformDatabase } from '@livcoach/database';

const db = createAppDatabase(); // verbindt als livcoach_app (DATABASE_URL_APP)
await db.withTenant(tenantIdUitSessie, async (tx) => tx.tenantSetting.findMany());
const tenant = await db.lookupTenant({ slug }); // vóór login: alleen id, name, status, primaryColor
```

- De ruwe Prisma-client wordt niet geëxporteerd. Tenantwerk loopt uitsluitend via `withTenant`, dat een transactie
  opent en als eerste `set_config('app.tenant_id', $1, true)` uitvoert. Nooit een sessie-`SET`.
- `tenantId` komt uit de geverifieerde sessie of de job-payload, nooit uit clientinvoer.
- `createPlatformDatabase()` (Control Plane, `livcoach_platform`) heeft geen tenantcontext en alleen `transaction(fn)`.
- Het package exporteert TypeScript-bronbestanden (`exports` in `package.json`); de Prisma-client wordt gegenereerd
  in `generated/` (genegeerd door git) door `prisma generate`, dat `build`, `typecheck`, `test` en `test:db` aanroepen.

## Migratieregels

1. Geen migratie zonder migratietest en rollbackstrategie: elke migratiemap heeft `migration.sql` én `down.sql`.
2. Tenantgebonden tabellen hebben `tenant_id`, `UNIQUE (tenant_id, id)`, `ENABLE` + `FORCE ROW LEVEL SECURITY` en
   de policy `tenant_isolation` in **dezelfde migratie** als de tabel (Prisma kan dit niet modelleren: ruwe SQL).
3. Rechten zijn expliciete `GRANT`s per tabel per rol in de migratie; geen `DEFAULT PRIVILEGES`.
   `livcoach_platform` krijgt nooit rechten op dossiertabellen.
4. Werkwijze: model in `schema.prisma` (`@@map`, snake_case, `@default(uuid(7))`), `migrate dev --create-only`,
   ruwe SQL toevoegen, `down.sql` schrijven, `prisma migrate diff --from-config-datasource --to-schema schema.prisma --exit-code`
   mag geen verschil melden, `test:db` draaien.
5. Migraties worden centraal en serieel aangemaakt: één persoon of agent tegelijk wijst nummers toe en maakt het
   migratiebestand aan. Anderen leveren alleen een ontwerp of SQL-concept.

## Migraties P1.3

`authorization` (permissions, role_permissions, standaardrechten per systeemrol, backfill), `subscriptions` (plannen, abonnementen, entitlements, provisioningfuncties) en `idempotency` (idempotency_keys). Elk met `down.sql`; `test:db` bevat de up/down/up-test.

## Achter PgBouncer (transaction mode)

`docker compose ... up -d pgbouncer` start PgBouncer op `127.0.0.1:6432` (configuratie in `infrastructure/docker/pgbouncer/`). De suite draait er volledig achter als de applicatieverbindingen naar de pooler wijzen; migraties blijven direct:

```
export DATABASE_URL_APP=postgresql://livcoach_app:livcoach_app_dev@127.0.0.1:6432/livcoach
export DATABASE_URL_PLATFORM=postgresql://livcoach_platform:livcoach_platform_dev@127.0.0.1:6432/livcoach
export DATABASE_URL_WORKER=postgresql://livcoach_worker:livcoach_worker_dev@127.0.0.1:6432/livcoach
export POOLER_ADMIN_URL=postgresql://livcoach:livcoach_dev@127.0.0.1:6432/pgbouncer
pnpm test:db && pnpm test:int
```

`tests/db/pooler.test.ts` draait alleen met `POOLER_ADMIN_URL`. Zie docs/INFRASTRUCTURE.md §6.1 voor de vereiste instellingen.
