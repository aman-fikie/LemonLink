import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  const port = Number(process.env.PORT ?? 3000);
  const instanceId = process.env.INSTANCE_ID ?? `backend-${port}`;

  app.setGlobalPrefix('api/v1');
  app.enableCors({
    origin:
      process.env.CORS_ORIGINS === '*' || !process.env.CORS_ORIGINS
        ? true
        : process.env.CORS_ORIGINS.split(',').map((origin) => origin.trim()),
  });
  app.enableShutdownHooks();

  // Every response carries the instance id so load balancing can be observed.
  app.use(
    (
      _req: unknown,
      res: { setHeader(name: string, value: string): void },
      next: () => void,
    ) => {
      res.setHeader('X-Lemonlink-Instance', instanceId);
      next();
    },
  );

  await app.listen(port, '0.0.0.0');
  Logger.log(
    `LEMONLINK API instance "${instanceId}" listens on port ${port}`,
    'Bootstrap',
  );
}

void bootstrap();
