import { Injectable } from '@nestjs/common';
import { RedisService } from '../infra/redis.service';

const ONLINE_TTL_SECONDS = 90;
const LAST_SEEN_TTL_SECONDS = 60 * 60 * 24 * 30;

/**
 * Shared online/offline presence in Redis. Presence is informational only; it
 * never grants permission. When Redis is unreachable every check degrades to
 * offline instead of failing the request.
 */
@Injectable()
export class PresenceService {
  constructor(private readonly redis: RedisService) {}

  private onlineKey(userId: string): string {
    return `presence:user:${userId}`;
  }

  private lastSeenKey(userId: string): string {
    return `presence:last_seen:${userId}`;
  }

  async markOnline(userId: string): Promise<void> {
    try {
      await this.redis.client.set(
        this.onlineKey(userId),
        '1',
        'EX',
        ONLINE_TTL_SECONDS,
      );
    } catch {
      // Redis down: presence is unavailable, messaging still works.
    }
  }

  /** Refresh the online TTL. Called by the gateway heartbeat. */
  async refresh(userId: string): Promise<void> {
    await this.markOnline(userId);
  }

  async markOffline(userId: string): Promise<string | null> {
    const now = new Date().toISOString();
    try {
      await this.redis.client
        .multi()
        .del(this.onlineKey(userId))
        .set(this.lastSeenKey(userId), now, 'EX', LAST_SEEN_TTL_SECONDS)
        .exec();
    } catch {
      // Ignore Redis errors.
    }
    return now;
  }

  async isOnline(userId: string): Promise<boolean> {
    try {
      return (await this.redis.client.exists(this.onlineKey(userId))) === 1;
    } catch {
      return false;
    }
  }

  async getLastSeen(userId: string): Promise<string | null> {
    try {
      return await this.redis.client.get(this.lastSeenKey(userId));
    } catch {
      return null;
    }
  }
}
