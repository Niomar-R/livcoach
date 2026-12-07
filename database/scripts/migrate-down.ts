import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

/**
 * Rollbackstrategie (DATABASE_DESIGN.md §12): elke migratiemap heeft een `down.sql`. Dit script
 * voert de `down.sql` van de laatst toegepaste migratie(s) uit, nieuwste eerst, en verwijdert de
 * bijbehorende rij uit `_prisma_migrations`, zodat `prisma migrate deploy` ze opnieuw kan toepassen.
 * Draait als `livcoach_owner`.
 */
export const migrationsDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../migrations',
);

export async function migrateDown(connectionString: string, steps = 1): Promise<string[]> {
  const client = new pg.Client({ connectionString });
  await client.connect();
  const reverted: string[] = [];
  try {
    const { rows } = await client.query<{ migration_name: string }>(
      `SELECT migration_name FROM _prisma_migrations
       WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL
       ORDER BY migration_name DESC LIMIT $1`,
      [steps],
    );
    for (const { migration_name } of rows) {
      const dir = path.join(migrationsDir, migration_name);
      if (!(await readdir(dir)).includes('down.sql')) {
        throw new Error(`${migration_name}: down.sql ontbreekt`);
      }
      const sql = await readFile(path.join(dir, 'down.sql'), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('DELETE FROM _prisma_migrations WHERE migration_name = $1', [
          migration_name,
        ]);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
      reverted.push(migration_name);
    }
  } finally {
    await client.end();
  }
  return reverted;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const url = process.env.DATABASE_URL_MIGRATE;
  if (!url) throw new Error('DATABASE_URL_MIGRATE is not set');
  const steps = process.argv[2] ? Number(process.argv[2]) : 1;
  if (!Number.isInteger(steps) || steps < 1) throw new Error('Gebruik: migrate-down [aantal >= 1]');
  const reverted = await migrateDown(url, steps);
  console.log(
    reverted.length ? `Teruggedraaid: ${reverted.join(', ')}` : 'Niets om terug te draaien',
  );
}
