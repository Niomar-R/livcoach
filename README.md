# LivCoach

Multi-tenant SaaS voor personal trainers. Dit is een pnpm-workspace met Turborepo. Fases P0 tot en met P2 zijn gebouwd; zie [docs/STATUS.md](docs/STATUS.md) voor de actuele stand en de volgende stap.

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

## Control Plane lokaal doorlopen

```
docker compose -f infrastructure/docker/docker-compose.yml up -d --wait
pnpm --filter @livcoach/database migrate:deploy
pnpm --filter @livcoach/api dev:seed      # alleen dev: beheerder, ontwikkelplan, voorbeeldonderneming (placeholderwaarden)
pnpm --filter @livcoach/api dev           # API op http://localhost:4000
pnpm --filter @livcoach/admin dev         # Control Plane op http://localhost:3001
```

`dev:seed` toont eenmalig het TOTP-geheim van de dev-beheerder (`dev-beheerder@example.invalid`); voeg het toe aan een authenticator-app. Zet in `.env` minimaal `CSRF_SECRET` en `COOKIE_SECURE=false` (zie `.env.example`). De uitnodigingsmail staat in Mailpit (http://127.0.0.1:8026). De echte eerste onderneming (Coaching by Gerr) wordt niet met het seedscript aangemaakt maar via de Control Plane, zie de procedure in `docs/ROADMAP.md` (P1). Rooktest: bouw API en admin (`pnpm build`) en draai `pnpm --filter @livcoach/admin exec playwright install chromium` en `pnpm --filter @livcoach/admin test:e2e`.

## Commando's

`pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm format`.

## Indeling

- `apps/`: api (NestJS), web en admin (Next.js), ios en android (native placeholders, volgen in P6)
- `packages/`: shared-types, api-client, domain, design-system
- `services/workers`: BullMQ-workers
- `database/`: Prisma-configuratie, migraties en seeds
- `infrastructure/`: lokale Docker-omgeving en Dockerfiles; Kubernetes, Helm en monitoring verwijzen naar `docs/INFRASTRUCTURE.md`
- `tests/`: module-overstijgende tests
