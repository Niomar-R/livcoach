import { defineConfig } from 'prisma/config';

// Prisma 7: verbindings-URL staat hier (niet in schema.prisma) en .env wordt niet automatisch geladen.
// Prisma Migrate (migrate deploy/dev/diff) verbindt als eigenaar `livcoach_owner`; de applicatie
// gebruikt deze URL niet. Voor `prisma validate` en `prisma generate` is geen database nodig.
export default defineConfig({
  schema: 'schema.prisma',
  migrations: {
    path: 'migrations',
  },
  datasource: {
    url:
      process.env.DATABASE_URL_MIGRATE ??
      'postgresql://livcoach_owner:livcoach_owner_dev@127.0.0.1:5432/livcoach',
  },
});
