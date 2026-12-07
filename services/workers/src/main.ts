import { getRedisConnection } from './config.js';

// P0: nog geen queues of jobs. Hier worden later Workers geregistreerd met `connection`.
const connection = getRedisConnection();
const workers: { close(): Promise<void> }[] = [];

console.log(
  `[workers] gestart, redis ${String(connection && 'host' in connection ? connection.host : 'onbekend')}`,
);

let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[workers] ${signal} ontvangen, afsluiten`);
  await Promise.all(workers.map((worker) => worker.close()));
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

// Houd het proces in leven tot een signaal binnenkomt.
setInterval(() => undefined, 1 << 30);
