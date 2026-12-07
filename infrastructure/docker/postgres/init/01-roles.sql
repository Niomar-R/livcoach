-- Alleen voor lokale ontwikkeling en CI. Productie maakt de rollen via de infrastructuur aan
-- (zie database/README.md); de wachtwoorden hieronder zijn bewust waardeloos.
--
-- Wordt door de postgres-image uitgevoerd bij het aanmaken van een nieuw volume (als de
-- bootstrap-superuser, verbonden met POSTGRES_DB) en in CI met `psql -f`. Idempotent.

DO $$
BEGIN
  -- Eigenaar van alle objecten; voert migraties uit. CREATEDB alleen lokaal/CI: `prisma migrate dev`
  -- gebruikt een shadow-database en de migratietest maakt een lege testdatabase.
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'livcoach_owner') THEN
    CREATE ROLE livcoach_owner LOGIN PASSWORD 'livcoach_owner_dev'
      NOSUPERUSER NOBYPASSRLS NOCREATEROLE CREATEDB;
  END IF;
  -- API en workers: geen DDL, geen eigenaarschap, geen BYPASSRLS.
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'livcoach_app') THEN
    CREATE ROLE livcoach_app LOGIN PASSWORD 'livcoach_app_dev'
      NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB;
  END IF;
  -- Control Plane: rechten alleen via expliciete GRANTs per tabel in de migraties (D-061).
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'livcoach_platform') THEN
    CREATE ROLE livcoach_platform LOGIN PASSWORD 'livcoach_platform_dev'
      NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB;
  END IF;
  -- Outbox-relay in services/workers: geen tabelgrants, alleen EXECUTE op twee functies (D-128).
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'livcoach_worker') THEN
    CREATE ROLE livcoach_worker LOGIN PASSWORD 'livcoach_worker_dev'
      NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB;
  END IF;
  -- Backupcontrole en monitoring.
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'livcoach_readonly') THEN
    CREATE ROLE livcoach_readonly LOGIN PASSWORD 'livcoach_readonly_dev'
      NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB;
  END IF;
END
$$;

DO $$
BEGIN
  EXECUTE format('ALTER DATABASE %I OWNER TO livcoach_owner', current_database());
  EXECUTE format('REVOKE ALL ON DATABASE %I FROM PUBLIC', current_database());
  EXECUTE format(
    'GRANT CONNECT ON DATABASE %I TO livcoach_owner, livcoach_app, livcoach_platform, livcoach_worker, livcoach_readonly',
    current_database()
  );
END
$$;

ALTER SCHEMA public OWNER TO livcoach_owner;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO livcoach_app, livcoach_platform, livcoach_worker, livcoach_readonly;
