import type { Readable } from 'node:stream';

/** Poort naar de privé-objectopslag voor de workers (regel 8). De S3-adapter staat apart. */
export interface StoredObject {
  sizeBytes: number;
  body: Readable;
}

export interface ObjectStoragePort {
  /** Leest een object; `null` als het niet bestaat. Andere fouten worden gegooid (de job herhaalt). */
  read(key: string): Promise<StoredObject | null>;
  /** Verwijdert een object; idempotent (een ontbrekend object is geen fout). */
  delete(key: string): Promise<void>;
}
