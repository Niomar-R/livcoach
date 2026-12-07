import { Worker, type ConnectionOptions } from 'bullmq';
import {
  FILE_PURGE_QUEUE,
  FILE_SCAN_QUEUE,
  type FileJobData,
  type FileProcessorDeps,
  createPurgeProcessor,
  createScanProcessor,
} from './file-processors.js';

/** Eerste wachttijd en bovengrens van de herhaling bij een storing (scanner of opslag), in ms. */
export interface RetryPolicy {
  baseMs: number;
  maxMs: number;
}
export const DEFAULT_RETRY: RetryPolicy = { baseMs: 5_000, maxMs: 300_000 };

/** Jobopties voor scan- en purge-jobs: bijna onbeperkt herhalen (24 uur), nooit stilzwijgend opgeven. */
export const FILE_JOB_ATTEMPTS = 288;
export const FILE_JOB_OPTIONS = {
  attempts: FILE_JOB_ATTEMPTS,
  backoff: { type: 'custom' },
  removeOnComplete: { age: 7 * 24 * 3600 },
  removeOnFail: { age: 30 * 24 * 3600 },
} as const;

const backoffStrategy =
  (policy: RetryPolicy) =>
  (attemptsMade: number): number =>
    Math.min(policy.baseMs * 2 ** Math.max(attemptsMade - 1, 0), policy.maxMs);

export function createFileScanWorker(
  connection: ConnectionOptions,
  deps: FileProcessorDeps,
  options: { prefix?: string; retry?: RetryPolicy } = {},
): Worker<FileJobData> {
  return new Worker<FileJobData>(FILE_SCAN_QUEUE, createScanProcessor(deps), {
    connection,
    concurrency: 3,
    ...(options.prefix ? { prefix: options.prefix } : {}),
    settings: { backoffStrategy: backoffStrategy(options.retry ?? DEFAULT_RETRY) },
  });
}

export function createFilePurgeWorker(
  connection: ConnectionOptions,
  deps: FileProcessorDeps,
  options: { prefix?: string; retry?: RetryPolicy } = {},
): Worker<FileJobData> {
  return new Worker<FileJobData>(FILE_PURGE_QUEUE, createPurgeProcessor(deps), {
    connection,
    concurrency: 3,
    ...(options.prefix ? { prefix: options.prefix } : {}),
    settings: { backoffStrategy: backoffStrategy(options.retry ?? DEFAULT_RETRY) },
  });
}
