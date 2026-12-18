import { Injectable } from '@nestjs/common';
import { RedisService } from '../infra/redis.service';

const STORY_CACHE_MAX_TTL_SECONDS = 30;
const GLOBAL_VERSION_KEY = 'stories:global:version';

export interface StoryCacheLoadResult<T> {
  value: T;
  earliestExpiry: Date | string | null;
}

/**
 * Per-viewer stories feed cache in Redis.
 *
 * The TTL is capped at 30 seconds and at the earliest story expiry, so an
 * expired story is never served from cache even before cleanup runs.
 *
 * Keys include a global version and a per-viewer version. Story create,
 * delete, expiry, and connection changes increment them, so deleted or
 * private content does not stay cached. Cache failures fall back to
 * PostgreSQL and never fail a request.
 */
@Injectable()
export class StoryCacheService {
  constructor(private readonly redis: RedisService) {}

  async wrap<T>(
    viewerId: string,
    loader: () => Promise<StoryCacheLoadResult<T>>,
  ): Promise<T> {
    const client = this.redis?.client;
    if (!client) {
      return (await loader()).value;
    }

    let key: string | null = null;
    try {
      const globalVersion = (await client.get(GLOBAL_VERSION_KEY)) ?? '0';
      const userVersion =
        (await client.get(this.userVersionKey(viewerId))) ?? '0';
      key = `stories:user:${viewerId}:g${globalVersion}:v${userVersion}:feed`;
      const cached = await client.get(key);
      if (cached) {
        return JSON.parse(cached) as T;
      }
    } catch {
      key = null;
    }

    const loaded = await loader();

    if (key) {
      const ttlSeconds = this.cacheTtlSeconds(loaded.earliestExpiry);
      if (ttlSeconds > 0) {
        try {
          await client.set(key, JSON.stringify(loaded.value), 'EX', ttlSeconds);
        } catch {
          // Cache writes are best-effort; PostgreSQL returned the data.
        }
      }
    }
    return loaded.value;
  }

  async invalidateUsers(userIds: string[]): Promise<void> {
    const client = this.redis?.client;
    if (!client) {
      return;
    }

    try {
      await client.incr(GLOBAL_VERSION_KEY);
    } catch {
      // TTL bounds stale data if Redis is unavailable.
    }

    const unique = [...new Set(userIds)].filter(Boolean);
    await Promise.all(
      unique.map(async (userId) => {
        try {
          await client.incr(this.userVersionKey(userId));
        } catch {
          // TTL bounds stale data if Redis is unavailable.
        }
      }),
    );
  }

  private cacheTtlSeconds(earliestExpiry: Date | string | null): number {
    if (earliestExpiry === null) {
      return STORY_CACHE_MAX_TTL_SECONDS;
    }
    const expiresAt =
      earliestExpiry instanceof Date
        ? earliestExpiry.getTime()
        : Date.parse(earliestExpiry);
    if (!Number.isFinite(expiresAt)) {
      return STORY_CACHE_MAX_TTL_SECONDS;
    }
    const remainingSeconds = Math.floor((expiresAt - Date.now()) / 1000);
    if (remainingSeconds <= 0) {
      return 0;
    }
    return Math.min(STORY_CACHE_MAX_TTL_SECONDS, remainingSeconds);
  }

  private userVersionKey(viewerId: string): string {
    return `stories:user:${viewerId}:version`;
  }
}
