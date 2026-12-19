import { Body, Controller, Get, INestApplication, Post } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { IsNotEmpty, IsString } from 'class-validator';
import request from 'supertest';
import { configureApp } from './bootstrap';
import { DatabaseService } from './infra/database.service';
import { KafkaService } from './infra/kafka.service';
import { RedisService } from './infra/redis.service';
import { setupSwagger } from './swagger';

class ProbeDto {
  @IsString()
  @IsNotEmpty()
  name!: string;
}

@Controller('probe')
class ProbeController {
  @Post()
  create(@Body() dto: ProbeDto): ProbeDto {
    return dto;
  }

  @Get('boom')
  boom(): never {
    throw new Error('internal secret detail');
  }
}

describe('Application bootstrap and HTTP foundation', () => {
  let app: INestApplication;
  const database = { ping: jest.fn() };
  const redis = { ping: jest.fn() };
  const kafka = { ping: jest.fn() };

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.INSTANCE_ID = 'test-instance';
    process.env.DB_PASSWORD = 'test-password';
    process.env.CORS_ORIGINS = '*';
    process.env.JWT_ACCESS_SECRET = 'test_access_secret_at_least_32_characters';

    // Import after setting the test environment: AppModule validates the
    // environment when the module file is evaluated.
    const { AppModule } = await import('./app.module');

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [ProbeController],
    })
      .overrideProvider(DatabaseService)
      .useValue(database)
      .overrideProvider(RedisService)
      .useValue(redis)
      .overrideProvider(KafkaService)
      .useValue(kafka)
      .compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    setupSwagger(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    database.ping.mockResolvedValue(undefined);
    redis.ping.mockResolvedValue(undefined);
    kafka.ping.mockResolvedValue(undefined);
  });

  describe('startup', () => {
    it('starts and answers the liveness endpoint under /api/v1', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/health/live')
        .expect(200);

      expect(response.body).toEqual({
        status: 'ok',
        instance: 'test-instance',
      });
      expect(response.headers['x-lemonlink-instance']).toBe('test-instance');
      expect(typeof response.headers['x-request-id']).toBe('string');
      expect(response.headers['x-content-type-options']).toBe('nosniff');
      expect(response.headers['x-frame-options']).toBe('DENY');
      expect(response.headers['referrer-policy']).toBe('no-referrer');
      expect(response.headers['content-security-policy']).toContain(
        "frame-ancestors 'none'",
      );
    });

    it('echoes a supplied request id', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/health/live')
        .set('X-Request-Id', 'client-request-123')
        .expect(200);

      expect(response.headers['x-request-id']).toBe('client-request-123');
    });

    it('allows CORS for the configured wildcard origin', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/health/live')
        .set('Origin', 'http://localhost:8090')
        .expect(200);

      expect(response.headers['access-control-allow-origin']).toBe(
        'http://localhost:8090',
      );
    });
  });

  describe('health endpoints', () => {
    it('returns 200 from /api/v1/health when all dependencies are up', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/health')
        .expect(200);

      expect(response.body).toMatchObject({
        status: 'ok',
        instance: 'test-instance',
        checks: {
          database: { status: 'up' },
          redis: { status: 'up' },
          kafka: { status: 'up' },
        },
      });
    });

    it('returns 503 from /api/v1/health when the database is down', async () => {
      database.ping.mockRejectedValue(
        new Error('connect ECONNREFUSED 10.0.0.5:5432'),
      );

      const response = await request(app.getHttpServer())
        .get('/api/v1/health')
        .expect(503);

      expect(response.body.status).toBe('degraded');
      expect(response.body.checks.database).toMatchObject({
        status: 'down',
        code: 'DATABASE_UNREACHABLE',
      });
      expect(JSON.stringify(response.body)).not.toContain('10.0.0.5');
    });

    it('returns 200 from /api/v1/health/ready when the database is up', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/health/ready')
        .expect(200);

      expect(response.body.status).toBe('ok');
      expect(response.body.checks.database.status).toBe('up');
    });

    it('returns 503 from /api/v1/health/ready when the database is down', async () => {
      database.ping.mockRejectedValue(new Error('connection refused'));

      const response = await request(app.getHttpServer())
        .get('/api/v1/health/ready')
        .expect(503);

      expect(response.body.status).toBe('not_ready');
      expect(response.body.checks.database).toMatchObject({
        status: 'down',
        code: 'DATABASE_UNREACHABLE',
      });
    });
  });

  describe('request validation', () => {
    it('accepts a valid body', async () => {
      const response = await request(app.getHttpServer())
        .post('/api/v1/probe')
        .send({ name: 'Selam' })
        .expect(201);

      expect(response.body).toEqual({ name: 'Selam' });
    });

    it('rejects unknown fields with 400 VALIDATION_ERROR', async () => {
      const response = await request(app.getHttpServer())
        .post('/api/v1/probe')
        .send({ name: 'Selam', extra: 'not allowed' })
        .expect(400);

      expect(response.body).toMatchObject({
        statusCode: 400,
        code: 'VALIDATION_ERROR',
        message: 'Validation failed',
        path: '/api/v1/probe',
      });
      expect(response.body.details).toEqual(
        expect.arrayContaining(['property extra should not exist']),
      );
      expect(typeof response.body.timestamp).toBe('string');
    });

    it('rejects a missing required field', async () => {
      const response = await request(app.getHttpServer())
        .post('/api/v1/probe')
        .send({})
        .expect(400);

      expect(response.body.code).toBe('VALIDATION_ERROR');
      expect(response.body.details).toEqual(
        expect.arrayContaining([
          'name must be a string',
          'name should not be empty',
        ]),
      );
    });
  });

  describe('centralized error handling', () => {
    it('returns a stable 404 JSON error for unknown routes', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/does-not-exist')
        .expect(404);

      expect(response.body).toMatchObject({
        statusCode: 404,
        code: 'NOT_FOUND',
        path: '/api/v1/does-not-exist',
      });
      expect(typeof response.body.timestamp).toBe('string');
      expect(typeof response.body.requestId).toBe('string');
    });

    it('hides internal error details in the 500 response', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/probe/boom')
        .expect(500);

      expect(response.body).toMatchObject({
        statusCode: 500,
        code: 'INTERNAL_ERROR',
        message: 'Internal server error',
        path: '/api/v1/probe/boom',
      });
      expect(JSON.stringify(response.body)).not.toContain(
        'internal secret detail',
      );
    });
  });

  describe('Swagger/OpenAPI', () => {
    it('serves the OpenAPI document with health endpoints and auth scheme', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/docs-json')
        .expect(200);

      expect(response.body.openapi).toMatch(/^3\./);
      expect(response.body.info.title).toBe('LEMONLINK API');
      expect(Object.keys(response.body.paths)).toEqual(
        expect.arrayContaining([
          '/api/v1/health',
          '/api/v1/health/live',
          '/api/v1/health/ready',
          '/api/v1/auth/register',
          '/api/v1/auth/login',
          '/api/v1/auth/refresh',
          '/api/v1/auth/logout',
          '/api/v1/auth/me',
          '/api/v1/profiles/me',
          '/api/v1/profiles/me/avatar',
          '/api/v1/profiles/{username}',
          '/api/v1/discovery/search',
          '/api/v1/discovery/qr/me',
        ]),
      );
      expect(
        response.body.components.securitySchemes['access-token'],
      ).toMatchObject({ type: 'http', scheme: 'bearer' });
      expect(response.body.components.schemas.ApiErrorDto).toBeDefined();
      expect(response.body.components.schemas.HealthReportDto).toBeDefined();
    });

    it('serves the Swagger UI HTML page', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/docs')
        .expect(200);

      expect(response.text).toContain('Swagger UI');
    });
  });
});
