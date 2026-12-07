import { defineConfig } from 'prisma/config';

// Prisma 7: verbindings-URL staat hier (niet in schema.prisma) en .env wordt niet automatisch geladen.
// Voor `prisma validate` is geen draaiende database nodig.
export default defineConfig({
  schema: 'schema.prisma',
  migrations: {
    path: 'migrations',
  },
  datasource: {
    url: process.env.DATABASE_URL ?? 'postgresql://livcoach:livcoach_dev@127.0.0.1:5432/livcoach',
  },
});
