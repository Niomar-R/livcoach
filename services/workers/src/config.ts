import type { ConnectionOptions } from 'bullmq';

/** Redis-verbindingsconfig uit environment. Maakt zelf geen verbinding. */
export function getRedisConnection(env: NodeJS.ProcessEnv = process.env): ConnectionOptions {
  return {
    host: env.REDIS_HOST ?? '127.0.0.1',
    port: Number(env.REDIS_PORT ?? 6379),
    ...(env.REDIS_PASSWORD ? { password: env.REDIS_PASSWORD } : {}),
    // Vereist door BullMQ Workers.
    maxRetriesPerRequest: null,
  };
}
