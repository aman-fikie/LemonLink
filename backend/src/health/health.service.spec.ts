import { DatabaseService } from '../infra/database.service';
import { KafkaService } from '../infra/kafka.service';
import { RedisService } from '../infra/redis.service';
import { HealthService } from './health.service';

interface PingOverrides {
  database?: () => Promise<void>;
  redis?: () => Promise<void>;
  kafka?: () => Promise<void>;
  replicationQuery?: () => Promise<{ rows: unknown[] }>;
}

function buildService(overrides: PingOverrides = {}): HealthService {
  const database = {
    ping: overrides.database ?? jest.fn().mockResolvedValue(undefined),
    getPool: () => ({
      query:
        overrides.replicationQuery ?? jest.fn().mockResolvedValue({ rows: [] }),
    }),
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
    expect(report.checks.database.code).toBeUndefined();
  });

  it('reports degraded when PostgreSQL is down', async () => {
    const report = await buildService({
      database: () =>
        Promise.reject(new Error('connection refused to 10.0.0.5:5432')),
    }).check();

    expect(report.status).toBe('degraded');
    expect(report.checks.database).toMatchObject({
      status: 'down',
      code: 'DATABASE_UNREACHABLE',
    });
    // The raw driver error is not returned to clients.
    expect(JSON.stringify(report)).not.toContain('10.0.0.5');
    expect(report.checks.redis.status).toBe('up');
    expect(report.checks.kafka.status).toBe('up');
  });

  it('reports degraded when Redis is down', async () => {
    const report = await buildService({
      redis: () => Promise.reject(new Error('redis unavailable')),
    }).check();

    expect(report.status).toBe('degraded');
    expect(report.checks.redis).toMatchObject({
      status: 'down',
      code: 'REDIS_UNREACHABLE',
    });
    expect(report.checks.database.status).toBe('up');
  });

  it('reports degraded when Kafka is down', async () => {
    const report = await buildService({
      kafka: () => Promise.reject(new Error('broker not available')),
    }).check();

    expect(report.status).toBe('degraded');
    expect(report.checks.kafka).toMatchObject({
      status: 'down',
      code: 'KAFKA_UNREACHABLE',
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

  it('reports ready when PostgreSQL is up', async () => {
    const report = await buildService().readiness();

    expect(report.status).toBe('ok');
    expect(report.checks.database.status).toBe('up');
  });

  it('reports not_ready when PostgreSQL is down', async () => {
    const report = await buildService({
      database: () => Promise.reject(new Error('connection refused')),
    }).readiness();

    expect(report.status).toBe('not_ready');
    expect(report.checks.database).toMatchObject({
      status: 'down',
      code: 'DATABASE_UNREACHABLE',
    });
  });

  it('reports replication ok when a streaming replica is within the lag limit', async () => {
    const report = await buildService({
      replicationQuery: jest.fn().mockResolvedValue({
        rows: [
          {
            application_name: 'walreceiver',
            client_addr: '172.18.0.6',
            state: 'streaming',
            sync_state: 'async',
            lag_bytes: '1024',
            replay_lag_ms: '0',
          },
        ],
      }),
    }).replication();

    expect(report.status).toBe('ok');
    expect(report.streamingReplicas).toBe(1);
    expect(report.maxLagBytes).toBe(1024);
    expect(report.replicas[0]).toMatchObject({
      applicationName: 'walreceiver',
      clientAddr: '172.18.0.6',
      state: 'streaming',
      syncState: 'async',
      lagBytes: 1024,
      replayLagMs: 0,
    });
    expect(report.code).toBeUndefined();
  });

  it('reports replication degraded when there is no streaming replica', async () => {
    const report = await buildService({
      replicationQuery: jest.fn().mockResolvedValue({ rows: [] }),
    }).replication();

    expect(report.status).toBe('degraded');
    expect(report.streamingReplicas).toBe(0);
    expect(report.code).toBe('NO_STREAMING_REPLICA');
  });

  it('reports replication degraded when lag exceeds the limit', async () => {
    const report = await buildService({
      replicationQuery: jest.fn().mockResolvedValue({
        rows: [
          {
            application_name: 'walreceiver',
            client_addr: '172.18.0.6',
            state: 'streaming',
            sync_state: 'async',
            lag_bytes: 20 * 1024 * 1024,
            replay_lag_ms: 5000,
          },
        ],
      }),
    }).replication();

    expect(report.status).toBe('degraded');
    expect(report.code).toBe('REPLICATION_LAGGING');
    expect(report.maxLagBytes).toBe(20 * 1024 * 1024);
  });

  it('reports replication degraded without exposing query errors', async () => {
    const report = await buildService({
      replicationQuery: () =>
        Promise.reject(new Error('connect ECONNREFUSED 10.0.0.5:5432')),
    }).replication();

    expect(report.status).toBe('degraded');
    expect(report.code).toBe('DATABASE_UNREACHABLE');
    expect(JSON.stringify(report)).not.toContain('10.0.0.5');
  });
});
