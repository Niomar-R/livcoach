/**
 * Export- en wisinterface van CRM voor de Privacy-module (D-124, voorbereiding P2.5). Privacy leest of wist nooit
 * rechtstreeks in CRM-tabellen; ze vraagt CRM om het deel van één klant. Er is nog geen Privacy-module of job:
 * dit is het contract waar die later op aansluit.
 */
export interface ClientDataExport {
  clientId: string;
  exportedAt: string;
  /** Alle gegevens van de klant in machineleesbare vorm (datums als ISO-tekst). */
  data: {
    client: Record<string, unknown>;
    profile: Record<string, unknown> | null;
    goals: Record<string, unknown>[];
    preferences: Record<string, unknown>[];
    notes: Record<string, unknown>[];
    intakes: (Record<string, unknown> & { answers: Record<string, unknown>[] })[];
    documents: Record<string, unknown>[];
    consents: Record<string, unknown>[];
    statusHistory: Record<string, unknown>[];
  };
  /** Bestanden (Files) die bij de export horen; de Privacy-module haalt ze via Files op. */
  fileIds: string[];
  /** Gekoppeld account (Identity) dat Identity zelf afhandelt. */
  userId: string | null;
}

export interface ClientDataPort {
  exportClient(tenantId: string, clientId: string): Promise<ClientDataExport>;
}

/**
 * Wissen van één klant is geen onderdeel van de API-poort: het loopt alleen via het verwijderproces van
 * Privacy (`data_deletion_jobs`, P2.5) in een worker, met `WorkerDatabase.eraseCrmClient` uit
 * `@livcoach/database` (database-functie `crm_erase_client`, EXECUTE alleen voor `livcoach_worker`). Die
 * markeert ook de bestanden van de klant als verwijderd en zet per bestand een outbox-event klaar, zodat de
 * opruimjob de objecten uit de opslag verwijdert.
 */
