import type { DeletionRunOutcome, WorkerDatabase } from '@livcoach/database';

export interface PrivacyTickResult {
  /** Uitgevoerde (of afgebroken) verwijderingen in deze ronde. */
  runs: DeletionRunOutcome[];
  /** Aantal verwijderingen dat mislukte (status `failed`, herkansing volgt). */
  failures: number;
  /** Verwijderingen die zijn afgerond omdat de bestanden uit de opslag zijn. */
  completed: number;
  /** Exports die zijn vervallen (bestand gemarkeerd als verwijderd; de opruimjob haalt het object weg). */
  expiredExports: number;
}

/**
 * Eén ronde van het verwijder- en exportbeheer van Privacy (P2.5, D-136): voert alle verwijderingen uit die aan de
 * beurt zijn, rondt verwijderingen af waarvan de bestanden weg zijn en laat verlopen exports vervallen.
 *
 * Veilig bij gelijktijdigheid: elke job wordt in de database geclaimd (`FOR UPDATE SKIP LOCKED`) en in één transactie
 * uitgevoerd; meerdere workers voeren één job dus één keer uit. Een mislukte uitvoering is teruggerold, staat op
 * `failed` en wordt later opnieuw geprobeerd (maximaal 5 keer); de fout wordt hier gelogd (alleen de foutcode, nooit
 * gegevens) en stopt de ronde niet.
 */
export async function runPrivacyTick(
  db: WorkerDatabase,
  options: { maxJobs?: number; log?: (message: string) => void } = {},
): Promise<PrivacyTickResult> {
  const result: PrivacyTickResult = { runs: [], failures: 0, completed: 0, expiredExports: 0 };
  const max = options.maxJobs ?? 20;
  for (let i = 0; i < max; i += 1) {
    try {
      const run = await db.runNextDeletionJob();
      if (!run) break;
      result.runs.push(run);
      options.log?.(`verwijderjob ${run.jobId}: ${run.outcome}`);
    } catch (error) {
      result.failures += 1;
      options.log?.(
        `verwijderjob mislukt: ${error instanceof Error ? error.name : 'onbekend'} (herkansing volgt)`,
      );
    }
  }
  result.completed = await db.finalizeDeletionJobs();
  result.expiredExports = await db.expireExportJobs();
  return result;
}
