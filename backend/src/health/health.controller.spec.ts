import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { HealthController } from './health.controller';
import { HealthReport, HealthService } from './health.service';

function report(status: 'ok' | 'degraded'): HealthReport {
  const checkStatus = status === 'ok' ? 'up' : 'down';
  return {
    status,
    instance: 'test-instance',
    timestamp: new Date().toISOString(),
    uptimeSeconds: 1,
    checks: {
      database: { status: checkStatus, latencyMs: 1 },
      redis: { status: 'up', latencyMs: 1 },
      kafka: { status: 'up', latencyMs: 1 },
    },
  };
}

describe('HealthController', () => {
  let app: INestApplication;
  const check = jest.fn<Promise<HealthReport>, []>();

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [{ provide: HealthService, useValue: { check } }],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('returns 200 with the report when every dependency is up', async () => {
    check.mockResolvedValue(report('ok'));

    const response = await request(app.getHttpServer())
      .get('/health')
      .expect(200);

    expect(response.body.status).toBe('ok');
    expect(response.body.checks.database.status).toBe('up');
  });

  it('returns 503 when a dependency is down', async () => {
    check.mockResolvedValue(report('degraded'));

    const response = await request(app.getHttpServer())
      .get('/health')
      .expect(503);

    expect(response.body.status).toBe('degraded');
    expect(response.body.checks.database.status).toBe('down');
  });

  it('answers the liveness probe without calling dependencies', async () => {
    check.mockClear();

    const response = await request(app.getHttpServer())
      .get('/health/live')
      .expect(200);

    expect(response.body.status).toBe('ok');
    expect(check).not.toHaveBeenCalled();
  });
});
