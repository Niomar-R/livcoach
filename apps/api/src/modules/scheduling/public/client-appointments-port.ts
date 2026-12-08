/**
 * Export-interface van Scheduling voor de Privacy-module (D-124, voorbereiding P2.5): de afspraken van één klant.
 * Wissen loopt niet via deze poort maar via `WorkerDatabase.eraseSchedulingClient` (database-functie
 * `scheduling_erase_client`, EXECUTE alleen voor `livcoach_worker`), vóór `eraseCrmClient`.
 */
export interface ClientAppointmentsExport {
  clientId: string;
  exportedAt: string;
  appointments: Record<string, unknown>[];
}

export interface ClientAppointmentsPort {
  exportClient(tenantId: string, clientId: string): Promise<ClientAppointmentsExport>;
}
