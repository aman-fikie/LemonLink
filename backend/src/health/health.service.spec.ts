import { DatabaseService } from '../infra/database.service';
import { KafkaService } from '../infra/kafka.service';
import { RedisService } from '../infra/redis.service';
import { HealthService } from './health.service';

interface PingOverrides {
  database?: () => Promise<void>;
  redis?: () => Promise<void>;
  kafka?: () => Promise<void>;
}

function buildService(overrides: PingOverrides = {}): HealthService {
  const database = {
    ping: overrides.database ?? jest.fn().mockResolvedValue(undefined),
  } as unknown as DatabaseService;
  const redis = {
    ping: overrides.redis ?? jest.fn().mockResolvedValue(undefined),
  } as unknown as RedisService;
  const kafka = {
    ping: overrides.kafka ?? jest.fn().mockResolvedValue(undefined),
  } as unknown as KafkaService;
  return new HealthService(database, redis, kafka);
}

describe('HealthService', () => {
  it('reports ok when every dependency is up', async () => {
    const report = await buildService().check();

    expect(report.status).toBe('ok');
    expect(report.checks.database.status).toBe('up');
    expect(report.checks.redis.status).toBe('up');
    expect(report.checks.kafka.status).toBe('up');
    expect(report.checks.database.error).toBeUndefined();
  });

  it('reports degraded when PostgreSQL is down', async () => {
    const report = await buildService({
      database: () => Promise.reject(new Error('connection refused')),
    }).check();

    expect(report.status).toBe('degraded');
    expect(report.checks.database).toMatchObject({
      status: 'down',
      error: 'connection refused',
    });
    expect(report.checks.redis.status).toBe('up');
    expect(report.checks.kafka.status).toBe('up');
  });

  it('reports degraded when Redis is down', async () => {
    const report = await buildService({
      redis: () => Promise.reject(new Error('redis unavailable')),
    }).check();

    expect(report.status).toBe('degraded');
    expect(report.checks.redis.status).toBe('down');
    expect(report.checks.database.status).toBe('up');
  });

  it('reports degraded when Kafka is down', async () => {
    const report = await buildService({
      kafka: () => Promise.reject(new Error('broker not available')),
    }).check();

    expect(report.status).toBe('degraded');
    expect(report.checks.kafka).toMatchObject({
      status: 'down',
      error: 'broker not available',
    });
  });

  it('includes the instance id from the environment', async () => {
    const previous = process.env.INSTANCE_ID;
    process.env.INSTANCE_ID = 'backend-test';
    try {
      const report = await buildService().check();
      expect(report.instance).toBe('backend-test');
    } finally {
      if (previous === undefined) {
        delete process.env.INSTANCE_ID;
      } else {
        process.env.INSTANCE_ID = previous;
      }
    }
  });
});
