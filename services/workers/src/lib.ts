/**
 * Bibliotheekingang voor tests en andere pakketten (`@livcoach/workers/lib`): de verwerkers zonder de
 * proces-opstart van `main.ts`. De API-integratietests draaien hiermee de echte relay en scanworker.
 */
export { ClamAvScanner, loadClamAvConfig, parseReply } from './files/clamav.adapter.js';
export {
  FILE_PURGE_QUEUE,
  FILE_SCAN_QUEUE,
  type FileJobData,
  createPurgeProcessor,
  createScanProcessor,
} from './files/file-processors.js';
export {
  DEFAULT_RETRY,
  FILE_JOB_ATTEMPTS,
  FILE_JOB_OPTIONS,
  type RetryPolicy,
  createFilePurgeWorker,
  createFileScanWorker,
} from './files/file-workers.js';
export { S3ObjectStorage, loadS3Config, type S3Config } from './files/s3.adapter.js';
export {
  ScannerUnavailableError,
  type ScanVerdict,
  type VirusScannerPort,
} from './files/scanner.port.js';
export type { ObjectStoragePort, StoredObject } from './files/storage.port.js';
export { MAIL_QUEUE, relayOutbox, type FileQueues } from './outbox/outbox-relay.js';
export { runPrivacyTick, type PrivacyTickResult } from './privacy/privacy-runner.js';
