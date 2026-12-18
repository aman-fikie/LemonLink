import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureApp } from './bootstrap';
import { RedisService } from './infra/redis.service';
import { RedisIoAdapter } from './realtime/redis-io.adapter';
import { setupSwagger } from './swagger';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  const config = app.get(ConfigService);

  configureApp(app);
  // Socket.IO uses the Redis adapter so rooms work across backend instances.
  const socketAdapter = new RedisIoAdapter(app, app.get(RedisService));
  await socketAdapter.connectToRedis();
  app.useWebSocketAdapter(socketAdapter);
  setupSwagger(app);
  app.enableShutdownHooks();

  const port = config.get<number>('PORT') ?? 3000;
  const instanceId = config.get<string>('INSTANCE_ID') ?? `backend-${port}`;

  await app.listen(port, '0.0.0.0');
  Logger.log(
    `LEMONLINK API instance "${instanceId}" listens on port ${port}`,
    'Bootstrap',
  );
  Logger.log(`Swagger UI: http://localhost:${port}/api/docs`, 'Bootstrap');
}

void bootstrap().catch((error: unknown) => {
  Logger.error(
    error instanceof Error ? error.message : String(error),
    undefined,
    'Bootstrap',
  );
  process.exit(1);
});
