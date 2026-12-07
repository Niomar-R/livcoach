/**
 * Poort naar de virusscanner (regel 8, D-132). Uitkomsten zijn `clean` of `infected`; elke andere
 * toestand (scanner onbereikbaar, time-out, onbegrijpelijk antwoord, te groot) is een
 * `ScannerUnavailableError`: de aanroeper mag het bestand dan NOOIT beschikbaar maken (geen fail-open)
 * en probeert het later opnieuw.
 */
export type ScanVerdict = { clean: true } | { clean: false; signature: string };

export class ScannerUnavailableError extends Error {
  override name = 'ScannerUnavailableError';
}

export interface VirusScannerPort {
  /** Streamt de inhoud naar de scanner. `chunks` wordt precies één keer gelezen. */
  scan(chunks: AsyncIterable<Uint8Array>): Promise<ScanVerdict>;
  /** Of de scanner bereikbaar is (PING/PONG). */
  ping(): Promise<boolean>;
}
