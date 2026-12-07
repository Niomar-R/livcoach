import { openSecret } from '@livcoach/domain';
import { Worker, type ConnectionOptions, type Job } from 'bullmq';
import { MAIL_QUEUE, type MailJobData } from '../outbox/outbox-relay.js';
import type { MailPort } from './mail.port.js';
import { buildMail, type MailSecret } from './templates.js';

export const OUTBOX_SECRET_CONTEXT = 'outbox.v1';

export function createMailProcessor(mail: MailPort, outboxKey: Buffer, baseUrl: string) {
  return async (job: Job<MailJobData>): Promise<void> => {
    const secret = JSON.parse(
      openSecret(job.data.secret, outboxKey, OUTBOX_SECRET_CONTEXT),
    ) as MailSecret;
    const message = buildMail(job.data.template, secret, baseUrl);
    if (!message) throw new Error(`unknown mail template ${job.data.template}`);
    await mail.send(message);
  };
}

export function createMailWorker(
  connection: ConnectionOptions,
  mail: MailPort,
  outboxKey: Buffer,
  baseUrl: string,
): Worker<MailJobData> {
  return new Worker<MailJobData>(MAIL_QUEUE, createMailProcessor(mail, outboxKey, baseUrl), {
    connection,
    concurrency: 5,
  });
}
