import { Injectable, OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';

/**
 * Shared Redis client. The backend is stateless; cache and presence data live
 * here so every backend instance sees the same data.
 */
@Injectable()
export class RedisService implements OnModuleDestroy {
  readonly client: Redis;

  constructor() {
    this.client = new Redis({
      host: process.env.REDIS_HOST ?? 'localhost',
      port: Number(process.env.REDIS_PORT ?? 6379),
      password: process.env.REDIS_PASSWORD || undefined,
      connectTimeout: 2000,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      // Keep trying to reconnect in the background while the API runs.
      retryStrategy: (times: number) => Math.min(times * 200, 2000),
    });

    // Connection errors are reported through health checks, not as crashes.
    this.client.on('error', () => undefined);
  }

  async ping(): Promise<void> {
    const reply = await this.client.ping();
    if (reply !== 'PONG') {
      throw new Error(`Unexpected Redis reply: ${reply}`);
    }
  }

  async onModuleDestroy(): Promise<void> {
    try {
      if (this.client.status === 'ready') {
        await this.client.quit();
      }
    } catch {
      // Ignore errors while shutting down.
    }
    this.client.disconnect();
  }
}
