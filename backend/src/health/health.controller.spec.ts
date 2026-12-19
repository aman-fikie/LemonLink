import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { HealthController } from './health.controller';
import {
  HealthReportDto,
  ReadinessReportDto,
  ReplicationReportDto,
} from './dto/health.dto';
import { HealthService } from './health.service';

function report(status: 'ok' | 'degraded'): HealthReportDto {
  const checkStatus = status === 'ok' ? 'up' : 'down';
  return {
    status,
    instance: 'test-instance',
    timestamp: new Date().toISOString(),
    uptimeSeconds: 1,
    checks: {
      database:
        checkStatus === 'up'
          ? { status: checkStatus, latencyMs: 1 }
          : { status: checkStatus, latencyMs: 1, code: 'DATABASE_UNREACHABLE' },
      redis: { status: 'up', latencyMs: 1 },
      kafka: { status: 'up', latencyMs: 1 },
    },
  };
}

function readiness(status: 'ok' | 'not_ready'): ReadinessReportDto {
  return {
    status,
    instance: 'test-instance',
    timestamp: new Date().toISOString(),
    checks: {
      database:
        status === 'ok'
          ? { status: 'up', latencyMs: 1 }
          : { status: 'down', latencyMs: 1, code: 'DATABASE_UNREACHABLE' },
    },
  };
}

function replication(
  status: 'ok' | 'degraded',
  code?: string,
): ReplicationReportDto {
  return {
    status,
    instance: 'test-instance',
    timestamp: new Date().toISOString(),
    streamingReplicas: status === 'ok' ? 1 : 0,
    maxLagBytes: 0,
    maxAllowedLagBytes: 16 * 1024 * 1024,
    replicas:
      status === 'ok'
        ? [
            {
              applicationName: 'walreceiver',
              clientAddr: '172.18.0.6',
              state: 'streaming',
              syncState: 'async',
              lagBytes: 0,
              replayLagMs: 0,
            },
          ]
        : [],
    ...(code ? { code } : {}),
  };
}

describe('HealthController', () => {
  let app: INestApplication;
  const check = jest.fn<Promise<HealthReportDto>, []>();
  const readinessCheck = jest.fn<Promise<ReadinessReportDto>, []>();
  const replicationCheck = jest.fn<Promise<ReplicationReportDto>, []>();

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [
        {
          provide: HealthService,
          useValue: {
            check,
            readiness: readinessCheck,
            replication: replicationCheck,
          },
        },
      ],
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
    expect(response.body.checks.database.code).toBe('DATABASE_UNREACHABLE');
  });

  it('answers the liveness probe without calling dependencies', async () => {
    check.mockClear();

    const response = await request(app.getHttpServer())
      .get('/health/live')
      .expect(200);

    expect(response.body.status).toBe('ok');
    expect(check).not.toHaveBeenCalled();
  });

  it('returns 200 from the readiness probe when the database is up', async () => {
    readinessCheck.mockResolvedValue(readiness('ok'));

    const response = await request(app.getHttpServer())
      .get('/health/ready')
      .expect(200);

    expect(response.body.status).toBe('ok');
    expect(response.body.checks.database.status).toBe('up');
  });

  it('returns 503 from the readiness probe when the database is down', async () => {
    readinessCheck.mockResolvedValue(readiness('not_ready'));

    const response = await request(app.getHttpServer())
      .get('/health/ready')
      .expect(503);

    expect(response.body.status).toBe('not_ready');
    expect(response.body.checks.database.code).toBe('DATABASE_UNREACHABLE');
  });

  it('returns 200 from the replication probe when replicas are streaming', async () => {
    replicationCheck.mockResolvedValue(replication('ok'));

    const response = await request(app.getHttpServer())
      .get('/health/replication')
      .expect(200);

    expect(response.body.status).toBe('ok');
    expect(response.body.streamingReplicas).toBe(1);
  });

  it('returns 503 from the replication probe when replication is degraded', async () => {
    replicationCheck.mockResolvedValue(
      replication('degraded', 'NO_STREAMING_REPLICA'),
    );

    const response = await request(app.getHttpServer())
      .get('/health/replication')
      .expect(503);

    expect(response.body.status).toBe('degraded');
    expect(response.body.code).toBe('NO_STREAMING_REPLICA');
  });
});
