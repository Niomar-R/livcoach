# database

Package `@livcoach/database`: Prisma 7 (PostgreSQL), migraties, rollen, tenantcontext en databasetests.
Ontwerp: [docs/DATABASE_DESIGN.md](../docs/DATABASE_DESIGN.md) §2, §3 en §12.

## Databaserollen

| Rol                 | Gebruik                                         | URL                     |
| ------------------- | ----------------------------------------------- | ----------------------- |
| `livcoach_owner`    | Eigenaar van alle objecten; voert migraties uit | `DATABASE_URL_MIGRATE`  |
| `livcoach_app`      | API en workers; geen DDL, geen `BYPASSRLS`      | `DATABASE_URL_APP`      |
| `livcoach_platform` | Control Plane; alleen beheertabellen            | `DATABASE_URL_PLATFORM` |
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
pnpm --filter @livcoach/database exec prisma migrate dev --create-only --name <naam>   # nieuwe migratie
pnpm test                                            # unit-tests zonder database
```

`pnpm test` draait zonder database; `test:db` (ook `pnpm test:db` vanuit de root) heeft een draaiende,
gemigreerde PostgreSQL nodig en draait in CI in de job `database`. De tests maken eigen, tijdelijke databases
aan (`livcoach_test_*`, als `livcoach_owner`) en verwijderen ze weer; alleen de catalogustest leest de
gemigreerde hoofddatabase.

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
