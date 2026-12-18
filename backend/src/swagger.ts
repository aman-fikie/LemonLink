import { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { ApiErrorDto } from './common/dto/api-error.dto';

/**
 * OpenAPI document at /api/docs, JSON at /api/docs-json.
 *
 * Conventions for future endpoints:
 * - Base path /api/v1 with URI versioning.
 * - Errors use ApiErrorDto { statusCode, code, message, details?, path,
 *   requestId, timestamp }.
 * - Protected endpoints use the Bearer JWT security scheme named
 *   "access-token" (apply @ApiBearerAuth('access-token')).
 */
export function setupSwagger(app: INestApplication): void {
  const config = new DocumentBuilder()
    .setTitle('LEMONLINK API')
    .setDescription(
      [
        'REST API for LEMONLINK, an Ethiopian culture-inspired social app.',
        '',
        'Base path: /api/v1',
        '',
        'Error responses: every error returns JSON with statusCode, a stable code, a message, optional details, path, requestId (when available), and timestamp.',
        '',
        'Authentication: use POST /api/v1/auth/login or /api/v1/auth/register, then send the access token as a Bearer token. Refresh with POST /api/v1/auth/refresh and end a session with POST /api/v1/auth/logout.',
      ].join('\n'),
    )
    .setVersion('1.0')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'Access token for protected endpoints.',
      },
      'access-token',
    )
    .build();

  const document = SwaggerModule.createDocument(app, config, {
    extraModels: [ApiErrorDto],
  });

  SwaggerModule.setup('api/docs', app, document, {
    swaggerOptions: { persistAuthorization: true },
  });
}
