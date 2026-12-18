import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { RedisService } from '../infra/redis.service';
import { StoriesCleanupResult, StoriesService } from './stories.service';

const CLEANUP_LOCK_KEY = 'stories:cleanup:lock';
const CLEANUP_LOCK_TTL_MS = 60_000;
const DEFAULT_CLEANUP_INTERVAL_MS = 120_000;
const RELEASE_LOCK_SCRIPT =
  "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";

/**
 * Runs expired-story cleanup on a timer. Every backend instance starts the
 * timer, but a shared Redis lock (SET NX PX) lets only one instance run a
 * cycle at a time. Per-row locks with SKIP LOCKED provide a second safety
 * net if a lock expires during a long cleanup.
 */
@Injectable()
export class StoriesCleanupService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(StoriesCleanupService.name);
  private readonly intervalMs: number;
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly stories: StoriesService,
    private readonly redis: RedisService,
  ) {
    const configured = Number(process.env.STORY_CLEANUP_INTERVAL_MS);
    this.intervalMs =
      Number.isFinite(configured) && configured >= 1000
        ? configured
        : DEFAULT_CLEANUP_INTERVAL_MS;
  }

  onModuleInit(): void {
    this.timer = setInterval(() => {
      void this.runWithLock().catch((error: unknown) => {
        this.logger.warn(
          `Story cleanup failed: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      });
    }, this.intervalMs);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  /**
   * Run one cleanup cycle only when this instance gets the shared lock.
   * Returns null when another instance holds the lock or Redis is unavailable.
   */
  async runWithLock(): Promise<StoriesCleanupResult | null> {
    const client = this.redis?.client;
    if (!client) {
      return null;
    }

    const token = randomUUID();
    let acquired: string | null = null;
    try {
      acquired = await client.set(
        CLEANUP_LOCK_KEY,
        token,
        'PX',
        CLEANUP_LOCK_TTL_MS,
        'NX',
      );
    } catch {
      return null;
    }
    if (acquired !== 'OK') {
      return null;
    }

    try {
      return await this.stories.cleanupExpiredStories();
    } finally {
      try {
        await client.eval(RELEASE_LOCK_SCRIPT, 1, CLEANUP_LOCK_KEY, token);
      } catch {
        // The lock expires on its own if release fails.
      }
    }
  }
}
