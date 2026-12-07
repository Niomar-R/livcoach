# LivCoach

Multi-tenant SaaS voor personal trainers. Dit is een pnpm-workspace met Turborepo. Fase P0 levert alleen het skelet en de CI, nog geen applicatiefunctionaliteit.

## Vereisten

- Node.js >= 24 (zie `.nvmrc`)
- pnpm 9.15.0 (zie `packageManager` in `package.json`)
- Docker met Compose, voor PostgreSQL, Redis en objectopslag

## Lokaal starten

```sh
pnpm install
cp .env.example .env
docker compose -f infrastructure/docker/docker-compose.yml up -d --wait
pnpm dev
```

Services na `pnpm dev`: API op http://localhost:4000/api/v1/health (Swagger op `/api/v1/docs`), web op http://localhost:3000, admin op http://localhost:3001.

Stoppen van de infrastructuur: `docker compose -f infrastructure/docker/docker-compose.yml down`.

## Commando's

`pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm format`.

## Indeling

- `apps/`: api (NestJS), web en admin (Next.js), ios en android (native placeholders, volgen in P6)
- `packages/`: shared-types, api-client, domain, design-system
- `services/workers`: BullMQ-workers
- `database/`: Prisma-configuratie, migraties en seeds
- `infrastructure/`: lokale Docker-omgeving en Dockerfiles; Kubernetes, Helm en monitoring verwijzen naar `docs/INFRASTRUCTURE.md`
- `tests/`: module-overstijgende tests
