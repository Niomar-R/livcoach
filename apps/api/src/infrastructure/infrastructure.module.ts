import { Global, Inject, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import {
  type AppDatabase,
  type PlatformDatabase,
  createAppDatabase,
  createPlatformDatabase,
} from '@livcoach/database';
import { Redis } from 'ioredis';
import { type AppConfig, loadConfig } from '../config/app-config.js';
import { IdempotencyService } from './idempotency.js';
import { OutboxWriter } from './outbox-writer.js';
import { RateLimiter } from './rate-limiter.js';
import { APP_CONFIG, APP_DATABASE, PLATFORM_DATABASE, REDIS } from './tokens.js';

@Injectable()
class InfrastructureShutdown implements OnApplicationShutdown {
  constructor(
    @Inject(APP_DATABASE) private readonly app: AppDatabase,
    @Inject(PLATFORM_DATABASE) private readonly platform: PlatformDatabase,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async onApplicationShutdown(): Promise<void> {
    await Promise.allSettled([
      this.app.disconnect(),
      this.platform.disconnect(),
      this.redis.quit(),
    ]);
  }
}

/** Verbindingen die alle modules delen: configuratie, databaserollen, Redis, rate limiting. */
@Global()
@Module({
  providers: [
    { provide: APP_CONFIG, useFactory: (): AppConfig => loadConfig() },
    {
      provide: APP_DATABASE,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig): AppDatabase => createAppDatabase(config.databaseUrlApp),
    },
    {
      provide: PLATFORM_DATABASE,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig): PlatformDatabase =>
        createPlatformDatabase(config.databaseUrlPlatform),
    },
    {
      provide: REDIS,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig): Redis =>
        new Redis({ ...config.redis, lazyConnect: false, maxRetriesPerRequest: 2 }),
    },
    RateLimiter,
    OutboxWriter,
    IdempotencyService,
    InfrastructureShutdown,
  ],
  exports: [
    APP_CONFIG,
    APP_DATABASE,
    PLATFORM_DATABASE,
    REDIS,
    RateLimiter,
    OutboxWriter,
    IdempotencyService,
  ],
})
export class InfrastructureModule {}
