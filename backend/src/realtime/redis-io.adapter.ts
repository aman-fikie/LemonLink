import { Logger } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import type { INestApplicationContext } from '@nestjs/common';
import type { ServerOptions } from 'socket.io';
import { RedisService } from '../infra/redis.service';

/**
 * Socket.IO adapter backed by Redis pub/sub. Every backend instance creates its
 * own pub/sub connections, so a room emit on instance A reaches sockets
 * connected to instance B. Nginx needs no sticky sessions.
 *
 * If Redis is unreachable at startup the app still starts with the default
 * local adapter (single-instance realtime only) and logs a warning. Presence
 * checks report offline and health checks report Redis down.
 */
export class RedisIoAdapter extends IoAdapter {
  private readonly adapterLogger = new Logger(RedisIoAdapter.name);
  private adapterConstructor?: ReturnType<typeof createAdapter>;

  constructor(
    app: INestApplicationContext,
    private readonly redis: RedisService,
  ) {
    super(app);
  }

  async connectToRedis(): Promise<void> {
    try {
      const pubClient = this.redis.client.duplicate({
        lazyConnect: true,
        enableOfflineQueue: false,
        maxRetriesPerRequest: 1,
      });
      const subClient = pubClient.duplicate({
        lazyConnect: true,
        enableOfflineQueue: false,
      });
      pubClient.on('error', () => undefined);
      subClient.on('error', () => undefined);

      await Promise.all([pubClient.connect(), subClient.connect()]);
      this.adapterConstructor = createAdapter(pubClient, subClient);
      this.adapterLogger.log('Socket.IO Redis adapter connected');
    } catch (error) {
      this.adapterLogger.warn(
        `Socket.IO Redis adapter unavailable; using local adapter only: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  createIOServer(port: number, options?: ServerOptions): unknown {
    const server = super.createIOServer(port, options);
    if (this.adapterConstructor) {
      server.adapter(this.adapterConstructor);
    }
    return server;
  }
}
