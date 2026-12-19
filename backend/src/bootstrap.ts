import {
  INestApplication,
  ValidationPipe,
  VersioningType,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { static as serveStatic } from 'express';
import { resolve } from 'node:path';
import { ApiExceptionFilter } from './common/filters/api-exception.filter';
import { requestLoggerMiddleware } from './common/middleware/request-logger.middleware';

/**
 * Shared HTTP configuration used by main.ts and the tests. Keeping this in one
 * function means tests exercise the same prefix, versioning, validation,
 * error handling, CORS, and headers as the running application.
 */
export function configureApp(app: INestApplication): void {
  const config = app.get(ConfigService);

  // Base path /api plus URI versioning -> /api/v1/...
  app.setGlobalPrefix('api');
  app.enableVersioning({
    type: VersioningType.URI,
    defaultVersion: '1',
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );

  app.useGlobalFilters(new ApiExceptionFilter());

  // Security headers for API and Swagger responses. HSTS is added by the TLS
  // terminator in a real deployment.
  app.use(
    (
      _req: unknown,
      res: { setHeader(name: string, value: string): void },
      next: () => void,
    ) => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Frame-Options', 'DENY');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'",
      );
      next();
    },
  );

  const rawOrigins = config.get<string>('CORS_ORIGINS') ?? '*';
  app.enableCors({
    origin:
      rawOrigins.trim() === '*'
        ? true
        : rawOrigins
            .split(',')
            .map((origin) => origin.trim())
            .filter(Boolean),
  });

  // Serve uploaded media directly when the API runs without Nginx. Nginx
  // serves the same shared volume under /media/ in the Compose stack.
  const mediaDir = resolve(config.get<string>('MEDIA_DIR') ?? 'uploads');
  app.use(
    '/media',
    serveStatic(mediaDir, {
      index: false,
      dotfiles: 'deny',
      fallthrough: true,
    }),
  );

  // Order matters: request id and access log first, then the instance header.
  app.use(requestLoggerMiddleware);

  // Every response carries the instance id so load balancing can be observed.
  const instanceId = config.get<string>('INSTANCE_ID') ?? 'unknown';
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
}
