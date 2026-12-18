import { Injectable } from '@nestjs/common';
import { RedisService } from '../infra/redis.service';

const FEED_CACHE_TTL_SECONDS = 45;

/**
 * Short-lived per-viewer feed cache in Redis.
 *
 * Keys are versioned per viewer (`feed:user:<id>:version`), so invalidation
 * only increments the version instead of scanning keys. Cache failures never
 * break a request: the service falls back to PostgreSQL.
 */
@Injectable()
export class FeedCacheService {
  constructor(private readonly redis: RedisService) {}

  async wrap<T>(
    viewerId: string,
    cursor: string | null,
    limit: number,
    loader: () => Promise<T>,
  ): Promise<T> {
    const client = this.redis?.client;
    if (!client) {
      return loader();
    }

    let key: string | null = null;
    try {
      const version = (await client.get(this.versionKey(viewerId))) ?? '0';
      key = `feed:user:${viewerId}:v${version}:${cursor ?? 'first'}:${limit}`;
      const cached = await client.get(key);
      if (cached) {
        return JSON.parse(cached) as T;
      }
    } catch {
      key = null;
    }

    const value = await loader();

    if (key) {
      try {
        await client.set(
          key,
          JSON.stringify(value),
          'EX',
          FEED_CACHE_TTL_SECONDS,
        );
      } catch {
        // Cache writes are best-effort; PostgreSQL returned the data.
      }
    }
    return value;
  }

  async invalidateUsers(userIds: string[]): Promise<void> {
    const client = this.redis?.client;
    if (!client || userIds.length === 0) {
      return;
    }
    const unique = [...new Set(userIds)].filter(Boolean);
    await Promise.all(
      unique.map(async (userId) => {
        try {
          await client.incr(this.versionKey(userId));
        } catch {
          // TTL bounds stale data if Redis is unavailable.
        }
      }),
    );
  }

  private versionKey(viewerId: string): string {
    return `feed:user:${viewerId}:version`;
  }
}
