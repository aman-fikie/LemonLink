import { Injectable } from '@nestjs/common';
import { withTimeout } from '../common/with-timeout';
import { DatabaseService } from '../infra/database.service';
import { KafkaService } from '../infra/kafka.service';
import { RedisService } from '../infra/redis.service';
import type {
  CheckResultDto,
  HealthReportDto,
  ReadinessReportDto,
} from './dto/health.dto';

export type {
  CheckResultDto as CheckResult,
  HealthReportDto as HealthReport,
} from './dto/health.dto';

const CHECK_TIMEOUT_MS = 2500;

@Injectable()
export class HealthService {
  private readonly startedAt = Date.now();

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly kafka: KafkaService,
  ) {}

  /**
   * Full readiness report. `ok` only when PostgreSQL, Redis, and Kafka are up.
   */
  async check(): Promise<HealthReportDto> {
    const [database, redis, kafka] = await Promise.all([
      this.runCheck(() => this.database.ping(), 'DATABASE_UNREACHABLE'),
      this.runCheck(() => this.redis.ping(), 'REDIS_UNREACHABLE'),
      this.runCheck(() => this.kafka.ping(), 'KAFKA_UNREACHABLE'),
    ]);

    const allUp =
      database.status === 'up' &&
      redis.status === 'up' &&
      kafka.status === 'up';

    return {
      status: allUp ? 'ok' : 'degraded',
      instance: process.env.INSTANCE_ID ?? 'unknown',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor((Date.now() - this.startedAt) / 1000),
      checks: { database, redis, kafka },
    };
  }

  /**
   * Service readiness: the API is ready to serve requests that need the
   * database. Cache and event dependencies are reported by /health.
   */
  async readiness(): Promise<ReadinessReportDto> {
    const database = await this.runCheck(
      () => this.database.ping(),
      'DATABASE_UNREACHABLE',
    );

    return {
      status: database.status === 'up' ? 'ok' : 'not_ready',
      instance: process.env.INSTANCE_ID ?? 'unknown',
      timestamp: new Date().toISOString(),
      checks: { database },
    };
  }

  private async runCheck(
    action: () => Promise<void>,
    code: string,
  ): Promise<CheckResultDto> {
    const startedAt = Date.now();
    try {
      await withTimeout(action(), CHECK_TIMEOUT_MS);
      return { status: 'up', latencyMs: Date.now() - startedAt };
    } catch {
      // Return a stable code, not the raw driver error, so hosts and
      // credentials are not exposed. The detail stays in server logs.
      return {
        status: 'down',
        latencyMs: Date.now() - startedAt,
        code,
      };
    }
  }
}
