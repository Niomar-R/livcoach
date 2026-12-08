export interface ExportJobView {
  id: string;
  clientId: string | null;
  status: string;
  requestedAt: string;
  startedAt: string | null;
  readyAt: string | null;
  expiresAt: string | null;
  expiredAt: string | null;
  sizeBytes: number | null;
  errorCode: string | null;
}

export interface DeletionJobView {
  id: string;
  clientId: string | null;
  clientName: string | null;
  status: string;
  requestedAt: string;
  executeAfter: string;
  cancelledAt: string | null;
  cancelReason: string | null;
  attempts: number;
  executedAt: string | null;
  completedAt: string | null;
}
