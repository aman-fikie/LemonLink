import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { RedisService } from '../infra/redis.service';

interface RedisCounterClient {
  incr(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<number>;
}

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

/**
 * Shared Redis-backed fixed-window rate limiter. Counters are stored in Redis
 * so every backend instance enforces the same limits. If Redis is unavailable
 * the limiter fails open and logs a warning, matching the API's availability
 * stance for shared cache/presence dependencies.
 */
@Injectable()
export class RateLimitService {
  private readonly logger = new Logger(RateLimitService.name);

  constructor(private readonly redis: RedisService) {}

  async consume(
    key: string,
    limit: number,
    windowSeconds: number,
  ): Promise<RateLimitResult> {
    const client = (
      this.redis as unknown as { client?: Partial<RedisCounterClient> }
    ).client;
    if (
      !client ||
      typeof client.incr !== 'function' ||
      typeof client.expire !== 'function'
    ) {
      return { allowed: true, retryAfterSeconds: 0 };
    }

    try {
      const count = await client.incr(key);
      if (count === 1) {
        await client.expire(key, windowSeconds);
      }
      if (count > limit) {
        return { allowed: false, retryAfterSeconds: windowSeconds };
      }
      return { allowed: true, retryAfterSeconds: 0 };
    } catch (error) {
      this.logger.warn(
        `Rate limit check failed for ${key}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return { allowed: true, retryAfterSeconds: 0 };
    }
  }

  async enforce(
    key: string,
    limit: number,
    windowSeconds: number,
  ): Promise<void> {
    const result = await this.consume(key, limit, windowSeconds);
    if (!result.allowed) {
      throw new HttpException(
        {
          code: 'RATE_LIMITED',
          message: 'Too many requests. Try again later.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }
}
