import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import type { RateLimitRule } from '../config/app-config.js';
import { REDIS } from './tokens.js';

// Vaste telling per venster, met oplopende blokkade: elke overschrijding binnen 24 uur verdubbelt
// de blokkade (venster x 2^(n-1), maximaal 1 uur). Eén Lua-aanroep, dus atomair en zonder race.
const SCRIPT = `
local blocked = redis.call('TTL', KEYS[2])
if blocked > 0 then return blocked end
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[2]) end
if count <= tonumber(ARGV[1]) then return 0 end
local strikes = redis.call('INCR', KEYS[3])
redis.call('EXPIRE', KEYS[3], 86400)
local block = math.min(tonumber(ARGV[2]) * 2 ^ (strikes - 1), 3600)
redis.call('SET', KEYS[2], 1, 'EX', math.floor(block))
return math.floor(block)
`;

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

/** Rate limiting met Redis-tellers (SAAS_ARCHITECTURE.md §4.7). Sleutels bevatten nooit ruwe PII. */
@Injectable()
export class RateLimiter {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  /** Telt één poging en geeft aan of die is toegestaan. */
  async hit(scope: string, identifier: string, rule: RateLimitRule): Promise<RateLimitResult> {
    const id = createHash('sha256').update(identifier).digest('hex').slice(0, 32);
    const base = `rl:${scope}:${id}`;
    const result = (await this.redis.eval(
      SCRIPT,
      3,
      `${base}:count`,
      `${base}:block`,
      `${base}:strikes`,
      String(rule.max),
      String(rule.windowSeconds),
    )) as number;
    return { allowed: result === 0, retryAfterSeconds: result };
  }
}
