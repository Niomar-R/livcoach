# database

Prisma-configuratie voor PostgreSQL. In P0 bevat het schema alleen `generator` en `datasource`, nog geen modellen.

## Configuratie

Prisma 7 verwacht de verbindings-URL in `prisma.config.ts` (niet meer in `schema.prisma`). Het
bestand leest `DATABASE_URL` uit de omgeving, met de lokale ontwikkelwaarde als terugval.
`.env` wordt door Prisma 7 niet automatisch geladen.

- `pnpm --filter @livcoach/database build` voert `prisma validate` uit (geen database nodig).
- `migrations/` bevat de migraties, `seeds/` de seed-scripts.

## Migratieregels

1. Geen migratie zonder migratietest en rollbackstrategie.
2. Tenantgebonden tabellen hebben altijd een kolom `tenant_id` en een RLS-policy (Row Level Security).
3. RLS-policies worden als ruwe SQL in de migratie opgenomen (Prisma kan ze niet modelleren).
4. Migraties worden centraal en serieel aangemaakt: één persoon of agent tegelijk wijst
   nummers toe en maakt het migratiebestand aan. Anderen leveren alleen een ontwerp of SQL-concept.
